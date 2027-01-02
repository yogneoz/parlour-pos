import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  CalendarDays,
  CheckCircle2,
  Lock,
  Wallet,
} from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { CODES } from "@/lib/coa";
import { prisma } from "@/lib/db";
import {
  formatAdReadable,
  formatBsReadable,
  formatDualDate,
  nepalToday,
} from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import {
  MOVEMENT_LABELS,
  MOVEMENT_SIGN,
  expectedCashPaisa,
  type MovementType,
} from "@/lib/till";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { QuickActionDialog } from "@/components/ui/quick-action-dialog";
import { RegisterFilterCard } from "@/components/register-filter-card";
import {
  REGISTER_SEARCH_MAX,
  filterText,
  registerDateRange,
  type FilterParam,
} from "@/lib/register-filters";
import { parseRegisterDateFilter } from "@/lib/register-date-server";
import { CloseTillForm, MovementForm, OpenTillForm } from "./till-forms";

export const metadata: Metadata = { title: "Till & Day" };

function nepalTime(date: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kathmandu",
  }).format(date);
}

function movementBadge(type: string) {
  const positive = (MOVEMENT_SIGN[type as MovementType] ?? -1) > 0;
  return (
    <Badge variant={positive ? "success" : "warning"}>
      {positive ? <ArrowUpCircle className="mr-1 h-3 w-3" /> : <ArrowDownCircle className="mr-1 h-3 w-3" />}
      {MOVEMENT_LABELS[type as MovementType] ?? type}
    </Badge>
  );
}

function differenceText(diff: number): string {
  if (diff === 0) return "balanced";
  return diff > 0 ? `over by ${formatNPR(diff)}` : `short by ${formatNPR(-diff)}`;
}

