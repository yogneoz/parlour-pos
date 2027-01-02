import type { Metadata } from "next";
import Link from "next/link";
import { existsSync, statSync } from "node:fs";
import {
  Building2,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Database,
  FileUp,
  FolderOpen,
  KeyRound,
  LockKeyhole,
  RotateCcw,
  ScrollText,
  ShieldCheck,
  Store,
  Users,
} from "lucide-react";
import { requireAnyPermission } from "@/lib/auth/current-user";
import { getUserPermissions } from "@/lib/permission-service";
import { SETTINGS_AREA_PERMISSIONS } from "@/lib/permissions";
import { prisma, ensureWal } from "@/lib/db";
import { formatNepalDateTime } from "@/lib/dates";
import { companyTaxId } from "@/lib/company";
import { companyBillingType } from "@/lib/tax";
import {
  BACKUP_DIR,
  getBackupConfig,
  getBackupWarnings,
  listBackups,
  resolveDbFile,
} from "@/lib/backup-service";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { QuickActionDialog } from "@/components/ui/quick-action-dialog";
import { CompanyMark } from "@/components/company-mark";
import { BackupPanel, type BackupRow } from "./backup-panel";
import { DemoPanel } from "./demo-panel";
import { PinForm } from "./pin-form";
import {
  AddUserForm,
  ResetUserPinForm,
  UsersPanel,
  type SettingsUser,
} from "./users-panel";

