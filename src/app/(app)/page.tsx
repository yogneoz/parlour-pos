import type { Metadata } from "next";
import Link from "next/link";
import {
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  Database,
  FileBarChart,
  HandCoins,
  HardDrive,
  Package,
  Receipt,
  Settings,
  ShoppingBag,
  Wallet,
} from "lucide-react";
import { requireUser } from "@/lib/auth/current-user";
import { prisma, ensureWal } from "@/lib/db";
import {
  adToBs,
  adToFiscalYear,
  fiscalYearRange,
  formatAdReadable,
  formatBsReadable,
  formatDualDate,
  formatNepalDateTime,
  nepalToday,
} from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { AUTO_BACKUP_KEEP, AUTO_BACKUP_PREFIX, listBackups } from "@/lib/backup-service";
import { formatBackupAge } from "@/lib/backup-age";
import { cn } from "@/lib/utils";
import { ACCOUNT_CLASS_LABELS, ACCOUNT_CLASS_ORDER, type AccountClass } from "@/lib/coa";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ denied?: string }>;
}) {
  const user = await requireUser();
  const { denied } = await searchParams;

  await ensureWal();
  const backups = listBackups();
  const latestBackup = backups[0] ?? null;
  const backupAge = latestBackup ? formatBackupAge(latestBackup.createdAt) : null;
  const autoBackupCount = backups.filter((b) => b.name.startsWith(`${AUTO_BACKUP_PREFIX}-`)).length;
  const backupNeedsAttention = !latestBackup || (backupAge?.stale ?? false);
  const today = nepalToday();
  const [company, accounts, journalMode, customerCount, vendorCount, itemCount, bankCount, openTill, todaySales] =
    await Promise.all([
      prisma.companyProfile.findUnique({ where: { id: 1 } }),
      prisma.account.findMany({ select: { classification: true, isGroup: true } }),
      prisma.$queryRawUnsafe<Array<{ journal_mode: string }>>("PRAGMA journal_mode;"),
      prisma.customer.count(),
      prisma.vendor.count(),
      prisma.item.count(),
      prisma.bankAccount.count(),
      prisma.tillSession.findFirst({ where: { status: "OPEN" } }),
      prisma.sale.aggregate({
        where: { adDate: today },
        _count: { _all: true },
        _sum: { totalPaisa: true },
      }),
    ]);

  const bsToday = adToBs(today);
  const fyLabel = adToFiscalYear(today);
  const fy = fiscalYearRange(fyLabel);

  const counts = new Map<string, number>();
  for (const a of accounts) {
    if (a.isGroup) continue;
    counts.set(a.classification, (counts.get(a.classification) ?? 0) + 1);
  }
  const walOk = (journalMode[0]?.journal_mode ?? "").toLowerCase() === "wal";

  const summaryCards = [
    {
      title: "Today",
      icon: CalendarDays,
      value: formatAdReadable(today),
      sub: `${formatBsReadable(bsToday)} BS`,
    },
    {
      title: "Fiscal Year",
      icon: FileBarChart,
      value: fy.fiscalYear,
      sub: `${formatBsReadable(fy.startBs)} – ${formatBsReadable(fy.endBs)}`,
    },
    {
      title: "Till",
      icon: CreditCard,
      value: openTill ? openTill.sessionNo : "Closed",
      sub: openTill
        ? `Open · float ${formatNPR(openTill.openingFloatPaisa)}`
        : "Open the till to start billing",
    },
    {
      title: "Today's Sales",
      icon: Receipt,
      value: formatNPR(todaySales._sum.totalPaisa ?? 0),
      sub: `${todaySales._count._all} bills today · ${itemCount} items · ${customerCount} customers`,
    },
    {
      title: "Masters",
      icon: Package,
      value: String(customerCount + vendorCount + itemCount + bankCount),
      sub: `${vendorCount} vendors · ${bankCount} banks`,
    },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight">Dashboard</h1>
        <p className="text-sm text-muted-foreground">
          {formatDualDate(today)} · Fiscal Year {fy.fiscalYear}
        </p>
      </div>

      {denied && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Only an Admin can open that page.
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {summaryCards.map((card) => {
          const Icon = card.icon;
          return (
            <Card key={card.title}>
              <CardContent className="p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      {card.title}
                    </p>
                    <p className="mt-2 truncate text-lg font-bold leading-tight">{card.value}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{card.sub}</p>
                  </div>
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent text-primary">
                    <Icon className="h-5 w-5" />
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Card className={backupNeedsAttention ? "border-amber-300 bg-amber-50/40" : undefined}>
        <CardContent className="flex flex-col gap-4 p-5 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex items-start gap-3">
            <div
              className={cn(
                "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg",
                backupNeedsAttention ? "bg-amber-100 text-amber-700" : "bg-accent text-primary",
              )}
            >
              <Database className="h-5 w-5" />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Database backup
                </p>
                {latestBackup ? (
                  backupAge?.stale ? (
                    <Badge variant="warning">Older than 1 day</Badge>
                  ) : (
                    <Badge variant="success">
                      <CheckCircle2 className="mr-1 h-3 w-3" /> Recent
                    </Badge>
                  )
                ) : (
                  <Badge variant="warning">No backup yet</Badge>
                )}
              </div>
              <p className="text-lg font-bold leading-tight">
                {latestBackup && backupAge
                  ? `Last backup: ${backupAge.text}`
                  : "No backup has been made yet"}
              </p>
              {latestBackup ? (
                <p className="text-xs text-muted-foreground">
                  <span className="break-all font-mono">{latestBackup.name}</span> ·{" "}
                  {formatNepalDateTime(latestBackup.createdAt)}
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Close a till to save a backup automatically, or create one in Settings.
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                Automatic backups are saved when a till is closed. The newest {AUTO_BACKUP_KEEP}{" "}
                automatic backups are kept
                {autoBackupCount > 0 ? ` (${autoBackupCount} saved now)` : ""}.
              </p>
            </div>
          </div>

          <div className="max-w-md shrink-0 rounded-lg border border-dashed bg-card/70 p-4 text-xs leading-relaxed">
            <p className="flex items-center gap-2 text-sm font-medium text-foreground">
              <HardDrive className="h-4 w-4 text-primary" /> Copy backups off this PC
            </p>
            <p className="mt-1 text-muted-foreground">
              Backups stay on this computer only. Copy the newest backup to a USB drive or another
              computer often. If this PC is lost or broken, backups on its disk are lost too.
            </p>
            {user.role === "ADMIN" ? (
              <Button asChild variant="outline" size="sm" className="mt-3">
                <Link href="/settings">
                  <Settings className="h-4 w-4" /> Open Settings &amp; Backup
                </Link>
              </Button>
            ) : (
              <p className="mt-2 text-muted-foreground">Ask an admin to copy backups to a USB drive.</p>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Chart of Accounts Summary</CardTitle>
            <CardDescription>
              Seeded NFRS for SMEs / NAS account heads. View or extend them in Chart of Accounts.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-2 sm:grid-cols-2">
              {ACCOUNT_CLASS_ORDER.map((cls) => (
                <div
                  key={cls}
                  className="flex items-center justify-between rounded-lg border bg-background/60 px-3 py-2"
                >
                  <span className="text-sm">{ACCOUNT_CLASS_LABELS[cls as AccountClass]}</span>
                  <Badge variant="secondary">{counts.get(cls) ?? 0}</Badge>
                </div>
              ))}
            </div>
            <div className="mt-4">
              <Button asChild variant="outline" size="sm">
                <Link href="/accounts">
                  <BookOpen className="h-4 w-4" />
                  Open Chart of Accounts
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Quick actions</CardTitle>
              <CardDescription>Billing, purchasing, dues and masters</CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-2">
              <Button asChild variant="outline" size="sm" className="justify-start">
                <Link href="/pos">
                  <Receipt className="h-4 w-4" /> POS Billing
                </Link>
              </Button>
              <Button asChild variant="outline" size="sm" className="justify-start">
                <Link href="/purchases/new">
                  <ShoppingBag className="h-4 w-4" /> New Purchase
                </Link>
              </Button>
              <Button asChild variant="outline" size="sm" className="justify-start">
                <Link href="/dues">
                  <HandCoins className="h-4 w-4" /> Dues
                </Link>
              </Button>
              <Button asChild variant="outline" size="sm" className="justify-start">
                <Link href="/vendor-payments">
                  <Wallet className="h-4 w-4" /> Vendor Pay
                </Link>
              </Button>
              <Button asChild variant="outline" size="sm" className="justify-start">
                <Link href="/inventory">
                  <ClipboardList className="h-4 w-4" /> Inventory
                </Link>
              </Button>
              <Button asChild variant="outline" size="sm" className="justify-start">
                <Link href="/till">
                  <CreditCard className="h-4 w-4" /> Till &amp; Day
                </Link>
              </Button>
              <Button asChild variant="outline" size="sm" className="justify-start">
                <Link href="/masters/items">
                  <Package className="h-4 w-4" /> Items
                </Link>
              </Button>
              <Button asChild variant="outline" size="sm" className="justify-start">
                <Link href="/accounts">
                  <BookOpen className="h-4 w-4" /> Accounts
                </Link>
              </Button>
              <Button asChild variant="outline" size="sm" className="justify-start">
                <Link href="/reports">
                  <FileBarChart className="h-4 w-4" /> Reports
                </Link>
              </Button>
              <Button asChild variant="outline" size="sm" className="justify-start">
                <Link href="/settings">
                  <Settings className="h-4 w-4" /> Backup
                </Link>
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">System Health</CardTitle>
              <CardDescription>Offline, local-only setup</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-muted-foreground">
                  <Database className="h-4 w-4" /> SQLite journal mode
                </span>
                {walOk ? (
                  <Badge variant="success">
                    <CheckCircle2 className="mr-1 h-3 w-3" /> WAL
                  </Badge>
                ) : (
                  <Badge variant="warning">{journalMode[0]?.journal_mode ?? "unknown"}</Badge>
                )}
              </div>
              {company && (
                <p className="border-t pt-2 text-xs leading-relaxed text-muted-foreground">
                  {company.name}
                  {company.address ? ` · ${company.address}` : ""}
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
