import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CheckCircle2, FileText } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatDualDate } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "Payroll run" };

export default async function PayrollRunPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  await requirePermission("payroll.runs");
  const { id } = await params;
  const { saved } = await searchParams;
  const run = await prisma.payrollRun.findUnique({
    where: { id },
    include: {
      voucher: { select: { id: true, voucherNo: true, status: true } },
      createdBy: { select: { name: true } },
      lines: { orderBy: { staffName: "asc" } },
    },
  });
  if (!run) notFound();
  const reversed = run.voucher.status === "REVERSED";

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight">Payroll {run.payrollNo}</h1>
            <Badge variant={reversed ? "warning" : "success"}>{reversed ? "Reversed" : "Posted"}</Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            {run.periodLabel} · posted {formatDualDate(run.adDate)} by {run.createdBy.name}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/payroll">
              <ArrowLeft className="h-4 w-4" /> Payroll runs
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href={`/reversals/${run.voucher.id}`}>
              <FileText className="h-4 w-4" /> Voucher {run.voucher.voucherNo}
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/payroll/payments">Staff payments</Link>
          </Button>
        </div>
      </div>

      {saved === "1" && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" /> Payroll posted. Salary is now payable to staff.
        </div>
      )}
      {reversed && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          This payroll voucher was reversed. Post a new payroll run for {run.periodLabel} if needed.
        </div>
      )}
      {run.note && <p className="text-sm text-muted-foreground">Note: {run.note}</p>}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Basic salary</CardDescription>
            <CardTitle className="font-mono text-lg">{formatNPR(run.basicTotalPaisa)}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Allowance / bonus</CardDescription>
            <CardTitle className="font-mono text-lg">{formatNPR(run.allowanceTotalPaisa)}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Advance recovered</CardDescription>
            <CardTitle className="font-mono text-lg">{formatNPR(run.advanceRecoveryTotalPaisa)}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>TDS withheld</CardDescription>
            <CardTitle className="font-mono text-lg">{formatNPR(run.tdsTotalPaisa)}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Net salary payable</CardDescription>
            <CardTitle className="font-mono text-lg">{formatNPR(run.netTotalPaisa)}</CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Salary lines</CardTitle>
          <CardDescription>
            Commission balance at posting is shown for reference. Commission is paid from Staff
            Payments and does not add salary expense again.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="px-3 py-1.5 font-medium">Staff</th>
                  <th className="px-3 py-1.5 text-right font-medium">Basic</th>
                  <th className="px-3 py-1.5 text-right font-medium">Allowance</th>
                  <th className="px-3 py-1.5 text-right font-medium">Advance recovery</th>
                  <th className="px-3 py-1.5 text-right font-medium">TDS</th>
                  <th className="px-3 py-1.5 text-right font-medium">Net salary</th>
                  <th className="px-3 py-1.5 text-right font-medium">Commission due</th>
                  <th className="px-3 py-1.5 text-right font-medium">Payslip</th>
                </tr>
              </thead>
              <tbody>
                {run.lines.map((l) => (
                  <tr key={l.id} className="border-t last:border-b-0">
                    <td className="px-3 py-1.5">
                      <p className="font-medium">{l.staffName}</p>
                      <p className="font-mono text-xs text-muted-foreground">{l.staffCode || "—"}</p>
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono text-xs">{formatNPR(l.basicSalaryPaisa)}</td>
                    <td className="px-3 py-1.5 text-right font-mono text-xs">{formatNPR(l.allowancePaisa)}</td>
                    <td className="px-3 py-1.5 text-right font-mono text-xs">{formatNPR(l.advanceRecoveryPaisa)}</td>
                    <td className="px-3 py-1.5 text-right font-mono text-xs">{formatNPR(l.tdsPaisa)}</td>
                    <td className="px-3 py-1.5 text-right font-mono text-xs font-semibold">
                      {formatNPR(l.netSalaryPaisa)}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono text-xs text-muted-foreground">
                      {formatNPR(l.commissionBalancePaisa)}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      <Button asChild variant="outline" size="sm">
                        <Link href={`/payroll/payslip/${l.id}`}>View payslip</Link>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        Pay period: {formatDualDate(run.periodStartAd)} to {formatDualDate(run.periodEndAd)}
      </p>
    </div>
  );
}
