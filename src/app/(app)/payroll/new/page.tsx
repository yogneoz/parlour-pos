import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, UserRound } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import {
  staffAdvanceBalancePaisa,
  staffCommissionPayablePaisa,
} from "@/lib/accounting/control-accounts";
import { prisma } from "@/lib/db";
import { BS_MONTHS, formatAdDate, formatBsReadable, nepalToday } from "@/lib/dates";
import { paisaToInput } from "@/lib/money";
import { bsMonthKey, bsMonthRange, salaryForPeriodPaisa } from "@/lib/payroll-service";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { PayrollRunForm, type PayrollStaffRow } from "../payroll-run-form";

export const metadata: Metadata = { title: "New payroll run" };

export default async function NewPayrollPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; month?: string }>;
}) {
  await requirePermission("payroll.runs");
  const params = await searchParams;
  const current = bsMonthKey(nepalToday());
  const requestedYear = Number(params.year);
  const requestedMonth = Number(params.month);
  const year = Number.isInteger(requestedYear) && requestedYear >= 2000 && requestedYear <= 2100 ? requestedYear : current.year;
  const month = Number.isInteger(requestedMonth) && requestedMonth >= 1 && requestedMonth <= 12 ? requestedMonth : current.month;
  const period = bsMonthRange(year, month);

  const rows: PayrollStaffRow[] = await prisma.$transaction(async (tx) => {
    const staff = await tx.staff.findMany({
      where: { active: true, payType: { not: "COMMISSION" } },
      orderBy: { name: "asc" },
    });
    const out: PayrollStaffRow[] = [];
    for (const s of staff) {
      const salary = await salaryForPeriodPaisa(tx, s, period.endAd);
      const advance = Math.max(0, await staffAdvanceBalancePaisa(tx, s.id));
      const commission = Math.max(0, await staffCommissionPayablePaisa(tx, s.id));
      out.push({
        id: s.id,
        name: s.name,
        staffCode: s.staffCode ?? "",
        defaultBasic: salary > 0 ? paisaToInput(salary) : "",
        advanceBalancePaisa: advance,
        commissionBalancePaisa: commission,
      });
    }
    return out;
  });

  const years = [current.year - 1, current.year, current.year + 1];

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">New payroll run</h1>
          <p className="text-sm text-muted-foreground">
            {period.periodLabel} · {formatBsReadable(period.startBs)} to {formatBsReadable(period.endBs)}
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/payroll">
            <ArrowLeft className="h-4 w-4" /> Payroll runs
          </Link>
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Payroll month</CardTitle>
          <CardDescription>
            Staff salary uses the latest salary effective on or before the month end. Change the
            month and load staff to prepare another period.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form method="get" action="/payroll/new" className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              BS year
              <Select name="year" defaultValue={String(year)} className="w-32">
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </Select>
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              BS month
              <Select name="month" defaultValue={String(month)} className="w-44">
                {BS_MONTHS.map((name, i) => (
                  <option key={name} value={i + 1}>
                    {i + 1} {name}
                  </option>
                ))}
              </Select>
            </label>
            <Button type="submit" variant="outline">
              Load staff
            </Button>
            <Badge variant="secondary" className="ml-auto">
              {rows.length} salary staff
            </Badge>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Salary lines — {period.periodLabel}</CardTitle>
          <CardDescription>
            Basic salary fills from salary history. Enter allowance, advance recovery and TDS if
            needed. Set a line to zero to skip it.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed px-6 py-10 text-center text-sm text-muted-foreground">
              <UserRound className="h-8 w-8 text-muted-foreground/50" />
              <p>
                No active salary-basis staff. Add pay basis or monthly salary in Staff &amp; Pay
                first.
              </p>
              <Button asChild variant="outline" size="sm">
                <Link href="/masters/staff">Open Staff &amp; Pay</Link>
              </Button>
            </div>
          ) : (
            <PayrollRunForm
              year={year}
              month={month}
              periodLabel={period.periodLabel}
              adDateDefault={formatAdDate(nepalToday())}
              rows={rows}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
