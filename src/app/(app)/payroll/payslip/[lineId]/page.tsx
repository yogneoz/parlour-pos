import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatDualDate } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { payrollLineStatement } from "@/lib/payroll-service";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PrintButton } from "@/components/reports/print-button";

export const metadata: Metadata = { title: "Payslip" };

export default async function PayslipPage({ params }: { params: Promise<{ lineId: string }> }) {
  await requirePermission("payroll.runs");
  const { lineId } = await params;
  const [data, company] = await Promise.all([
    prisma.$transaction((tx) => payrollLineStatement(tx, lineId)),
    prisma.companyProfile.findUnique({ where: { id: 1 } }),
  ]);
  if (!data) notFound();
  const { line, payablePaisa, commissionPaisa } = data;
  const run = line.payrollRun;
  const cols = "grid grid-cols-[1fr_auto] gap-x-6 gap-y-1";

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Button asChild variant="outline" size="sm">
          <Link href={`/payroll/${run.id}`}>
            <ArrowLeft className="h-4 w-4" /> Back to payroll run
          </Link>
        </Button>
        <PrintButton />
      </div>

      <div className="rounded-xl border bg-white p-8 text-sm text-slate-900 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
          <div>
            <h1 className="text-xl font-bold">{company?.name ?? "Parlour POS"}</h1>
            <p className="text-xs text-slate-600">{company?.address ?? ""}</p>
            {company?.phone && <p className="text-xs text-slate-600">Phone: {company.phone}</p>}
          </div>
          <div className="text-right">
            <p className="text-lg font-bold uppercase tracking-wide">Salary Payslip</p>
            <p className="font-mono text-xs">{run.payrollNo}</p>
            <p className="text-xs">{run.periodLabel}</p>
            {run.voucher.status === "REVERSED" && <Badge variant="warning">Reversed</Badge>}
          </div>
        </div>

        <div className={`${cols} mt-4 text-xs`}>
          <span className="font-semibold">Staff</span>
          <span>
            {line.staffName} {line.staffCode ? `(${line.staffCode})` : ""}
          </span>
          <span className="font-semibold">Phone</span>
          <span>{line.staff.phone || "—"}</span>
          <span className="font-semibold">Posting date</span>
          <span>{formatDualDate(run.adDate)}</span>
          <span className="font-semibold">Pay period</span>
          <span>{run.periodLabel}</span>
        </div>

        <div className="mt-6 overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-y bg-slate-50 text-left text-xs uppercase tracking-wide">
              <th className="px-2 py-1.5 font-semibold">Earnings</th>
              <th className="px-2 py-1.5 text-right font-semibold">Amount</th>
              <th className="px-2 py-1.5 font-semibold">Deductions</th>
              <th className="px-2 py-1.5 text-right font-semibold">Amount</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b">
              <td className="px-2 py-1.5">Basic salary</td>
              <td className="px-2 py-1.5 text-right font-mono">{formatNPR(line.basicSalaryPaisa)}</td>
              <td className="px-2 py-1.5">Advance recovery</td>
              <td className="px-2 py-1.5 text-right font-mono">{formatNPR(line.advanceRecoveryPaisa)}</td>
            </tr>
            <tr className="border-b">
              <td className="px-2 py-1.5">Allowance / bonus</td>
              <td className="px-2 py-1.5 text-right font-mono">{formatNPR(line.allowancePaisa)}</td>
              <td className="px-2 py-1.5">TDS withheld</td>
              <td className="px-2 py-1.5 text-right font-mono">{formatNPR(line.tdsPaisa)}</td>
            </tr>
            <tr className="border-b font-semibold">
              <td className="px-2 py-1.5">
                Gross salary {formatNPR(line.basicSalaryPaisa + line.allowancePaisa)}
              </td>
              <td className="px-2 py-1.5" />
              <td className="px-2 py-1.5">Total deductions {formatNPR(line.advanceRecoveryPaisa + line.tdsPaisa)}</td>
              <td className="px-2 py-1.5" />
            </tr>
          </tbody>
        </table>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-md bg-slate-100 px-3 py-2">
          <span className="font-semibold">Net salary payable</span>
          <span className="font-mono text-base font-bold">{formatNPR(line.netSalaryPaisa)}</span>
        </div>

        <div className="mt-4 grid gap-2 text-xs text-slate-600">
          <p>
            Commission payable balance at posting:{" "}
            <span className="font-mono">{formatNPR(line.commissionBalancePaisa)}</span>. Commission
            is paid from Staff Payments and is not part of this salary voucher.
          </p>
          <p>
            Current unpaid salary: <span className="font-mono">{formatNPR(Math.max(payablePaisa, 0))}</span>
            {" · "}Current unpaid commission:{" "}
            <span className="font-mono">{formatNPR(Math.max(commissionPaisa, 0))}</span>
          </p>
          {run.note && <p>Note: {run.note}</p>}
          <p className="text-[11px]">
            Voucher {run.voucher.voucherNo}. Posted via payroll. This payslip is a record of the
            monthly accrual.
          </p>
        </div>

        <div className="mt-10 grid grid-cols-2 gap-8 text-xs">
          <div className="border-t pt-1">Staff signature</div>
          <div className="border-t pt-1">Authorised signature</div>
        </div>
      </div>
    </div>
  );
}
