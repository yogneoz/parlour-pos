import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, ScrollText, Wallet } from "lucide-react";
import { requireAdmin } from "@/lib/auth/current-user";
import {
  staffAdvanceBalancePaisa,
  staffCommissionPayablePaisa,
  staffSalaryPayablePaisa,
} from "@/lib/accounting/control-accounts";
import { prisma } from "@/lib/db";
import { formatBsReadable } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { STAFF_PAY_TYPE_LABELS, type StaffPayType } from "@/lib/staff-service";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { pageOffset, parsePage } from "@/lib/pagination";
import { StaffPaymentForm } from "./staff-payment-form";

export const metadata: Metadata = { title: "Staff Payments" };

function payLabel(payType: string): string {
  return STAFF_PAY_TYPE_LABELS[payType as StaffPayType] ?? payType;
}

export default async function StaffPaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ paid?: string; page?: string }>;
}) {
  await requireAdmin();
  const { paid, page: pageParam } = await searchParams;
  const page = parsePage(pageParam);
  const PAGE_SIZE = 20;

  const [staffRows, banks, payments, totalPayments] = await Promise.all([
    prisma.staff.findMany({ orderBy: [{ active: "desc" }, { name: "asc" }] }),
    prisma.bankAccount.findMany({
      where: { active: true, account: { active: true } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.staffPayment.findMany({
      orderBy: { createdAt: "desc" },
      skip: pageOffset(page, PAGE_SIZE),
      take: PAGE_SIZE,
      include: {
        staff: { select: { name: true } },
        bankAccount: { select: { name: true } },
        voucher: { select: { status: true } },
      },
    }),
    prisma.staffPayment.count(),
  ]);

  const balances = await prisma.$transaction(async (tx) => {
    const out = [];
    for (const s of staffRows) {
      out.push({
        id: s.id,
        name: s.name,
        staffCode: s.staffCode ?? "",
        payType: s.payType,
        active: s.active,
        salaryPaisa: Math.max(0, await staffSalaryPayablePaisa(tx, s.id)),
        commissionPaisa: Math.max(0, await staffCommissionPayablePaisa(tx, s.id)),
        advancePaisa: Math.max(0, await staffAdvanceBalancePaisa(tx, s.id)),
      });
    }
    return out;
  });

  const payable = balances.filter((b) => b.salaryPaisa > 0 || b.commissionPaisa > 0);
  const tableRows = balances.filter(
    (b) => b.salaryPaisa > 0 || b.commissionPaisa > 0 || b.advancePaisa > 0 || b.payType !== "COMMISSION",
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">Staff Payments</h1>
          <p className="text-sm text-muted-foreground">
            Pay salary and commission payable by cash or bank. Balances are tracked per staff.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/payroll">Payroll runs</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/payroll/advances">Staff advances</Link>
          </Button>
        </div>
      </div>

      {paid && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" /> Payment {paid} posted. Staff payable is updated.
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">Staff balances</CardTitle>
              <Badge variant="secondary">{tableRows.length}</Badge>
            </div>
            <CardDescription>
              Salary payable (2160), commission payable (2150) and advances (1300) from voucher lines.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {tableRows.length === 0 ? (
              <div className="px-6 py-10 text-center text-sm text-muted-foreground">
                No staff balances yet. Post a sale with staff commission or a payroll run.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="px-4 py-2 font-medium">Staff</th>
                      <th className="px-4 py-2 font-medium">Pay basis</th>
                      <th className="px-4 py-2 text-right font-medium">Salary due</th>
                      <th className="px-4 py-2 text-right font-medium">Commission due</th>
                      <th className="px-4 py-2 text-right font-medium">Advance</th>
                      <th className="px-4 py-2 text-right font-medium">Statement</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tableRows.map((b) => (
                      <tr key={b.id} className="border-t last:border-b-0">
                        <td className="px-4 py-2">
                          <p className="font-medium">{b.name}</p>
                          <p className="font-mono text-xs text-muted-foreground">{b.staffCode || "—"}</p>
                        </td>
                        <td className="px-4 py-2 text-xs">
                          {payLabel(b.payType)}
                          {!b.active && <span className="block text-muted-foreground">Inactive</span>}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-xs font-semibold">
                          {formatNPR(b.salaryPaisa)}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-xs font-semibold">
                          {formatNPR(b.commissionPaisa)}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-xs">{formatNPR(b.advancePaisa)}</td>
                        <td className="px-4 py-2 text-right">
                          <Button asChild variant="outline" size="sm">
                            <Link href={`/payroll/staff/${b.id}`}>
                              <ScrollText className="h-3.5 w-3.5" /> Statement
                            </Link>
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

        <Card id="pay" className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Wallet className="h-4 w-4" /> Pay staff
            </CardTitle>
            <CardDescription>Full or partial payment of salary and commission.</CardDescription>
          </CardHeader>
          <CardContent>
            {payable.length === 0 ? (
              <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                No unpaid salary or commission right now.
              </p>
            ) : (
              <StaffPaymentForm
                staff={payable.map((p) => ({
                  id: p.id,
                  name: p.name,
                  salaryPaisa: p.salaryPaisa,
                  commissionPaisa: p.commissionPaisa,
                }))}
                banks={banks}
              />
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Recent staff payments</CardTitle>
            <Badge variant="secondary">{totalPayments}</Badge>
          </div>
          <CardDescription>Newest first. Reversed vouchers stay listed.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {payments.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-muted-foreground">No staff payments yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Payment no.</th>
                    <th className="px-4 py-2 font-medium">Date (BS)</th>
                    <th className="px-4 py-2 font-medium">Staff</th>
                    <th className="px-4 py-2 text-right font-medium">Salary</th>
                    <th className="px-4 py-2 text-right font-medium">Commission</th>
                    <th className="px-4 py-2 text-right font-medium">Total</th>
                    <th className="px-4 py-2 font-medium">Paid by</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.map((p) => (
                    <tr key={p.id} className="border-t last:border-b-0">
                      <td className="px-4 py-2 font-mono text-xs">{p.paymentNo}</td>
                      <td className="px-4 py-2 text-xs">{formatBsReadable(p.bsDate)}</td>
                      <td className="px-4 py-2 text-sm font-medium">{p.staff.name}</td>
                      <td className="px-4 py-2 text-right font-mono text-xs">{formatNPR(p.salaryPaisa)}</td>
                      <td className="px-4 py-2 text-right font-mono text-xs">{formatNPR(p.commissionPaisa)}</td>
                      <td className="px-4 py-2 text-right font-mono text-xs font-semibold">{formatNPR(p.amountPaisa)}</td>
                      <td className="px-4 py-2 text-xs">
                        {p.mode === "BANK" ? p.bankAccount?.name ?? "Bank" : "Cash"}
                      </td>
                      <td className="px-4 py-2">
                        <Badge variant={p.voucher.status === "REVERSED" ? "warning" : "success"}>
                          {p.voucher.status === "REVERSED" ? "Reversed" : "Posted"}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            page={page}
            totalItems={totalPayments}
            pageSize={PAGE_SIZE}
            basePath="/payroll/payments"
            itemLabel="payments"
          />
        </CardContent>
      </Card>
    </div>
  );
}