export default async function TillPage({
  searchParams,
}: {
  searchParams: Promise<{
    opened?: string;
    closed?: string;
    movement?: string;
    autoBackup?: string;
    action?: string;
    q?: FilterParam;
    fromBs?: FilterParam;
    toBs?: FilterParam;
    bsMonth?: FilterParam;
    bsQuarter?: FilterParam;
    dateAll?: FilterParam;
  }>;
}) {
  await requirePermission("finance.till");
  const params = await searchParams;
  const { opened, closed, movement, autoBackup, action } = params;
  const q = filterText(params.q);
  const dateFilter = await parseRegisterDateFilter(params, { defaultRange: "fytd" });
  const closedWhere: Prisma.TillSessionWhereInput = { status: "CLOSED" };
  if (q) {
    closedWhere.OR = [
      { sessionNo: { contains: q } },
      { closedBy: { is: { name: { contains: q } } } },
      { openedBy: { is: { name: { contains: q } } } },
      { closeNote: { contains: q } },
    ];
  }
  const adRange = registerDateRange(dateFilter);
  if (adRange) closedWhere.adDate = adRange;
  const activeFilterCount = (q ? 1 : 0) + dateFilter.activeCount;
  const autoBackupName =
    autoBackup && /^auto-close-[A-Za-z0-9-]+\.db$/.test(autoBackup) ? autoBackup : null;
  const autoBackupFailed = autoBackup === "fail";

  const openSession = await prisma.tillSession.findFirst({
    where: { status: "OPEN" },
    include: {
      openedBy: { select: { name: true } },
      openingAccount: { select: { code: true, name: true } },
      openingVoucher: { select: { voucherNo: true } },
      movements: {
        orderBy: { createdAt: "desc" },
        include: {
          account: { select: { code: true, name: true } },
          voucher: { select: { voucherNo: true } },
          createdBy: { select: { name: true } },
        },
      },
    },
  });

  const closedSession = closed
    ? await prisma.tillSession.findUnique({
        where: { sessionNo: closed },
        include: {
          closeVoucher: { select: { voucherNo: true } },
          closingAccount: { select: { code: true, name: true } },
          handoverVoucher: { select: { voucherNo: true } },
        },
      })
    : null;

  const recentClosed = await prisma.tillSession.findMany({
    where: closedWhere,
    orderBy: { closedAt: "desc" },
    take: 50,
    include: {
      openedBy: { select: { name: true } },
      closedBy: { select: { name: true } },
      closeVoucher: { select: { voucherNo: true } },
    },
  });

  const accountRows = await prisma.account.findMany({
    where: { active: true, isGroup: false, isTill: false },
    orderBy: { code: "asc" },
    select: {
      id: true,
      code: true,
      name: true,
      type: true,
      classification: true,
      isCash: true,
      isBank: true,
      bankAccount: { select: { type: true } },
    },
  });
  const accounts = accountRows
    .filter((a) => a.bankAccount?.type !== "QR_SETTLEMENT")
    .map((a) => ({
      id: a.id,
      code: a.code,
      name: a.name,
      type: a.type,
      classification: a.classification,
      isCash: a.isCash,
      isBank: a.isBank,
    }));

  const expected = openSession
    ? expectedCashPaisa(openSession.openingFloatPaisa, openSession.movements)
    : 0;
  const defaultAccountId =
    accounts.find((a) => a.code === CODES.PETTY_CASH)?.id ??
    accounts.find((a) => a.isCash || a.isBank)?.id ??
    accounts[0]?.id ??
    "";

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Till &amp; Day</h1>
          <p className="text-sm text-muted-foreground">
            Open the day with an opening cash float, record cash in/out, then close and reconcile.
            Today: {formatDualDate(nepalToday())}
          </p>
        </div>
        {openSession ? (
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link href="/till?action=movement" scroll={false}>
                <ArrowDownCircle className="h-4 w-4" /> Cash in / cash out
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/till?action=close" scroll={false}>
                <Lock className="h-4 w-4" /> Close till
              </Link>
            </Button>
          </div>
        ) : (
          <Button asChild>
            <Link href="/till?action=open" scroll={false}>
              <Wallet className="h-4 w-4" /> Open till
            </Link>
          </Button>
        )}
      </div>

      {opened && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" />
          Till {opened} is open. You can record cash movements or close the day.
        </div>
      )}
      {movement && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" />
          Cash movement recorded and its voucher posted.
        </div>
      )}
      {closed && closedSession && (
        <div className="flex items-start gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-medium">Till {closedSession.sessionNo} closed and locked.</p>
            <p className="text-xs leading-relaxed">
              Expected {formatNPR(closedSession.expectedCashPaisa ?? 0)}, actual{" "}
              {formatNPR(closedSession.actualCashPaisa ?? 0)} —{" "}
              {differenceText(closedSession.differencePaisa ?? 0)}.
              {closedSession.closeVoucher
                ? ` Voucher ${closedSession.closeVoucher.voucherNo} posted to Cash Over/Short.`
                : " No over/short voucher was needed."}
              {closedSession.closingAccount && closedSession.handoverVoucher
                ? ` Cash ${formatNPR(closedSession.actualCashPaisa ?? 0)} handed over to ${closedSession.closingAccount.name} (voucher ${closedSession.handoverVoucher.voucherNo}).`
                : (closedSession.actualCashPaisa ?? 0) === 0
                  ? " No cash was handed over."
                  : ""}
            </p>
          </div>
        </div>
      )}
      {closed && closedSession && autoBackupName && (
        <div className="flex items-start gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-medium">
              Automatic backup saved: <span className="font-mono text-xs">{autoBackupName}</span>
            </p>
            <p className="text-xs leading-relaxed">
              It is in the backups folder on this computer. Copy it to a USB drive or another
              computer to keep it safe.
            </p>
          </div>
        </div>
      )}
      {closed && closedSession && autoBackupFailed && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-medium">Automatic backup did not run.</p>
            <p className="text-xs leading-relaxed">
              The till is closed. Open Settings → Create backup now to make one by hand, or ask
              an admin.
            </p>
          </div>
        </div>
      )}

      {openSession ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card>
              <CardContent className="p-4">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Current till</p>
                <p className="mt-2 flex items-center gap-2 text-lg font-bold leading-tight">
                  {openSession.sessionNo}
                  <Badge variant="success">OPEN</Badge>
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Opened by {openSession.openedBy.name} at {nepalTime(openSession.openedAt)}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Opening float</p>
                <p className="mt-2 text-lg font-bold leading-tight">{formatNPR(openSession.openingFloatPaisa)}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {openSession.openingAccount
                    ? `From ${openSession.openingAccount.code} ${openSession.openingAccount.name}`
                    : "Cash placed at day start"}
                  {openSession.openingVoucher ? ` · ${openSession.openingVoucher.voucherNo}` : ""}
                </p>
              </CardContent>
            </Card>
            <Card className="border-primary/30 bg-accent/40">
              <CardContent className="p-4">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Expected cash in drawer</p>
                <p className="mt-2 text-lg font-bold leading-tight text-primary">{formatNPR(expected)}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Float + cash in − cash out
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Business day</p>
                <p className="mt-2 text-sm font-bold leading-tight">{formatBsReadable(openSession.bsDate)} BS</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {formatAdReadable(openSession.adDate)} · FY {openSession.bsFiscalYear}
                </p>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-base">Cash movements in this till</CardTitle>
                <Badge variant="secondary">{openSession.movements.length}</Badge>
              </div>
              <CardDescription>
                Each movement is linked to its posted voucher. Sales and due collections appear here from Phase 3.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {openSession.movements.length === 0 ? (
                <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
                  <Wallet className="h-8 w-8 text-muted-foreground/50" />
                  No cash movements yet today.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                        <th className="px-3 py-1.5 font-medium">Time</th>
                        <th className="px-3 py-1.5 font-medium">Type</th>
                        <th className="px-3 py-1.5 font-medium">Against account</th>
                        <th className="hidden px-3 py-1.5 font-medium md:table-cell">Note</th>
                        <th className="px-3 py-1.5 font-medium">Voucher</th>
                        <th className="px-3 py-1.5 text-right font-medium">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {openSession.movements.map((m) => {
                        const sign = MOVEMENT_SIGN[m.type as MovementType] ?? -1;
                        return (
                          <tr key={m.id} className="border-t last:border-b-0">
                            <td className="whitespace-nowrap px-3 py-1.5 text-xs text-muted-foreground">
                              {nepalTime(m.createdAt)}
                              <span className="block text-[11px]">by {m.createdBy.name}</span>
                            </td>
                            <td className="px-3 py-1.5">{movementBadge(m.type)}</td>
                            <td className="px-3 py-1.5 text-xs">
                              <span className="font-mono">{m.account.code}</span> {m.account.name}
                            </td>
                            <td className="hidden px-3 py-1.5 text-xs text-muted-foreground md:table-cell">
                              {m.note || "—"}
                            </td>
                            <td className="px-3 py-1.5 font-mono text-xs">{m.voucher?.voucherNo ?? "—"}</td>
                            <td
                              className={
                                sign > 0
                                  ? "px-3 py-1.5 text-right font-mono text-xs font-semibold text-success"
                                  : "px-3 py-1.5 text-right font-mono text-xs font-semibold text-destructive"
                              }
                            >
                              {sign > 0 ? "+" : "−"}
                              {formatNPR(m.amountPaisa)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

        </>
      ) : (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center gap-2 p-8 text-center text-sm text-muted-foreground">
            <Lock className="h-8 w-8 text-muted-foreground/50" />
            <p className="font-medium text-foreground">Till closed</p>
            <p className="max-w-sm text-xs leading-relaxed">
              Open the till to record cash movements. Closing a till posts any cash over/short to
              6060 Cash Over/Short and locks the day.
            </p>
            <p className="mt-1 flex items-center gap-1 text-xs">
              <CalendarDays className="h-3.5 w-3.5" /> Business date: {formatDualDate(nepalToday())}
            </p>
          </CardContent>
        </Card>
      )}

      <RegisterFilterCard
        action="/till"
        dateFilter={dateFilter}
        activeFilterCount={activeFilterCount}
        resultCount={recentClosed.length}
        resultLabel="closed tills"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: q,
            placeholder: "Till no., cashier or note",
            maxLength: REGISTER_SEARCH_MAX,
          },
        ]}
      />

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Recent closed tills</CardTitle>
            <Badge variant="secondary">{recentClosed.length}</Badge>
          </div>
          <CardDescription>Reconciliation history. Closed tills are locked and cannot be edited.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {recentClosed.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
              <AlertTriangle className="h-8 w-8 text-muted-foreground/50" />
              {activeFilterCount > 0 ? (
                <>
                  No closed tills match these filters.{" "}
                  <Link href="/till" className="font-medium text-primary hover:underline">
                    Clear filters
                  </Link>
                </>
              ) : dateFilter.isDefault ? (
                "No closed tills in the current fiscal year. Change the BS date range, month or quarter."
              ) : (
                "No closed tills yet."
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Till</th>
                    <th className="px-3 py-1.5 font-medium">Business day</th>
                    <th className="px-3 py-1.5 font-medium">Closed by</th>
                    <th className="px-3 py-1.5 text-right font-medium">Opening</th>
                    <th className="px-3 py-1.5 text-right font-medium">Expected</th>
                    <th className="px-3 py-1.5 text-right font-medium">Actual</th>
                    <th className="px-3 py-1.5 text-right font-medium">Over / (Short)</th>
                    <th className="hidden px-3 py-1.5 font-medium md:table-cell">Voucher</th>
                  </tr>
                </thead>
                <tbody>
                  {recentClosed.map((s) => {
                    const diff = s.differencePaisa ?? 0;
                    return (
                      <tr key={s.id} className="border-t last:border-b-0">
                        <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs">{s.sessionNo}</td>
                        <td className="whitespace-nowrap px-3 py-1.5 text-xs">
                          {formatBsReadable(s.bsDate)}
                          <span className="block text-[11px] text-muted-foreground">
                            {formatAdReadable(s.adDate)}
                          </span>
                        </td>
                        <td className="px-3 py-1.5 text-xs">
                          {s.closedBy?.name ?? "—"}
                          {s.closedAt && (
                            <span className="block text-[11px] text-muted-foreground">
                              {nepalTime(s.closedAt)}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono text-xs">
                          {formatNPR(s.openingFloatPaisa)}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono text-xs">
                          {formatNPR(s.expectedCashPaisa ?? 0)}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono text-xs">
                          {formatNPR(s.actualCashPaisa ?? 0)}
                        </td>
                        <td
                          className={
                            diff === 0
                              ? "px-3 py-1.5 text-right font-mono text-xs text-muted-foreground"
                              : diff > 0
                                ? "px-3 py-1.5 text-right font-mono text-xs font-semibold text-success"
                                : "px-3 py-1.5 text-right font-mono text-xs font-semibold text-destructive"
                          }
                        >
                          {diff === 0 ? "—" : diff > 0 ? formatNPR(diff) : `(${formatNPR(-diff)})`}
                        </td>
                        <td className="hidden px-3 py-1.5 font-mono text-xs md:table-cell">
                          {s.closeVoucher?.voucherNo ?? "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {openSession && action === "movement" && (
        <QuickActionDialog
          title="Cash in / cash out"
          description="Mid-day cash drop to bank or petty cash expense against this till."
          closeHref="/till"
        >
          <MovementForm sessionId={openSession.id} accounts={accounts} />
        </QuickActionDialog>
      )}
      {openSession && action === "close" && (
        <QuickActionDialog
          title="Close till & reconcile"
          description="Count the drawer, record over/short, hand over the counted cash to a chosen account, and lock the day. An automatic backup is saved when the till closes."
          closeHref="/till"
        >
          <CloseTillForm
            sessionId={openSession.id}
            expectedPaisa={expected}
            accounts={accounts}
            defaultAccountId={defaultAccountId}
          />
        </QuickActionDialog>
      )}
      {!openSession && action === "open" && (
        <QuickActionDialog
          title="Open till"
          description="Enter the opening cash float to start the day. POS billing stays locked until a till is open."
          closeHref="/till"
        >
          <OpenTillForm accounts={accounts} defaultAccountId={defaultAccountId} />
        </QuickActionDialog>
      )}
    </div>
  );
}
