import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, HandCoins, Wallet } from "lucide-react";
import { requireUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { CODES } from "@/lib/coa";
import { adToBs, formatBsReadable } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { loadOpenBills } from "@/lib/due-bills";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { pageOffset, parsePage } from "@/lib/pagination";
import { DueCollectionForm } from "./dues-forms";

export const metadata: Metadata = { title: "Dues Collection" };

export default async function DuesPage({
  searchParams,
}: {
  searchParams: Promise<{ customer?: string; collected?: string; page?: string }>;
}) {
  await requireUser();
  const { customer, collected, page: pageParam } = await searchParams;
  const page = parsePage(pageParam);
  const PAGE_SIZE = 10;

  const [arLines, customerRows, banks, receipts, totalReceipts] = await Promise.all([
    prisma.voucherLine.findMany({
      where: { partyType: "CUSTOMER", account: { code: CODES.RECEIVABLE } },
      select: { partyId: true, debitPaisa: true, creditPaisa: true },
    }),
    prisma.customer.findMany({ orderBy: { name: "asc" } }),
    prisma.bankAccount.findMany({
      where: { active: true, account: { active: true } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.dueReceipt.findMany({
      orderBy: { createdAt: "desc" },
      skip: pageOffset(page, PAGE_SIZE),
      take: PAGE_SIZE,
      include: {
        customer: { select: { name: true } },
        bankAccount: { select: { name: true } },
        createdBy: { select: { name: true } },
        voucher: { select: { status: true } },
      },
    }),
    prisma.dueReceipt.count(),
  ]);

  const openBills = await loadOpenBills(prisma, { partyType: "CUSTOMER" });
  const customerNameById = new Map(customerRows.map((c) => [c.id, c.name]));
  const overdueByCustomer = new Map<string, number>();
  for (const b of openBills) {
    if (b.overdueDays > 0) {
      overdueByCustomer.set(b.partyId, (overdueByCustomer.get(b.partyId) ?? 0) + b.openPaisa);
    }
  }
  const dueWithDate = openBills.filter((b) => b.dueDate).slice(0, 15);

  const dueByCustomer = new Map<string, number>();
  for (const l of arLines) {
    if (!l.partyId) continue;
    dueByCustomer.set(l.partyId, (dueByCustomer.get(l.partyId) ?? 0) + l.debitPaisa - l.creditPaisa);
  }
  const withDue = customerRows
    .map((c) => ({
      ...c,
      duePaisa: dueByCustomer.get(c.id) ?? 0,
      overduePaisa: overdueByCustomer.get(c.id) ?? 0,
    }))
    .filter((c) => c.duePaisa > 0 && c.active)
    .sort((a, b) => b.overduePaisa - a.overduePaisa || b.duePaisa - a.duePaisa);
  const totalDue = withDue.reduce((s, c) => s + c.duePaisa, 0);
  const collectable = withDue.map((c) => ({
    id: c.id,
    name: c.name,
    duePaisa: c.duePaisa,
    creditLimitPaisa: c.creditLimitPaisa,
  }));

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight">Dues Collection</h1>
        <p className="text-sm text-muted-foreground">
          Collect customer dues by cash or bank/QR. Total outstanding:{" "}
          <span className="font-semibold text-foreground">{formatNPR(totalDue)}</span>
        </p>
      </div>

      {collected && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" />
          Receipt {collected} posted. Customer due is updated.
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">Customers with outstanding dues</CardTitle>
              <Badge variant="secondary">{withDue.length}</Badge>
            </div>
            <CardDescription>Dues come from credit sales and reduce with receipt vouchers.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {withDue.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
                <Wallet className="h-8 w-8 text-muted-foreground/50" />
                No outstanding dues. Credit sales will appear here.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="px-4 py-2 font-medium">Customer</th>
                      <th className="px-4 py-2 font-medium">Phone</th>
                      <th className="hidden px-4 py-2 text-right font-medium md:table-cell">Credit limit</th>
                      <th className="px-4 py-2 text-right font-medium">Outstanding</th>
                      <th className="hidden px-4 py-2 text-right font-medium sm:table-cell">Overdue</th>
                      <th className="px-4 py-2 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {withDue.map((c) => (
                      <tr key={c.id} className="border-t last:border-b-0">
                        <td className="px-4 py-2 font-medium">{c.name}</td>
                        <td className="px-4 py-2 text-xs">{c.phone || "—"}</td>
                        <td className="hidden px-4 py-2 text-right font-mono text-xs md:table-cell">
                          {c.creditLimitPaisa > 0 ? formatNPR(c.creditLimitPaisa) : "—"}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-xs font-semibold text-primary">
                          {formatNPR(c.duePaisa)}
                        </td>
                        <td className="hidden px-4 py-2 text-right sm:table-cell">
                          {c.overduePaisa > 0 ? (
                            <span className="font-mono text-xs font-semibold text-destructive">
                              {formatNPR(c.overduePaisa)}
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-right">
                          <Button asChild variant="outline" size="sm">
                            <Link href={`/dues?customer=${c.id}#collect`}>Collect</Link>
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

        <Card id="collect" className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <HandCoins className="h-4 w-4" />
              Collect due
            </CardTitle>
            <CardDescription>Partial or full settlement. The customer balance updates at once.</CardDescription>
          </CardHeader>
          <CardContent>
            {collectable.length === 0 ? (
              <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                Nothing to collect right now.
              </p>
            ) : (
              <DueCollectionForm customers={collectable} banks={banks} defaultCustomerId={customer} />
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Open credit bills and due dates</CardTitle>
            <Badge variant="secondary">{dueWithDate.length}</Badge>
          </div>
          <CardDescription>
            Unpaid credit bills, oldest first. Due date = bill date + customer credit days (0 = due
            on the bill date). Receipts settle the oldest bill first.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {dueWithDate.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-muted-foreground">
              No open credit bills with a due date.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Customer</th>
                    <th className="px-4 py-2 font-medium">Invoice</th>
                    <th className="hidden px-4 py-2 font-medium md:table-cell">Bill date</th>
                    <th className="px-4 py-2 font-medium">Due date</th>
                    <th className="px-4 py-2 text-right font-medium">Unpaid</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {dueWithDate.map((b) => (
                    <tr key={`${b.voucherId}-${b.partyId}`} className="border-t last:border-b-0">
                      <td className="px-4 py-2 text-xs font-medium">
                        {customerNameById.get(b.partyId) ?? "Customer"}
                      </td>
                      <td className="px-4 py-2 font-mono text-xs">{b.docNo}</td>
                      <td className="hidden px-4 py-2 text-xs md:table-cell">
                        {formatBsReadable(adToBs(b.docDate))} BS
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 text-xs">
                        {b.dueBsDate ? `${formatBsReadable(b.dueBsDate)} BS` : "—"}
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-xs font-semibold">
                        {formatNPR(b.openPaisa)}
                      </td>
                      <td className="px-4 py-2">
                        {b.overdueDays > 0 ? (
                          <Badge variant="destructive">Overdue {b.overdueDays}d</Badge>
                        ) : (
                          <Badge variant="success">Due</Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Recent due receipts</CardTitle>
            <Badge variant="secondary">{totalReceipts}</Badge>
          </div>
          <CardDescription>Each receipt is a posted RECEIPT voucher.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {receipts.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-muted-foreground">No due receipts yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Receipt no.</th>
                    <th className="px-4 py-2 font-medium">Date</th>
                    <th className="px-4 py-2 font-medium">Customer</th>
                    <th className="px-4 py-2 font-medium">Mode</th>
                    <th className="hidden px-4 py-2 font-medium md:table-cell">Received by</th>
                    <th className="px-4 py-2 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {receipts.map((r) => (
                    <tr key={r.id} className="border-t last:border-b-0">
                      <td className="whitespace-nowrap px-4 py-2 font-mono text-xs">
                        {r.receiptNo}
                        {r.voucher.status === "REVERSED" ? (
                          <Badge variant="muted" className="ml-2 align-middle">
                            Reversed
                          </Badge>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 text-xs">{formatBsReadable(r.bsDate)} BS</td>
                      <td className="px-4 py-2 text-xs">{r.customer.name}</td>
                      <td className="px-4 py-2 text-xs">
                        {r.mode === "CASH" ? "Cash" : `Bank${r.bankAccount ? ` - ${r.bankAccount.name}` : ""}`}
                      </td>
                      <td className="hidden px-4 py-2 text-xs md:table-cell">{r.createdBy.name}</td>
                      <td className="px-4 py-2 text-right font-mono text-xs font-semibold">
                        {formatNPR(r.amountPaisa)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            page={page}
            totalItems={totalReceipts}
            pageSize={PAGE_SIZE}
            basePath="/dues"
            itemLabel="receipts"
          />
        </CardContent>
      </Card>
    </div>
  );
}