export const metadata: Metadata = { title: "Settings & Backup" };
export const dynamic = "force-dynamic";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) {
    const kb = Math.round((bytes / 1024) * 10) / 10;
    return `${kb} KB`;
  }
  const mb = Math.round((bytes / (1024 * 1024)) * 100) / 100;
  return `${mb} MB`;
}

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{
    backed?: string;
    restored?: string;
    saved?: string;
    daily?: string;
    u?: string;
    backup?: string;
    action?: string;
    userId?: string;
  }>;
}) {
  const user = await requireAnyPermission(SETTINGS_AREA_PERMISSIONS);
  const permissions = new Set(await getUserPermissions(user.id, user.role));
  const canBackup = permissions.has("admin.backup");
  const canCompany = permissions.has("admin.company");
  const canUsers = permissions.has("admin.users");
  const canDemo = permissions.has("admin.demo");
  const canAudit = permissions.has("admin.audit");
  const { backed, restored, saved, daily, u, backup, action, userId } = await searchParams;
  await ensureWal();

  const dbFile = resolveDbFile();
  const dbExists = existsSync(dbFile);
  const dbSize = dbExists ? statSync(dbFile).size : 0;
  const [
    journalMode,
    company,
    users,
    accounts,
    vouchers,
    sales,
    purchases,
    customers,
    items,
    backupConfig,
    backupWarnings,
  ] = await Promise.all([
      prisma.$queryRawUnsafe<Array<{ journal_mode: string }>>("PRAGMA journal_mode;"),
      prisma.companyProfile.findUnique({ where: { id: 1 } }),
      prisma.user.findMany({
        orderBy: [{ active: "desc" }, { role: "asc" }, { username: "asc" }],
        select: { id: true, username: true, name: true, role: true, active: true },
      }),
      prisma.account.count(),
      prisma.voucher.count(),
      prisma.sale.count(),
      prisma.purchase.count(),
      prisma.customer.count(),
      prisma.item.count(),
      getBackupConfig(),
      getBackupWarnings(),
    ]);
  const walOk = (journalMode[0]?.journal_mode ?? "").toLowerCase() === "wal";

  const backups: BackupRow[] = listBackups().map((b) => ({
    name: b.name,
    sizeText: formatBytes(b.sizeBytes),
    createdText: formatNepalDateTime(b.createdAt),
  }));

  const dbStats: Array<[string, string]> = [
    ["Vouchers", String(vouchers)],
    ["Sales bills", String(sales)],
    ["Purchase bills", String(purchases)],
    ["Ledger accounts", String(accounts)],
    ["Users", String(users.length)],
    ["Customers", String(customers)],
    ["Items", String(items)],
  ];

  const savedUser = (u ?? "").trim().slice(0, 40);
  const savedBackup = (backup ?? "").trim().slice(0, 100);
  const savedText =
    saved === "profile"
      ? "Shop profile saved. The header and receipts now use these details."
      : saved === "pin"
        ? "Your PIN was changed. Use the new PIN next time you sign in."
        : saved === "user" && savedUser
          ? `User ${savedUser} created and can sign in now.`
          : saved === "backup"
            ? "Backup settings saved. Daily backups and the second copy now use these settings."
          : saved === "enabled" && savedUser
            ? `User ${savedUser} enabled. They can sign in again.`
            : saved === "disabled" && savedUser
              ? `User ${savedUser} disabled. They cannot sign in until enabled again.`
              : saved === "resetpin" && savedUser
                ? `PIN reset for ${savedUser}. Share the new PIN with them; it also removes any wrong-PIN block.`
                : saved === "role" && savedUser
                  ? `Role updated for ${savedUser}. They must sign in again to use the new permissions.`
                : saved === "demo-reset"
                  ? `Practice data reset. Fresh demo data loaded.${
                      savedBackup ? ` Safety backup saved: ${savedBackup}.` : ""
                    }`
                  : saved === "demo-clear"
                    ? `Practice data cleared. All practice records were removed.${
                        savedBackup ? ` Safety backup saved: ${savedBackup}.` : ""
                      }`
                    : null;

  const settingsUsers: SettingsUser[] = users.map((row) => ({
    id: row.id,
    username: row.username,
    name: row.name,
    role: row.role,
    active: row.active,
  }));
  const selectedUser = settingsUsers.find((row) => row.id === userId) ?? null;
  const billingType = companyBillingType(company);
  const taxId = companyTaxId(company);
  const backupSettings = {
    dailyEnabled: backupConfig.dailyEnabled,
    secondaryDir: backupConfig.secondaryDir,
    lastDailyText: backupConfig.lastDailyAt
      ? `${formatNepalDateTime(backupConfig.lastDailyAt)} (${backupConfig.lastDailyDateBs} BS)`
      : "",
    lastDailyStatus: backupConfig.lastDailyStatus,
    lastDailyMessage: backupConfig.lastDailyMessage,
    lastOffsiteText: backupConfig.lastOffsiteAt
      ? formatNepalDateTime(backupConfig.lastOffsiteAt)
      : "",
    lastOffsiteStatus: backupConfig.lastOffsiteStatus,
    lastOffsiteMessage: backupConfig.lastOffsiteMessage,
  };
  const adminTools = [
    {
      href: "/settings/company",
      icon: Building2,
      title: "Company profile & billing type",
      text: "Identity, logo, PAN/VAT tax payer type, VAT rate, discount approval threshold and contact details.",
      permission: "admin.company",
    },
    {
      href: "/settings/setup",
      icon: FileUp,
      title: "Opening balances & CSV import",
      text: "Load customer dues, vendor payables, opening stock and import lists from CSV.",
      permission: "admin.setup",
    },
    {
      href: "/settings/fiscal-years",
      icon: CalendarClock,
      title: "Fiscal years",
      text: "Create each fiscal year with its BS start and end dates. Link vouchers to it.",
      permission: "admin.fiscal_years",
    },
    {
      href: "/settings/year-end",
      icon: LockKeyhole,
      title: "Year-end close & lock",
      text: "Close ended fiscal years to Retained Earnings and lock them against postings.",
      permission: "admin.fiscal_years",
    },
    {
      href: "/settings/bs-calendar",
      icon: CalendarDays,
      title: "BS calendar",
      text: "View BS years, add a new BS year, import a calendar file or check for updates.",
      permission: "admin.bs_calendar",
    },
    {
      href: "/settings/roles",
      icon: ShieldCheck,
      title: "Roles & permissions",
      text: "Choose what Cashier, Supervisor and Manager can open and do.",
      permission: "admin.roles",
    },
    {
      href: "/masters/staff",
      icon: Users,
      title: "Staff & commission",
      text: "Add stylists, set commission rates and mark staff inactive.",
      permission: "staff.manage",
    },
    {
      href: "/appointments",
      icon: CalendarClock,
      title: "Appointments",
      text: "Day view of bookings, staff assignment and status.",
      permission: "sales.appointments",
    },
    {
      href: "/inventory/stocktake",
      icon: Database,
      title: "Stocktake & expiry",
      text: "Count stock, set counted quantities and review expiring batches.",
      permission: "stock.stocktake",
    },
    {
      href: "/wallet",
      icon: Store,
      title: "Customer wallet",
      text: "Top up prepaid packages and see wallet balances.",
      permission: "sales.wallet",
    },
  ].filter((tool) => permissions.has(tool.permission));

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Settings &amp; Backup</h1>
          <p className="max-w-3xl text-sm text-muted-foreground">
            Settings area. Open the sections your role or user permissions allow. Everything stays
            on this computer.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/settings?action=pin" scroll={false}>
              <KeyRound className="h-4 w-4" /> Change my PIN
            </Link>
          </Button>
          {canAudit && (
            <Button asChild variant="outline" size="sm">
              <Link href="/settings/audit">
                <ScrollText className="h-4 w-4" /> Audit log
              </Link>
            </Button>
          )}
        </div>
      </div>

      {savedText && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> {savedText}
        </div>
      )}
      {canBackup && backed && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          Backup created: <span className="font-mono text-xs">{backed}</span>
        </div>
      )}
      {canBackup && restored && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          Database restored from <span className="font-mono text-xs">{restored}</span>. A safety
          copy of the previous database was saved first.
        </div>
      )}
      {canBackup && daily && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          Daily backup created: <span className="font-mono text-xs">{daily}</span>
        </div>
      )}
      {canBackup && backupWarnings.length > 0 && (
        <div className="space-y-1 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900">
          {backupWarnings.map((w) => (
            <p key={w} className="font-medium">Backup warning: {w}</p>
          ))}
        </div>
      )}

      {adminTools.length > 0 && (
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Setup &amp; admin tools</CardTitle>
          <CardDescription>
            One-time setup, year-end close and other admin screens.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {adminTools.map((t) => (
            <Link
              key={t.href}
              href={t.href}
              className="flex items-start gap-3 rounded-lg border bg-background/60 p-3 transition-colors hover:border-primary/50 hover:bg-accent/40"
            >
              <t.icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <span>
                <span className="block text-sm font-medium">{t.title}</span>
                <span className="block text-xs leading-relaxed text-muted-foreground">{t.text}</span>
              </span>
            </Link>
          ))}
        </CardContent>
      </Card>
      )}

      {canDemo && (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <RotateCcw className="h-4 w-4 text-primary" /> Practice / demo data
          </CardTitle>
          <CardDescription>
            Reset puts the demo data back to a clean state. Clear removes all practice records,
            including audit history, and leaves the app empty for your own data. Both actions
            save a safety backup first. Users, PINs, shop profile, chart of accounts and backup
            settings are kept.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <DemoPanel action={action} />
        </CardContent>
      </Card>
      )}

      {canCompany && (
      <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Building2 className="h-4 w-4 text-primary" /> Company profile &amp; identity
              </CardTitle>
              <Badge variant={billingType === "VAT" ? "default" : "secondary"}>
                {billingType} billing
              </Badge>
            </div>
            <CardDescription>
              Official company details, logo, contact information and PAN/VAT tax policy. These
              apply to billing, purchases, receipts, reports and VAT Returns.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-start gap-3 rounded-lg border bg-background/60 p-3">
              <CompanyMark
                name={company?.name ?? "Parlour POS"}
                logoPreset={company?.logoPreset}
                logoDataUrl={company?.logoDataUrl}
                className="h-11 w-11"
              />
              <div className="min-w-0 space-y-1">
                <p className="truncate font-semibold">{company?.name ?? "Parlour POS"}</p>
                {company?.tagline ? (
                  <p className="truncate text-xs text-muted-foreground">{company.tagline}</p>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  {company?.address || "Registered address not set"}
                </p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  <Badge variant={billingType === "VAT" ? "default" : "secondary"}>
                    {billingType === "VAT"
                      ? `VAT ${company?.vatRatePercent ?? 0}% on sales and purchases`
                      : "PAN — no VAT on sales or purchases"}
                  </Badge>
                  <Badge variant={taxId ? "success" : "warning"}>
                    {taxId ? `${billingType === "VAT" ? "VAT" : "PAN"} No. ${taxId}` : "Tax ID needed"}
                  </Badge>
                </div>
              </div>
            </div>
            <Button asChild>
              <Link href="/settings/company">
                <Building2 className="h-4 w-4" /> Open Company Profile &amp; Setup
              </Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {canUsers && (
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Users className="h-4 w-4 text-primary" /> Users &amp; access
            </CardTitle>
            <Badge variant="secondary">{users.length} users</Badge>
          </div>
          <CardDescription>
            These are login accounts. Each user has a role and can have extra permissions of
            their own. Staff records for services, commission and payroll are separate, in Staff
            &amp; Pay. Add users, change a role, disable sign-in, or set a new PIN here. Disabled
            users keep their old vouchers and audit history. You cannot disable your own account.
            After 5 wrong sign-in attempts in 15 minutes, sign-in is blocked for 15 minutes.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <UsersPanel users={settingsUsers} currentUserId={user.id} />
        </CardContent>
      </Card>
      )}

      {canBackup && (
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Local database</CardTitle>
            {walOk ? (
              <Badge variant="success">
                <CheckCircle2 className="mr-1 h-3 w-3" /> WAL
              </Badge>
            ) : (
              <Badge variant="warning">{journalMode[0]?.journal_mode ?? "unknown"}</Badge>
            )}
          </div>
          <CardDescription>
            SQLite file used by the app. Keep the PC and its disk safe: this file is the whole shop.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-start gap-2 rounded-lg border bg-background/60 px-3 py-2 text-sm">
            <FolderOpen className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <p className="break-all font-mono text-xs">{dbFile}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {dbExists ? formatBytes(dbSize) : "Database file not found"} · backups folder:{" "}
                <span className="break-all font-mono">{BACKUP_DIR}</span>
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {dbStats.map(([label, value]) => (
              <div key={label} className="rounded-lg border bg-background/60 px-3 py-2">
                <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  {label}
                </p>
                <p className="mt-0.5 text-lg font-bold leading-tight">{value}</p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
      )}

      {canBackup && (
        <BackupPanel
          backups={backups}
          settings={backupSettings}
          warnings={backupWarnings}
          action={action}
        />
      )}

      {canBackup && (
      <Card className="border-dashed">
        <CardContent className="flex items-start gap-3 p-4 text-sm">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
          <div className="space-y-1 text-xs leading-relaxed text-muted-foreground">
            <p className="text-sm font-medium text-foreground">How restore works</p>
            <p>
              Every restore first saves a safety copy (<code>pre-restore-YYYYMMDD-HHMMSS.db</code>)
              in the <code>backups</code> folder, then replaces the live database and turns WAL
              mode back on. Restores and backup creation are written to the audit log.
            </p>
            <p className="flex items-center gap-1">
              <Database className="h-3.5 w-3.5" /> The backups folder is inside the project folder
              and is not committed to git. Set a second folder above (USB drive or network folder)
              so a copy survives if this PC is lost. For phone install and offline use on shop Wi-Fi,
              follow <code>LAN_HTTPS.md</code> in the project folder (local HTTPS proxy script:{" "}
              <code>scripts/https-proxy.mjs</code>).
            </p>
          </div>
        </CardContent>
      </Card>
      )}

      {action === "pin" && (
        <QuickActionDialog
          title="Change my PIN"
          description={`Change the PIN for your own account. New PIN: 4 to 8 digits, different from the current one. You are signed in as @${user.username}.`}
          closeHref="/settings"
        >
          <PinForm />
        </QuickActionDialog>
      )}
      {canUsers && action === "add-user" && (
        <QuickActionDialog
          title="Add user"
          description="Create a login for a staff member. They can sign in right away from the login screen."
          closeHref="/settings"
        >
          <AddUserForm />
        </QuickActionDialog>
      )}
      {canUsers && action === "reset-pin" && selectedUser && (
        <QuickActionDialog
          title={`Reset PIN for ${selectedUser.name}`}
          description={`Set a new PIN for @${selectedUser.username} and remove any wrong-PIN block.`}
          closeHref="/settings"
        >
          <ResetUserPinForm userId={selectedUser.id} username={selectedUser.username} />
        </QuickActionDialog>
      )}
    </div>
  );
}
