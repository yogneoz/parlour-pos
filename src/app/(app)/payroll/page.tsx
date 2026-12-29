import type { Metadata } from "next";
import Link from "next/link";
import { HandCoins, Plus, UserRound, Wallet } from "lucide-react";
import { requireAdmin } from "@/lib/auth/current-user";
import { CODES } from "@/lib/coa";
import { prisma } from "@/lib/db";
import { formatBsReadable } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "Payroll" };

export default async function PayrollPage() {
  await requireAdmin();
  const [runs, balanceLines] = await Promise.all([
    prisma.payrollRun.findMany({
      orderBy: [{ adDate: "desc" }, { createdAt: "desc" }],
      take: 60,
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
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">Payroll</h1>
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
              No payroll runs yet. Add salary-basis staff, then create a payroll run.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Payroll no.</th>
                    <th className="px-4 py-2 font-medium">Period</th>
                    <th className="px-4 py-2 font-medium">Posted</th>
                    <th className="px-4 py-2 text-right font-medium">Staff</th>
                    <th className="px-4 py-2 text-right font-medium">Gross salary</th>
                    <th className="px-4 py-2 text-right font-medium">Advance</th>
                    <th className="px-4 py-2 text-right font-medium">Net payable</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((r) => (
                    <tr key={r.id} className="border-t last:border-b-0">
                      <td className="px-4 py-2 font-mono text-xs">{r.payrollNo}</td>
                      <td className="px-4 py-2 text-sm font-medium">{r.periodLabel}</td>
                      <td className="px-4 py-2 text-xs">
                        <span className="block">{formatBsReadable(r.bsDate)}</span>
                        <span className="text-muted-foreground">{r.createdBy.name}</span>
                      </td>
                      <td className="px-4 py-2 text-right text-xs">{r._count.lines}</td>
                      <td className="px-4 py-2 text-right font-mono text-xs">
                        {formatNPR(r.basicTotalPaisa + r.allowanceTotalPaisa)}
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-xs">
                        {formatNPR(r.advanceRecoveryTotalPaisa)}
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-xs font-semibold">
                        {formatNPR(r.netTotalPaisa)}
                      </td>
                      <td className="px-4 py-2">
                        <Badge variant={r.voucher.status === "REVERSED" ? "warning" : "success"}>
                          {r.voucher.status === "REVERSED" ? "Reversed" : "Posted"}
                        </Badge>
                      </td>
                      <td className="px-4 py-2 text-right">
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
