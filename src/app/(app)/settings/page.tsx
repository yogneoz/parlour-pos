import type { Metadata } from "next";
import { existsSync, statSync } from "node:fs";
import { CheckCircle2, Database, FolderOpen, ShieldCheck } from "lucide-react";
import { requireAdmin } from "@/lib/auth/current-user";
import { prisma, ensureWal } from "@/lib/db";
import { BACKUP_DIR, listBackups, resolveDbFile } from "@/lib/backup-service";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { BackupPanel, type BackupRow } from "./backup-panel";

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

function nepalDateTime(d: Date): string {
  const text = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "Asia/Kathmandu",
  }).format(d);
  return `${text} NPT`;
}

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ backed?: string; restored?: string }>;
}) {
  await requireAdmin();
  const { backed, restored } = await searchParams;
  await ensureWal();

  const dbFile = resolveDbFile();
  const dbExists = existsSync(dbFile);
  const dbSize = dbExists ? statSync(dbFile).size : 0;
  const [journalMode, users, accounts, vouchers, sales, purchases, customers, items] =
    await Promise.all([
      prisma.$queryRawUnsafe<Array<{ journal_mode: string }>>("PRAGMA journal_mode;"),
      prisma.user.count(),
      prisma.account.count(),
      prisma.voucher.count(),
      prisma.sale.count(),
      prisma.purchase.count(),
      prisma.customer.count(),
      prisma.item.count(),
    ]);
  const walOk = (journalMode[0]?.journal_mode ?? "").toLowerCase() === "wal";

  const backups: BackupRow[] = listBackups().map((b) => ({
    name: b.name,
    sizeText: formatBytes(b.sizeBytes),
    createdText: nepalDateTime(b.createdAt),
  }));

  const dbStats: Array<[string, string]> = [
    ["Vouchers", String(vouchers)],
    ["Sales bills", String(sales)],
    ["Purchase bills", String(purchases)],
    ["Ledger accounts", String(accounts)],
    ["Users", String(users)],
    ["Customers", String(customers)],
    ["Items", String(items)],
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight">Settings &amp; Backup</h1>
        <p className="text-sm text-muted-foreground">
          Admin only. Back up the local SQLite database, download a copy, or restore an earlier
          backup. Everything stays on this computer.
        </p>
      </div>

      {backed && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" />
          Backup created: <span className="font-mono text-xs">{backed}</span>
        </div>
      )}
      {restored && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" />
          Database restored from <span className="font-mono text-xs">{restored}</span>. A safety
          copy of the previous database was saved first.
        </div>
      )}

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

      <BackupPanel backups={backups} />

      <Card className="border-dashed">
        <CardContent className="flex items-start gap-3 p-5 text-sm">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
          <div className="space-y-1 text-xs leading-relaxed text-muted-foreground">
            <p className="text-sm font-medium text-foreground">How restore works</p>
            <p>
              Every restore first saves a safety copy (<code>pre-restore-YYYYMMDD-HHMMSS.db</code>)
              in the <code>backups</code> folder, then replaces the live database and turns WAL
              mode back on. Restores and backup creation are written to the audit log.
            </p>
            <p className="flex items-center gap-1">
              <Database className="h-3.5 w-3.5" /> Copy backups to a USB drive or another computer
              regularly. The backups folder is inside the project folder and is not committed to
              git.
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
