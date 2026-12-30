import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { requireAdmin } from "@/lib/auth/current-user";
import { staffAdvanceBalancePaisa } from "@/lib/accounting/control-accounts";
import { prisma } from "@/lib/db";
import { formatBsReadable } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { pageOffset, parsePage } from "@/lib/pagination";
import { GiveAdvanceForm, RepayAdvanceForm } from "./advance-forms";

export const metadata: Metadata = { title: "Staff Advances" };

export default async function StaffAdvancesPage({
  searchParams,
}: {
  searchParams: Promise<{ given?: string; repaid?: string; apage?: string; rpage?: string }>;
}) {
  await requireAdmin();
  const { given, repaid, apage, rpage } = await searchParams;
  const advancePage = parsePage(apage);
  const repaymentPage = parsePage(rpage);
  const PAGE_SIZE = 20;
  const listSearch = { apage: apage || undefined, rpage: rpage || undefined };

  const [staffRows, banks, advances, totalAdvances, repayments, totalRepayments] = await Promise.all([
    prisma.staff.findMany({ orderBy: [{ active: "desc" }, { name: "asc" }] }),
    prisma.bankAccount.findMany({
      where: { active: true, account: { active: true } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.staffAdvance.findMany({
      orderBy: { createdAt: "desc" },
      skip: pageOffset(advancePage, PAGE_SIZE),
      take: PAGE_SIZE,
      include: {
        staff: { select: { name: true } },
        bankAccount: { select: { name: true } },
        voucher: { select: { status: true } },
      },
    }),
    prisma.staffAdvance.count(),
    prisma.staffAdvanceRepayment.findMany({
      orderBy: { createdAt: "desc" },
      skip: pageOffset(repaymentPage, PAGE_SIZE),
      take: PAGE_SIZE,
      include: {
        staff: { select: { name: true } },
        bankAccount: { select: { name: true } },
        voucher: { select: { status: true } },
      },
    }),
    prisma.staffAdvanceRepayment.count(),
  ]);

  const balances = await prisma.$transaction(async (tx) => {
    const out = [];
    for (const s of staffRows) {
      out.push({
        id: s.id,
        name: s.name,
        staffCode: s.staffCode ?? "",
        active: s.active,
        payType: s.payType,
        advancePaisa: Math.max(0, await staffAdvanceBalancePaisa(tx, s.id)),
      });
    }
    return out;
  });

  const activeStaff = balances.filter((b) => b.active);
  const withAdvance = balances.filter((b) => b.advancePaisa > 0);
  const totalAdvance = withAdvance.reduce((s, b) => s + b.advancePaisa, 0);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">Staff Advances</h1>
          <p className="text-sm text-muted-foreground">
            Advances paid to staff and recovered from payroll or cash repayment. Outstanding total:{" "}
            <span className="font-semibold text-foreground">{formatNPR(totalAdvance)}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/payroll">Payroll runs</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/payroll/payments">Staff payments</Link>
          </Button>
        </div>
      </div>

      {given && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" /> Advance {given} posted. Staff advance balance is updated.
        </div>
      )}
      {repaid && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" /> Repayment {repaid} posted. Advance balance is updated.
        </div>
      )}

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Outstanding advances</CardTitle>
            <Badge variant="secondary">{withAdvance.length}</Badge>
          </div>
          <CardDescription>Staff with an advance balance. Recover it from a payroll run or a repayment.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {withAdvance.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-muted-foreground">
              No outstanding advances. Give an advance from the form below.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Staff</th>
                    <th className="px-4 py-2 text-right font-medium">Advance balance</th>
                    <th className="px-4 py-2 text-right font-medium">Statement</th>
                  </tr>
                </thead>
                <tbody>
                  {withAdvance.map((b) => (
                    <tr key={b.id} className="border-t last:border-b-0">
                      <td className="px-4 py-2">
                        <p className="font-medium">{b.name}</p>
                        <p className="font-mono text-xs text-muted-foreground">{b.staffCode || "—"}</p>
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-xs font-semibold">
                        {formatNPR(b.advancePaisa)}
                      </td>
                      <td className="px-4 py-2 text-right">
                        <Button asChild variant="outline" size="sm">
                          <Link href={`/payroll/staff/${b.id}`}>Statement</Link>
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

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Give advance</CardTitle>
            <CardDescription>Dr 1300 Staff Advances / Cr Cash or Bank.</CardDescription>
          </CardHeader>
          <CardContent>
            {activeStaff.length === 0 ? (
              <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                No active staff. Add staff first.
              </p>
            ) : (
              <GiveAdvanceForm staff={activeStaff.map((s) => ({ id: s.id, name: s.name }))} banks={banks} />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Advance repayment</CardTitle>
            <CardDescription>Dr Cash or Bank / Cr 1300 Staff Advances.</CardDescription>
          </CardHeader>
          <CardContent>
            {withAdvance.length === 0 ? (
              <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                No advance balance to repay.
              </p>
            ) : (
              <RepayAdvanceForm
                staff={withAdvance.map((s) => ({ id: s.id, name: s.name, balancePaisa: s.advancePaisa }))}
                banks={banks}
              />
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">Recent advances</CardTitle>
              <Badge variant="secondary">{totalAdvances}</Badge>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {advances.length === 0 ? (
              <p className="px-6 py-6 text-center text-sm text-muted-foreground">No advances yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="px-4 py-2 font-medium">Voucher</th>
                      <th className="px-4 py-2 font-medium">Staff</th>
                      <th className="px-4 py-2 text-right font-medium">Amount</th>
                      <th className="px-4 py-2 font-medium">Paid by</th>
                      <th className="px-4 py-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {advances.map((a) => (
                      <tr key={a.id} className="border-t last:border-b-0">
                        <td className="px-4 py-2 text-xs">
                          <p className="font-mono">{a.advanceNo}</p>
                          <p className="text-muted-foreground">{formatBsReadable(a.bsDate)}</p>
                        </td>
                        <td className="px-4 py-2 text-sm">{a.staff.name}</td>
                        <td className="px-4 py-2 text-right font-mono text-xs">{formatNPR(a.amountPaisa)}</td>
                        <td className="px-4 py-2 text-xs">
                          {a.mode === "BANK" ? a.bankAccount?.name ?? "Bank" : "Cash"}
                        </td>
                        <td className="px-4 py-2">
                          <Badge variant={a.voucher.status === "REVERSED" ? "warning" : "success"}>
                            {a.voucher.status === "REVERSED" ? "Reversed" : "Posted"}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pagination
              page={advancePage}
              totalItems={totalAdvances}
              pageSize={PAGE_SIZE}
              basePath="/payroll/advances"
              searchParams={listSearch}
              pageParam="apage"
              itemLabel="advances"
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">Recent repayments</CardTitle>
              <Badge variant="secondary">{totalRepayments}</Badge>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {repayments.length === 0 ? (
              <p className="px-6 py-6 text-center text-sm text-muted-foreground">No repayments yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="px-4 py-2 font-medium">Voucher</th>
                      <th className="px-4 py-2 font-medium">Staff</th>
                      <th className="px-4 py-2 text-right font-medium">Amount</th>
                      <th className="px-4 py-2 font-medium">Received in</th>
                      <th className="px-4 py-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {repayments.map((r) => (
                      <tr key={r.id} className="border-t last:border-b-0">
                        <td className="px-4 py-2 text-xs">
                          <p className="font-mono">{r.receiptNo}</p>
                          <p className="text-muted-foreground">{formatBsReadable(r.bsDate)}</p>
                        </td>
                        <td className="px-4 py-2 text-sm">{r.staff.name}</td>
                        <td className="px-4 py-2 text-right font-mono text-xs">{formatNPR(r.amountPaisa)}</td>
                        <td className="px-4 py-2 text-xs">
                          {r.mode === "BANK" ? r.bankAccount?.name ?? "Bank" : "Cash"}
                        </td>
                        <td className="px-4 py-2">
                          <Badge variant={r.voucher.status === "REVERSED" ? "warning" : "success"}>
                            {r.voucher.status === "REVERSED" ? "Reversed" : "Posted"}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pagination
              page={repaymentPage}
              totalItems={totalRepayments}
              pageSize={PAGE_SIZE}
              basePath="/payroll/advances"
              searchParams={listSearch}
              pageParam="rpage"
              itemLabel="repayments"
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
