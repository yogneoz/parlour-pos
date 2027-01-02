import type { Metadata } from "next";
import Link from "next/link";
import { CalendarClock, CheckCircle2, LockKeyhole, LockOpen } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { adToBs, formatBsReadable, formatNepalDateTime, nepalToday } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { QuickActionDialog } from "@/components/ui/quick-action-dialog";
import { CloseYearForm } from "./close-year-form";

export const metadata: Metadata = { title: "Year-end Close" };

export default async function YearEndPage({
  searchParams,
}: {
  searchParams: Promise<{ closed?: string; action?: string; fy?: string }>;
}) {
  await requirePermission("admin.fiscal_years");
  const { closed, action, fy } = await searchParams;

  const today = nepalToday();
  const [closes, openRows] = await Promise.all([
    prisma.fiscalYearClose.findMany({
      orderBy: { fiscalYear: "desc" },
      include: {
        closedBy: { select: { name: true, username: true } },
        closingVoucher: { select: { voucherNo: true, totalPaisa: true } },
      },
    }),
    prisma.fiscalYear.findMany({
      where: { status: "OPEN", endAdDate: { lt: today } },
      orderBy: { startAdDate: "asc" },
    }),
  ]);
  const closedYears = new Set(closes.map((c) => c.fiscalYear));
  const openEnded = openRows.filter((row) => !closedYears.has(row.name)).reverse();
  const selectedRow =
    action === "close" && fy ? (openEnded.find((row) => row.name === fy) ?? null) : null;

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Year-end Close &amp; Lock</h1>
          <p className="max-w-3xl text-sm text-muted-foreground">
            Closing a fiscal year posts a Year-end Closing voucher (CLS) that moves every income,
            COGS and expense balance to Retained Earnings (3100). Closing runs the data integrity
            check and stops when any issue is found. A closed year rejects new vouchers, reversals
            and backdated entries so filed reports stay fixed.
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/settings">Back to settings</Link>
        </Button>
      </div>

      {closed && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> Fiscal year {closed} closed and locked.
        </div>
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <LockOpen className="h-4 w-4 text-primary" /> Ended open fiscal years
          </CardTitle>
          <CardDescription>
            Only fiscal years that have already ended are listed. The current year can be closed
            after it ends.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {openEnded.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No ended fiscal year is open. Create fiscal years in Settings → Fiscal years.
            </p>
          ) : (
            openEnded.map((row) => {
              const fy = row.name;
              return (
                <div
                  key={row.id}
                  className="flex flex-col justify-between gap-3 rounded-lg border bg-background/60 p-4 sm:flex-row sm:items-center"
                >
                  <div>
                    <p className="font-semibold">Fiscal year {fy}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatBsReadable(row.startBsDate)} BS to {formatBsReadable(row.endBsDate)} BS
                    </p>
                  </div>
                  <Button asChild variant="outline" size="sm">
                    <Link
                      href={`/settings/year-end?action=close&fy=${encodeURIComponent(fy)}`}
                      scroll={false}
                    >
                      <LockKeyhole className="h-4 w-4" /> Close {fy} (ends{" "}
                      {formatBsReadable(row.endBsDate)} BS)
                    </Link>
                  </Button>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <LockKeyhole className="h-4 w-4 text-primary" /> Closed fiscal years
            </CardTitle>
            <Badge variant="secondary">{closes.length}</Badge>
          </div>
          <CardDescription>
            Locked years are read-only. Closing vouchers cannot be reversed.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {closes.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
              <CalendarClock className="h-8 w-8 text-muted-foreground/50" />
              No fiscal year has been closed yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Fiscal year</th>
                    <th className="px-3 py-1.5 font-medium">Closed at</th>
                    <th className="px-3 py-1.5 font-medium">Closed by</th>
                    <th className="px-3 py-1.5 text-right font-medium">Income</th>
                    <th className="px-3 py-1.5 text-right font-medium">Expenses</th>
                    <th className="px-3 py-1.5 text-right font-medium">Net profit</th>
                    <th className="px-3 py-1.5 font-medium">Closing voucher</th>
                  </tr>
                </thead>
                <tbody>
                  {closes.map((c) => (
                    <tr key={c.id} className="border-t last:border-b-0">
                      <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs font-semibold">
                        <Badge variant="success" className="mr-2">
                          <LockKeyhole className="mr-1 h-3 w-3" /> Locked
                        </Badge>
                        {c.fiscalYear}
                        {c.fromBs && c.toBs ? (
                          <span className="block text-[11px] font-normal text-muted-foreground">
                            {formatBsReadable(c.fromBs)} to {formatBsReadable(c.toBs)} BS
                          </span>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-xs">
                        {formatNepalDateTime(c.closedAt)}
                        <span className="block text-[11px] text-muted-foreground">
                          {formatBsReadable(c.closedBsDate || adToBs(c.closedAt))} BS
                        </span>
                      </td>
                      <td className="px-3 py-1.5 text-xs">
                        {c.closedBy.name}
                        <span className="block text-[11px] text-muted-foreground">
                          @{c.closedBy.username}
                        </span>
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">
                        {formatNPR(c.totalIncomePaisa)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">
                        {formatNPR(c.totalExpensePaisa)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs font-semibold">
                        {formatNPR(c.netProfitPaisa)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs">
                        {c.closingVoucher?.voucherNo ?? "No balances to close"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="border-dashed">
        <CardContent className="p-4 text-xs leading-relaxed text-muted-foreground">
          <p className="text-sm font-medium text-foreground">What gets locked</p>
          <p className="mt-1">
            Posting any voucher dated inside a closed fiscal year fails, including sales, purchases,
            receipts, payments, journals, stock adjustments, returns and reversals. Reversal
            vouchers of closed-year entries and the closing voucher itself cannot be reversed. To
            correct a closed year, post a correcting entry in the current open year.
          </p>
        </CardContent>
      </Card>

      {selectedRow && (
        <QuickActionDialog
          title={`Close fiscal year ${selectedRow.name}`}
          description={`Close fiscal year ${selectedRow.name} (${formatBsReadable(selectedRow.startBsDate)} BS to ${formatBsReadable(selectedRow.endBsDate)} BS). Income, COGS and expense balances move to Retained Earnings. After closing, no new voucher, reversal or backdated entry can be posted in this year.`}
          closeHref="/settings/year-end"
        >
          <CloseYearForm
            fiscalYear={selectedRow.name}
            lastBsDate={formatBsReadable(selectedRow.endBsDate)}
          />
        </QuickActionDialog>
      )}
    </div>
  );
}
