import type { Metadata } from "next";
import Link from "next/link";
import {
  AlertTriangle,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  Database,
  FileBarChart,
  HandCoins,
  HardDrive,
  Landmark,
  Package,
  Receipt,
  Settings,
  ShoppingBag,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { requireUser } from "@/lib/auth/current-user";
import { getRolePermissions } from "@/lib/permission-service";
import { hasPermission } from "@/lib/permissions";
import { prisma, ensureWal } from "@/lib/db";
import {
  adToBs,
  formatAdReadable,
  formatBsReadable,
  formatDualDate,
  formatNepalDateTime,
  nepalToday,
} from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { companyBillingType } from "@/lib/tax";
import { formatQtyFromMilli } from "@/lib/quantity";
import { qtyValuePaisa } from "@/lib/accounting/inventory";
import { EXPIRY_SOON_DAYS, expiryDaysLeft, isExpiredOn } from "@/lib/expiry";
import {
  AUTO_BACKUP_KEEP,
  AUTO_BACKUP_PREFIX,
  getBackupConfig,
  getBackupWarnings,
  listBackups,
} from "@/lib/backup-service";
import { formatBackupAge } from "@/lib/backup-age";
import { expectedCashPaisa } from "@/lib/till";
import { CODES, ACCOUNT_CLASS_LABELS, ACCOUNT_CLASS_ORDER, type AccountClass } from "@/lib/coa";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Dashboard" };

const DAY_MS = 24 * 60 * 60 * 1000;

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ denied?: string }>;
}) {
  const user = await requireUser();
  const permissions = await getRolePermissions(user.role);
  const canManageFiscalYears = hasPermission(permissions, "admin.fiscal_years");
  const canManageSettings = hasPermission(permissions, "admin.settings");
  const { denied } = await searchParams;

  await ensureWal();
  const backups = listBackups();
  const latestBackup = backups[0] ?? null;
  const backupAge = latestBackup ? formatBackupAge(latestBackup.createdAt) : null;
  const autoBackupCount = backups.filter((b) => b.name.startsWith(`${AUTO_BACKUP_PREFIX}-`)).length;
  const today = nepalToday();
  const bsToday = adToBs(today);
  const bsMonth = bsToday.slice(0, 7);
  const tomorrow = new Date(today.getTime() + DAY_MS);
  const sevenStart = new Date(today.getTime() - 6 * DAY_MS);
  const currentFiscalYear = await prisma.fiscalYear.findFirst({
    where: { startAdDate: { lte: today }, endAdDate: { gte: today } },
    orderBy: { startAdDate: "asc" },
    select: { name: true, startBsDate: true, endBsDate: true },
  });

  const [
    company,
    accounts,
    journalMode,
    customerCount,
    vendorCount,
    itemCount,
    bankCount,
    openTill,
    todaySales,
    monthSales,
    weekSales,
    monthServiceItems,
    arGroups,
    apGroups,
    stockItems,
    appointments,
    bankAccounts,
    backupConfig,
    backupWarnings,
    openBatchRows,
  ] = await Promise.all([
    prisma.companyProfile.findUnique({ where: { id: 1 } }),
    prisma.account.findMany({ select: { classification: true, isGroup: true } }),
    prisma.$queryRawUnsafe<Array<{ journal_mode: string }>>("PRAGMA journal_mode;"),
    prisma.customer.count(),
    prisma.vendor.count(),
    prisma.item.count(),
    prisma.bankAccount.count(),
    prisma.tillSession.findFirst({ where: { status: "OPEN" } }),
    prisma.sale.aggregate({
      where: { adDate: today, voucher: { status: { not: "REVERSED" } } },
      _count: { _all: true },
      _sum: { totalPaisa: true },
    }),
    prisma.sale.aggregate({
      where: { bsDate: { startsWith: bsMonth }, voucher: { status: { not: "REVERSED" } } },
      _count: { _all: true },
      _sum: { totalPaisa: true },
    }),
    prisma.sale.findMany({
      where: {
        adDate: { gte: sevenStart, lt: tomorrow },
        voucher: { status: { not: "REVERSED" } },
      },
      select: { adDate: true, totalPaisa: true },
    }),
    prisma.saleItem.findMany({
      where: {
        kind: "SERVICE",
        sale: {
          bsDate: { startsWith: bsMonth },
          voucher: { status: { not: "REVERSED" } },
        },
      },
      select: { itemName: true, qtyMilli: true, lineTotalPaisa: true, discountPaisa: true },
    }),
    prisma.voucherLine.groupBy({
      by: ["partyId"],
      where: {
        partyType: "CUSTOMER",
        partyId: { not: null },
        account: { code: CODES.RECEIVABLE },
      },
      _sum: { debitPaisa: true, creditPaisa: true },
    }),
    prisma.voucherLine.groupBy({
      by: ["partyId"],
      where: {
        partyType: "VENDOR",
        partyId: { not: null },
        account: { code: CODES.PAYABLE },
      },
      _sum: { debitPaisa: true, creditPaisa: true },
    }),
    prisma.item.findMany({
      where: { active: true, kind: { in: ["RETAIL_PRODUCT", "SALON_CONSUMABLE"] } },
      select: {
        id: true,
        name: true,
        unit: true,
        stockQtyMilli: true,
        reorderLevelMilli: true,
        avgCostPaisa: true,
      },
    }),
    prisma.appointment.findMany({
      where: {
        adDate: { gte: today, lt: tomorrow },
        status: { in: ["BOOKED", "DONE"] },
      },
      orderBy: [{ startTime: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        startTime: true,
        status: true,
        customerName: true,
        staff: { select: { name: true } },
      },
    }),
    prisma.bankAccount.findMany({
      where: { active: true, account: { active: true } },
      select: { accountId: true },
    }),
    getBackupConfig(),
    getBackupWarnings(),
    prisma.itemBatch.findMany({
      where: { remainingQtyMilli: { gt: 0 } },
      include: {
        item: {
          select: { id: true, name: true, sku: true, unit: true, avgCostPaisa: true, stockQtyMilli: true, active: true },
        },
      },
      orderBy: [{ expiryDate: "asc" }, { createdAt: "asc" }],
    }),
  ]);

  const backupNeedsAttention =
    !latestBackup || (backupAge?.stale ?? false) || backupWarnings.length > 0;

  // ---- Customer dues / vendor payables from party ledger lines ----
  let duesTotal = 0;
  let dueCustomers = 0;
  for (const g of arGroups) {
    const net = (g._sum.debitPaisa ?? 0) - (g._sum.creditPaisa ?? 0);
    if (net > 0) {
      duesTotal += net;
      dueCustomers += 1;
    }
  }
  let payablesTotal = 0;
  let payableVendors = 0;
  for (const g of apGroups) {
    const net = (g._sum.creditPaisa ?? 0) - (g._sum.debitPaisa ?? 0);
    if (net > 0) {
      payablesTotal += net;
      payableVendors += 1;
    }
  }

  // ---- Expiry and missing-batch worklist ----
  const batchedByItem = new Map<string, number>();
  for (const b of openBatchRows) {
    batchedByItem.set(b.itemId, (batchedByItem.get(b.itemId) ?? 0) + b.remainingQtyMilli);
  }
  const expiredBatches = openBatchRows.filter((b) => isExpiredOn(b.expiryDate, today));
  const nearExpiryBatches = openBatchRows.filter((b) => {
    if (isExpiredOn(b.expiryDate, today)) return false;
    const days = expiryDaysLeft(b.expiryDate, today);
    return days !== null && days <= EXPIRY_SOON_DAYS;
  });
  const missingBatchItems = stockItems
    .filter((it) => it.stockQtyMilli > 0)
    .map((it) => {
      const batched = batchedByItem.get(it.id) ?? 0;
      const unbatchedQtyMilli = Math.max(0, it.stockQtyMilli - batched);
      let valuePaisa = 0;
      try {
        valuePaisa = qtyValuePaisa(unbatchedQtyMilli, it.avgCostPaisa);
      } catch {
        valuePaisa = 0;
      }
      return { ...it, unbatchedQtyMilli, valuePaisa };
    })
    .filter((it) => it.unbatchedQtyMilli > 0);
  const missingBatchValue = missingBatchItems.reduce((s, it) => s + it.valuePaisa, 0);

  // ---- Low stock ----
  const lowStock = stockItems
    .filter(
      (i) =>
        (i.reorderLevelMilli > 0 && i.stockQtyMilli <= i.reorderLevelMilli) ||
        i.stockQtyMilli <= 0,
    )
    .sort((a, b) => a.stockQtyMilli - b.stockQtyMilli || a.name.localeCompare(b.name));

  // ---- 7-day sales trend ----
  const trendDays = Array.from({ length: 7 }, (_, idx) => {
    const d = new Date(today.getTime() - (6 - idx) * DAY_MS);
    return {
      key: adToBs(d),
      label: formatAdReadable(d).replace(/\s+\d{4}$/, ""),
      bsShort: formatBsReadable(adToBs(d)),
      totalPaisa: 0,
      bills: 0,
    };
  });
  const trendByKey = new Map(trendDays.map((d) => [d.key, d]));
  for (const s of weekSales) {
    const key = adToBs(s.adDate);
    const day = trendByKey.get(key);
    if (!day) continue;
    day.totalPaisa += s.totalPaisa;
    day.bills += 1;
  }
  const trendMax = Math.max(1, ...trendDays.map((d) => d.totalPaisa));
  const weekTotal = trendDays.reduce((s, d) => s + d.totalPaisa, 0);

  // ---- Top services this BS month ----
  const serviceMap = new Map<string, { revenuePaisa: number }>();
  const serviceUnits = new Map<string, number>();
  for (const it of monthServiceItems) {
    const entry = serviceMap.get(it.itemName) ?? { revenuePaisa: 0 };
    entry.revenuePaisa += it.lineTotalPaisa - it.discountPaisa;
    serviceMap.set(it.itemName, entry);
    serviceUnits.set(it.itemName, (serviceUnits.get(it.itemName) ?? 0) + it.qtyMilli);
  }
  const topServices = [...serviceMap.entries()]
    .map(([name, v]) => ({ name, revenuePaisa: v.revenuePaisa, qtyMilli: serviceUnits.get(name) ?? 0 }))
    .sort((a, b) => b.revenuePaisa - a.revenuePaisa || a.name.localeCompare(b.name))
    .slice(0, 5);

  // ---- Cash position ----
  let expectedTillCash = 0;
  if (openTill) {
    const movements = await prisma.tillMovement.findMany({
      where: { tillSessionId: openTill.id },
      select: { type: true, amountPaisa: true },
    });
    try {
      expectedTillCash = expectedCashPaisa(openTill.openingFloatPaisa, movements);
    } catch {
      expectedTillCash = openTill.openingFloatPaisa;
    }
  }
  const bankTotals = bankAccounts.length
    ? await prisma.voucherLine.groupBy({
        by: ["accountId"],
        where: { accountId: { in: bankAccounts.map((b) => b.accountId) } },
        _sum: { debitPaisa: true, creditPaisa: true },
      })
    : [];
  const bankBalance = bankTotals.reduce(
    (s, b) => s + (b._sum.debitPaisa ?? 0) - (b._sum.creditPaisa ?? 0),
    0,
  );

  // ---- Account class counts (kept for the COA summary) ----
  const counts = new Map<string, number>();
  for (const a of accounts) {
    if (a.isGroup) continue;
    counts.set(a.classification, (counts.get(a.classification) ?? 0) + 1);
  }
  const walOk = (journalMode[0]?.journal_mode ?? "").toLowerCase() === "wal";

  const todayTotal = todaySales._sum.totalPaisa ?? 0;
  const monthTotal = monthSales._sum.totalPaisa ?? 0;

  const summaryCards = [
    {
      title: "Today's Sales",
      allowed: hasPermission(permissions, "sales.list"),
      icon: Receipt,
      value: formatNPR(todayTotal),
      sub: `${todaySales._count._all} bill${todaySales._count._all === 1 ? "" : "s"} today · ${formatBsReadable(bsToday)} BS`,
    },
    {
      title: "This Month Sales",
      allowed: hasPermission(permissions, "sales.list"),
      icon: TrendingUp,
      value: formatNPR(monthTotal),
      sub: `${monthSales._count._all} bills in ${bsMonth} BS`,
    },
    {
      title: "Customer Dues",
      allowed: hasPermission(permissions, "sales.dues"),
      icon: HandCoins,
      value: formatNPR(duesTotal),
      sub: `${dueCustomers} customer${dueCustomers === 1 ? "" : "s"} with dues`,
    },
    {
      title: "Vendor Payables",
      allowed: hasPermission(permissions, "purchases.vendor_payments"),
      icon: Wallet,
      value: formatNPR(payablesTotal),
      sub: `${payableVendors} vendor${payableVendors === 1 ? "" : "s"} to pay`,
    },
    {
      title: "Cash & Bank",
      allowed:
        hasPermission(permissions, "finance.till") || hasPermission(permissions, "finance.banks"),
      icon: Landmark,
      value: formatNPR(expectedTillCash + bankBalance),
      sub: `Till ${openTill ? formatNPR(expectedTillCash) : "closed"} · Bank ${formatNPR(bankBalance)}`,
    },
  ];

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-bold tracking-tight">Dashboard</h1>
        <p className="text-sm text-muted-foreground">
          {formatDualDate(today)}
          {currentFiscalYear
            ? ` · Fiscal Year ${currentFiscalYear.name} · ${formatBsReadable(currentFiscalYear.startBsDate)} – ${formatBsReadable(currentFiscalYear.endBsDate)} BS`
            : " · No fiscal year set for today"}
        </p>
      </div>

      {denied && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          You do not have permission to open that page. Ask an Admin to allow it in Roles &amp; Permissions.
        </div>
      )}

      {!currentFiscalYear && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-medium">No fiscal year is set for today.</p>
              <p className="text-xs">
                Create a fiscal year in Settings → Fiscal years before billing, posting vouchers
                or loading demo data.
              </p>
            </div>
          </div>
          {canManageFiscalYears && (
            <Button asChild size="sm">
              <Link href="/settings/fiscal-years">Create fiscal year</Link>
            </Button>
          )}
        </div>
      )}

      {backupWarnings.length > 0 && (
        <div className="space-y-1 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900">
          {backupWarnings.map((w) => (
            <p key={w} className="flex items-start gap-2 font-medium">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {w}
            </p>
          ))}
        </div>
      )}

      {hasPermission(permissions, "stock.expiry") && (expiredBatches.length > 0 ||
        nearExpiryBatches.length > 0 ||
        missingBatchItems.length > 0) && (
        <Card className="border-amber-300 bg-amber-50/40">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <AlertTriangle className="h-4 w-4 text-amber-600" /> Expiry &amp; batch worklist
              </CardTitle>
              <Button asChild variant="outline" size="sm">
                <Link href="/inventory/expiry">Open expiry &amp; batches</Link>
              </Button>
            </div>
            <CardDescription>
              Handle expired stock before billing. Add batch labels for unbatched stock.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-3">
            <div className="rounded-lg border border-red-200 bg-red-50 p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-red-800">
                Expired batches
              </p>
              <p className="mt-1 text-2xl font-bold text-red-900">{expiredBatches.length}</p>
              {expiredBatches.slice(0, 3).map((b) => (
                <p key={b.id} className="truncate text-xs text-red-900">
                  {b.item.name} · {b.batchNo || "no batch no."} ·{" "}
                  {formatQtyFromMilli(b.remainingQtyMilli)} {b.item.unit}
                </p>
              ))}
              {expiredBatches.length > 3 && (
                <p className="text-[11px] text-red-800">+{expiredBatches.length - 3} more</p>
              )}
            </div>
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">
                Near expiry ({EXPIRY_SOON_DAYS} days)
              </p>
              <p className="mt-1 text-2xl font-bold text-amber-900">{nearExpiryBatches.length}</p>
              {nearExpiryBatches.slice(0, 3).map((b) => (
                <p key={b.id} className="truncate text-xs text-amber-900">
                  {b.item.name} · {b.batchNo || "no batch no."} ·{" "}
                  {expiryDaysLeft(b.expiryDate, today)} day(s)
                </p>
              ))}
              {nearExpiryBatches.length > 3 && (
                <p className="text-[11px] text-amber-800">+{nearExpiryBatches.length - 3} more</p>
              )}
            </div>
            <div className="rounded-lg border bg-card p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Missing batches
              </p>
              <p className="mt-1 text-2xl font-bold">{missingBatchItems.length}</p>
              <p className="text-[11px] text-muted-foreground">
                Unbatched value {formatNPR(missingBatchValue)}
              </p>
              {missingBatchItems.slice(0, 3).map((it) => (
                <p key={it.id} className="truncate text-xs text-foreground">
                  {it.name} · {formatQtyFromMilli(it.unbatchedQtyMilli)} {it.unit} unbatched
                </p>
              ))}
              {missingBatchItems.length > 3 && (
                <p className="text-[11px] text-muted-foreground">+{missingBatchItems.length - 3} more</p>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {summaryCards
          .filter((card) => card.allowed)
          .map((card) => {
          const Icon = card.icon;
          return (
            <Card key={card.title}>
              <CardContent className="p-4">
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
        <CardContent className="flex flex-col gap-4 p-4 xl:flex-row xl:items-center xl:justify-between">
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
                {backupConfig.dailyEnabled && (
                  <Badge variant={backupConfig.lastDailyStatus === "FAILED" ? "destructive" : "secondary"}>
                    Daily: {backupConfig.lastDailyStatus || "not run yet"}
                  </Badge>
                )}
                {backupConfig.secondaryDir && (
                  <Badge variant={backupConfig.lastOffsiteStatus === "FAILED" ? "destructive" : "secondary"}>
                    Second copy: {backupConfig.lastOffsiteStatus || "not run yet"}
                  </Badge>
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
                  A daily backup runs automatically when the app is opened, or create one in Settings.
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                Backups are saved at till close (newest {AUTO_BACKUP_KEEP} kept
                {autoBackupCount > 0 ? `, ${autoBackupCount} saved now` : ""}) and once a day
                (newest 10 kept).{" "}
                {backupConfig.secondaryDir
                  ? `Second copy folder: ${backupConfig.secondaryDir}`
                  : "No second copy folder is set."}
              </p>
            </div>
          </div>

          <div className="max-w-md shrink-0 rounded-lg border border-dashed bg-card/70 p-4 text-xs leading-relaxed">
            <p className="flex items-center gap-2 text-sm font-medium text-foreground">
              <HardDrive className="h-4 w-4 text-primary" /> Keep a copy off this PC
            </p>
            <p className="mt-1 text-muted-foreground">
              {backupConfig.secondaryDir
                ? "Backups are copied to your second folder after each daily and manual backup. Check that the USB drive or network folder is connected."
                : "Set a second folder on a USB drive or network folder in Settings so a lost or broken PC does not take every backup with it."}
            </p>
            {canManageSettings ? (
              <Button asChild variant="outline" size="sm" className="mt-3">
                <Link href="/settings">
                  <Settings className="h-4 w-4" /> Open Settings &amp; Backup
                </Link>
              </Button>
            ) : (
              <p className="mt-2 text-muted-foreground">
                Ask an admin to set up the second copy folder and backups.
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-base">Last 7 days sales</CardTitle>
                <Badge variant="secondary">Total {formatNPR(weekTotal)}</Badge>
              </div>
              <CardDescription>Posted sales (tax included), reversed bills excluded.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {trendDays.map((d) => (
                <div key={d.key} className="flex items-center gap-3 text-xs">
                  <span className="w-20 shrink-0 whitespace-nowrap font-medium">{d.bsShort}</span>
                  <div className="h-5 flex-1 overflow-hidden rounded bg-muted">
                    <div
                      className="h-full rounded bg-primary/80"
                      style={{ width: `${Math.round((d.totalPaisa / trendMax) * 100)}%` }}
                    />
                  </div>
                  <span className="w-28 shrink-0 text-right font-mono font-semibold">
                    {formatNPR(d.totalPaisa)}
                  </span>
                  <span className="w-10 shrink-0 text-right text-muted-foreground">{d.bills}b</span>
                </div>
              ))}
            </CardContent>
          </Card>

          <div className="grid gap-4 sm:grid-cols-2">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Top services this month</CardTitle>
                <CardDescription>{bsMonth} BS, after line discounts.</CardDescription>
              </CardHeader>
              <CardContent>
                {topServices.length === 0 ? (
                  <p className="py-4 text-center text-sm text-muted-foreground">
                    No services sold this month yet.
                  </p>
                ) : (
                  <ol className="space-y-2">
                    {topServices.map((s, idx) => (
                      <li key={s.name} className="flex items-center justify-between gap-2 text-sm">
                        <span className="min-w-0 truncate">
                          <span className="mr-1.5 text-xs text-muted-foreground">{idx + 1}.</span>
                          {s.name}
                          <span className="ml-1 text-xs text-muted-foreground">
                            ×{formatQtyFromMilli(s.qtyMilli)}
                          </span>
                        </span>
                        <span className="shrink-0 font-mono text-xs font-semibold">
                          {formatNPR(s.revenuePaisa)}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
              </CardContent>
            </Card>

            {hasPermission(permissions, "stock.inventory") && (
            <Card className={lowStock.length > 0 ? "border-amber-300" : undefined}>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <AlertTriangle className="h-4 w-4 text-amber-600" /> Low stock
                  </CardTitle>
                  <Badge variant={lowStock.length > 0 ? "warning" : "success"}>{lowStock.length}</Badge>
                </div>
                <CardDescription>At or below reorder level, or out of stock.</CardDescription>
              </CardHeader>
              <CardContent>
                {lowStock.length === 0 ? (
                  <p className="py-4 text-center text-sm text-muted-foreground">
                    All stock items are above their reorder level.
                  </p>
                ) : (
                  <>
                    <ul className="space-y-1.5">
                      {lowStock.slice(0, 5).map((i) => (
                        <li key={i.id} className="flex items-center justify-between gap-2 text-sm">
                          <span className="min-w-0 truncate">{i.name}</span>
                          <span className="shrink-0 font-mono text-xs">
                            <span className={i.stockQtyMilli <= 0 ? "text-red-700 font-semibold" : "font-semibold"}>
                              {formatQtyFromMilli(i.stockQtyMilli)} {i.unit}
                            </span>
                            <span className="text-muted-foreground">
                              {" "}
                              / reorder {formatQtyFromMilli(i.reorderLevelMilli)}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                    <Button asChild variant="outline" size="sm" className="mt-3">
                      <Link href="/inventory">Open inventory</Link>
                    </Button>
                  </>
                )}
              </CardContent>
            </Card>
            )}
          </div>

          {hasPermission(permissions, "sales.appointments") && (
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-base">Today&apos;s appointments</CardTitle>
                <Badge variant="secondary">{appointments.length}</Badge>
              </div>
              <CardDescription>Booked or done for {formatBsReadable(bsToday)} BS.</CardDescription>
            </CardHeader>
            <CardContent>
              {appointments.length === 0 ? (
                <p className="py-3 text-center text-sm text-muted-foreground">
                  No appointments booked for today.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {appointments.slice(0, 6).map((a) => (
                    <li key={a.id} className="flex items-center justify-between gap-2 text-sm">
                      <span className="min-w-0 truncate">
                        <span className="mr-2 font-mono text-xs font-semibold">{a.startTime}</span>
                        {a.customerName}
                        <span className="ml-1 text-xs text-muted-foreground">
                          {a.staff?.name ? `· ${a.staff.name}` : "· Any staff"}
                        </span>
                      </span>
                      <Badge variant={a.status === "DONE" ? "success" : "secondary"}>
                        {a.status === "DONE" ? "Done" : "Booked"}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
              <Button asChild variant="outline" size="sm" className="mt-3">
                <Link href="/appointments">
                  <CalendarClock className="h-4 w-4" /> Open appointments
                </Link>
              </Button>
            </CardContent>
          </Card>
          )}
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Quick actions</CardTitle>
              <CardDescription>Billing, purchasing, dues and masters</CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-2">
              {[
                { href: "/pos", label: "POS Billing", icon: Receipt, permission: "sales.pos" },
                { href: "/purchases/new", label: "New Purchase", icon: ShoppingBag, permission: "purchases.entry" },
                { href: "/wallet", label: "Wallet", icon: Wallet, permission: "sales.wallet" },
                { href: "/appointments", label: "Appointments", icon: CalendarClock, permission: "sales.appointments" },
                { href: "/dues", label: "Dues", icon: HandCoins, permission: "sales.dues" },
                { href: "/vendor-payments", label: "Vendor Pay", icon: Wallet, permission: "purchases.vendor_payments" },
                { href: "/inventory", label: "Inventory", icon: ClipboardList, permission: "stock.inventory" },
                { href: "/inventory/stocktake", label: "Stocktake", icon: ClipboardList, permission: "stock.stocktake" },
                { href: "/till", label: "Till & Day", icon: CreditCard, permission: "finance.till" },
                { href: "/returns", label: "Sales Return", icon: Package, permission: "sales.returns" },
                { href: "/reports", label: "Reports", icon: FileBarChart, permission: "reports.view" },
                { href: "/settings", label: "Backup", icon: Settings, permission: "admin.settings" },
              ]
                .filter((a) => hasPermission(permissions, a.permission))
                .map((a) => (
                <Button key={a.label} asChild variant="outline" size="sm" className="justify-start">
                  <Link href={a.href}>
                    <a.icon className="h-4 w-4" /> {a.label}
                  </Link>
                </Button>
              ))}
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
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-muted-foreground">
                  <CreditCard className="h-4 w-4" /> Till
                </span>
                <Badge variant={openTill ? "success" : "muted"}>
                  {openTill ? openTill.sessionNo : "Closed"}
                </Badge>
              </div>
              <p className="border-t pt-2 text-xs leading-relaxed text-muted-foreground">
                {itemCount} items · {customerCount} customers · {vendorCount} vendors ·{" "}
                {bankCount} bank accounts
              </p>
              {company && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {company.name}
                  {company.address ? ` · ${company.address}` : ""}
                  {companyBillingType(company) === "VAT"
                    ? ` · VAT ${company.vatRatePercent}%`
                    : " · PAN billing (no VAT)"}
                </p>
              )}
            </CardContent>
          </Card>

          {hasPermission(permissions, "finance.accounts") && (
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <BookOpen className="h-4 w-4 text-primary" /> Chart of Accounts
              </CardTitle>
              <CardDescription>Seeded NFRS for SMEs / NAS heads.</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 gap-1.5">
                {ACCOUNT_CLASS_ORDER.map((cls) => (
                  <div
                    key={cls}
                    className="flex items-center justify-between rounded-md border bg-background/60 px-2 py-1.5"
                  >
                    <span className="truncate text-xs">{ACCOUNT_CLASS_LABELS[cls as AccountClass]}</span>
                    <Badge variant="secondary" className="ml-1">
                      {counts.get(cls) ?? 0}
                    </Badge>
                  </div>
                ))}
              </div>
              <Button asChild variant="outline" size="sm" className="mt-3 w-full">
                <Link href="/accounts">Open Chart of Accounts</Link>
              </Button>
            </CardContent>
          </Card>
          )}
        </div>
      </div>
    </div>
  );
}
