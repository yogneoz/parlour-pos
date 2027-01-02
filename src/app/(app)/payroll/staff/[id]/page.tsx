import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import {
  staffAdvanceBalancePaisa,
  staffCommissionPayablePaisa,
  staffSalaryPayablePaisa,
} from "@/lib/accounting/control-accounts";
import { CODES } from "@/lib/coa";
import { prisma } from "@/lib/db";
import { formatBsReadable } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { STAFF_PAY_TYPE_LABELS, type StaffPayType } from "@/lib/staff-service";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "Staff Statement" };

export default async function StaffStatementPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("payroll.runs");
  const { id } = await params;
  const staff = await prisma.staff.findUnique({ where: { id } });
  if (!staff) notFound();

  const [lines, balances] = await Promise.all([
    prisma.voucherLine.findMany({
      where: {
        partyType: "STAFF",
        partyId: staff.id,
        account: { code: { in: [CODES.SALARY_PAYABLE, CODES.COMMISSION_PAYABLE, CODES.STAFF_ADVANCES] } },
      },
      include: {
        voucher: {
          select: { id: true, voucherNo: true, type: true, bsDate: true, status: true, narration: true },
        },
        account: { select: { code: true, name: true } },
      },
    }),
    prisma.$transaction(async (tx) => ({
      salary: Math.max(0, await staffSalaryPayablePaisa(tx, staff.id)),
      commission: Math.max(0, await staffCommissionPayablePaisa(tx, staff.id)),
      advance: Math.max(0, await staffAdvanceBalancePaisa(tx, staff.id)),
    })),
  ]);

  lines.sort((a, b) => {
    const diff = a.voucher.bsDate.localeCompare(b.voucher.bsDate);
    if (diff !== 0) return diff;
    return a.createdAt.getTime() - b.createdAt.getTime();
  });

  const payLabel = STAFF_PAY_TYPE_LABELS[staff.payType as StaffPayType] ?? staff.payType;

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Staff Statement — {staff.name}</h1>
          <p className="text-sm text-muted-foreground">
            {staff.staffCode ?? "—"} · {payLabel} · commission {(staff.commissionRateBp / 100).toFixed(2)}%
            {staff.payType !== "COMMISSION" ? ` · salary ${formatNPR(staff.monthlySalaryPaisa)}` : ""}
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/payroll/payments">
            <ArrowLeft className="h-4 w-4" /> Staff payments
          </Link>
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Salary payable</CardDescription>
            <CardTitle className="font-mono text-xl">{formatNPR(balances.salary)}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">Account 2160</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Commission payable</CardDescription>
            <CardTitle className="font-mono text-xl">{formatNPR(balances.commission)}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">Account 2150</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Advance balance</CardDescription>
            <CardTitle className="font-mono text-xl">{formatNPR(balances.advance)}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">Account 1300 to recover</CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Salary, commission and advance entries</CardTitle>
            <Badge variant="secondary">{lines.length}</Badge>
          </div>
          <CardDescription>
            Voucher lines tagged to this staff member on accounts 2160, 2150 and 1300. Reversed
            vouchers and their reversals both appear and net to zero.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {lines.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-muted-foreground">
              No salary, commission or advance entries yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Date (BS)</th>
                    <th className="px-3 py-1.5 font-medium">Voucher</th>
                    <th className="px-3 py-1.5 font-medium">Account</th>
                    <th className="px-3 py-1.5 font-medium">Description</th>
                    <th className="px-3 py-1.5 text-right font-medium">Debit</th>
                    <th className="px-3 py-1.5 text-right font-medium">Credit</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.id} className="border-t last:border-b-0">
                      <td className="px-3 py-1.5 text-xs">{formatBsReadable(l.voucher.bsDate)}</td>
                      <td className="px-3 py-1.5 text-xs">
                        <Link href={`/reversals/${l.voucher.id}`} className="font-mono underline-offset-2 hover:underline">
                          {l.voucher.voucherNo}
                        </Link>
                        {l.voucher.status === "REVERSED" && (
                          <span className="ml-1 text-[11px] text-muted-foreground">(reversed)</span>
                        )}
                        {l.voucher.type === "REVERSAL" && (
                          <span className="ml-1 text-[11px] text-muted-foreground">(reversal)</span>
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-xs">
                        <span className="font-mono">{l.account.code}</span> {l.account.name}
                      </td>
                      <td className="px-3 py-1.5 text-xs text-muted-foreground">
                        {l.narration || l.voucher.narration || "—"}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">
                        {l.debitPaisa > 0 ? formatNPR(l.debitPaisa) : "—"}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">
                        {l.creditPaisa > 0 ? formatNPR(l.creditPaisa) : "—"}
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
