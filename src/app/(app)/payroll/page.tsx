import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { HandCoins, Plus, UserRound, Wallet } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { CODES } from "@/lib/coa";
import { prisma } from "@/lib/db";
import { formatBsReadable } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { RegisterFilterCard } from "@/components/register-filter-card";
import {
  REGISTER_SEARCH_MAX,
  filterOption,
  filterText,
  registerDateRange,
  type FilterParam,
} from "@/lib/register-filters";
import { parseRegisterDateFilter } from "@/lib/register-date-server";

export const metadata: Metadata = { title: "Payroll" };

const RUN_STATUSES = ["POSTED", "REVERSED"] as const;
const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "POSTED", label: "Posted" },
  { value: "REVERSED", label: "Reversed" },
];

export default async function PayrollPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: FilterParam;
    status?: FilterParam;
    fromBs?: FilterParam;
    toBs?: FilterParam;
    bsMonth?: FilterParam;
    bsQuarter?: FilterParam;
    dateAll?: FilterParam;
  }>;
}) {
  await requirePermission("payroll.runs");
  const params = await searchParams;
  const q = filterText(params.q);
  const status = filterOption(params.status, RUN_STATUSES);
  const dateFilter = await parseRegisterDateFilter(params, { defaultRange: "fytd" });
  const runWhere: Prisma.PayrollRunWhereInput = {};
  if (q) {
    runWhere.OR = [{ payrollNo: { contains: q } }, { periodLabel: { contains: q } }];
  }
  if (status) runWhere.voucher = { status };
  const adRange = registerDateRange(dateFilter);
  if (adRange) runWhere.adDate = adRange;
  const activeFilterCount = [q, status].filter(Boolean).length + dateFilter.activeCount;

  const [runs, balanceLines] = await Promise.all([
    prisma.payrollRun.findMany({
      where: runWhere,
      orderBy: [{ adDate: "desc" }, { createdAt: "desc" }],
      include: {
        voucher: { select: { status: true } },
        createdBy: { select: { name: true } },
        _count: { select: { lines: true } },
      },
    }),
    prisma.voucherLine.findMany({
      where: {
        partyType: "STAFF",
        account: { code: { in: [CODES.SALARY_PAYABLE, CODES.COMMISSION_PAYABLE, CODES.STAFF_ADVANCES] } },
      },
      select: { debitPaisa: true, creditPaisa: true, account: { select: { code: true } } },
    }),
  ]);

  let salaryPayable = 0;
  let commissionPayable = 0;
  let advancesOutstanding = 0;
  for (const l of balanceLines) {
    if (l.account.code === CODES.SALARY_PAYABLE) salaryPayable += l.creditPaisa - l.debitPaisa;
    else if (l.account.code === CODES.COMMISSION_PAYABLE) commissionPayable += l.creditPaisa - l.debitPaisa;
    else if (l.account.code === CODES.STAFF_ADVANCES) advancesOutstanding += l.debitPaisa - l.creditPaisa;
  }

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Payroll</h1>
          <p className="text-sm text-muted-foreground">
            Monthly salary runs for salary-basis staff. Commission is accrued at sale and paid
            with Staff Payments.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/payroll/payments">
              <HandCoins className="h-4 w-4" /> Staff payments
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/payroll/advances">
              <Wallet className="h-4 w-4" /> Staff advances
            </Link>
          </Button>
          <Button asChild size="sm">
            <Link href="/payroll/new">
              <Plus className="h-4 w-4" /> New payroll run
            </Link>
          </Button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Salary payable</CardDescription>
            <CardTitle className="font-mono text-xl">{formatNPR(Math.max(salaryPayable, 0))}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">Account 2160 unpaid salary</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Commission payable</CardDescription>
            <CardTitle className="font-mono text-xl">{formatNPR(Math.max(commissionPayable, 0))}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">Account 2150 tracked per staff</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Staff advances outstanding</CardDescription>
            <CardTitle className="font-mono text-xl">{formatNPR(Math.max(advancesOutstanding, 0))}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">Account 1300 to recover</CardContent>
        </Card>
      </div>

      <RegisterFilterCard
        action="/payroll"
        dateFilter={dateFilter}
        activeFilterCount={activeFilterCount}
        resultCount={runs.length}
        resultLabel="payroll runs"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: q,
            placeholder: "Payroll no. or period",
            maxLength: REGISTER_SEARCH_MAX,
          },
          {
            kind: "select",
            name: "status",
            label: "Status",
            value: status,
            options: STATUS_OPTIONS,
          },
        ]}
      />

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Payroll runs</CardTitle>
            <Badge variant="secondary">{runs.length}</Badge>
          </div>
          <CardDescription>
            Each run posts once. Corrections use Voucher Reversal, then post a new run for that month.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {runs.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
              <UserRound className="h-8 w-8 text-muted-foreground/50" />
              {activeFilterCount > 0 ? (
                <>
                  No payroll runs match these filters.{" "}
                  <Link href="/payroll" className="font-medium text-primary hover:underline">
                    Clear filters
                  </Link>
                </>
              ) : dateFilter.isDefault ? (
                "No payroll runs in the current fiscal year. Change the BS date range, month or quarter."
              ) : (
                "No payroll runs yet. Add salary-basis staff, then create a payroll run."
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Payroll no.</th>
                    <th className="px-3 py-1.5 font-medium">Period</th>
                    <th className="px-3 py-1.5 font-medium">Posted</th>
                    <th className="px-3 py-1.5 text-right font-medium">Staff</th>
                    <th className="px-3 py-1.5 text-right font-medium">Gross salary</th>
                    <th className="px-3 py-1.5 text-right font-medium">Advance</th>
                    <th className="px-3 py-1.5 text-right font-medium">Net payable</th>
                    <th className="px-3 py-1.5 font-medium">Status</th>
                    <th className="px-3 py-1.5 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((r) => (
                    <tr key={r.id} className="border-t last:border-b-0">
                      <td className="px-3 py-1.5 font-mono text-xs">{r.payrollNo}</td>
                      <td className="px-3 py-1.5 text-sm font-medium">{r.periodLabel}</td>
                      <td className="px-3 py-1.5 text-xs">
                        <span className="block">{formatBsReadable(r.bsDate)}</span>
                        <span className="text-muted-foreground">{r.createdBy.name}</span>
                      </td>
                      <td className="px-3 py-1.5 text-right text-xs">{r._count.lines}</td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">
                        {formatNPR(r.basicTotalPaisa + r.allowanceTotalPaisa)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">
                        {formatNPR(r.advanceRecoveryTotalPaisa)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs font-semibold">
                        {formatNPR(r.netTotalPaisa)}
                      </td>
                      <td className="px-3 py-1.5">
                        <Badge variant={r.voucher.status === "REVERSED" ? "warning" : "success"}>
                          {r.voucher.status === "REVERSED" ? "Reversed" : "Posted"}
                        </Badge>
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <Button asChild variant="outline" size="sm">
                          <Link href={`/payroll/${r.id}`}>View</Link>
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
