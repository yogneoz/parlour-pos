import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, HandCoins, Truck } from "lucide-react";
import { requireUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { CODES } from "@/lib/coa";
import { formatBsReadable } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { pageOffset, parsePage } from "@/lib/pagination";
import { VendorPaymentForm } from "./payment-form";

export const metadata: Metadata = { title: "Vendor Payments" };

export default async function VendorPaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ vendor?: string; paid?: string; page?: string }>;
}) {
  await requireUser();
  const { vendor, paid, page: pageParam } = await searchParams;
  const page = parsePage(pageParam);
  const PAGE_SIZE = 10;

  const [apLines, vendorRows, banks, payments, totalPayments] = await Promise.all([
    prisma.voucherLine.findMany({
      where: { partyType: "VENDOR", account: { code: CODES.PAYABLE } },
      select: { partyId: true, debitPaisa: true, creditPaisa: true },
    }),
    prisma.vendor.findMany({ orderBy: { name: "asc" } }),
    prisma.bankAccount.findMany({
      where: { active: true, account: { active: true } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.vendorPayment.findMany({
      orderBy: { createdAt: "desc" },
      skip: pageOffset(page, PAGE_SIZE),
      take: PAGE_SIZE,
      include: {
        vendor: { select: { name: true } },
        bankAccount: { select: { name: true } },
        createdBy: { select: { name: true } },
      },
    }),
    prisma.vendorPayment.count(),
  ]);

  const payableByVendor = new Map<string, number>();
  for (const l of apLines) {
    if (!l.partyId) continue;
    payableByVendor.set(l.partyId, (payableByVendor.get(l.partyId) ?? 0) + l.creditPaisa - l.debitPaisa);
  }
  const withPayable = vendorRows
    .map((v) => ({ ...v, payablePaisa: payableByVendor.get(v.id) ?? 0 }))
    .filter((v) => v.payablePaisa > 0 && v.active)
    .sort((a, b) => b.payablePaisa - a.payablePaisa);
  const totalPayable = withPayable.reduce((s, v) => s + v.payablePaisa, 0);
  const payables = withPayable.map((v) => ({ id: v.id, name: v.name, payablePaisa: v.payablePaisa }));

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight">Vendor Payments</h1>
        <p className="text-sm text-muted-foreground">
          Pay vendor dues by bank or cash. Total payable:{" "}
          <span className="font-semibold text-foreground">{formatNPR(totalPayable)}</span>
        </p>
      </div>

      {paid && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" />
          Payment {paid} posted. Vendor payable is updated.
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">Vendors with outstanding payables</CardTitle>
              <Badge variant="secondary">{withPayable.length}</Badge>
            </div>
            <CardDescription>Payables come from credit purchases and reduce with payment vouchers.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {withPayable.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
                <Truck className="h-8 w-8 text-muted-foreground/50" />
                No outstanding vendor payables. Credit purchases will appear here.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="px-4 py-2 font-medium">Vendor</th>
                      <th className="px-4 py-2 font-medium">Phone</th>
                      <th className="px-4 py-2 text-right font-medium">Payable</th>
                      <th className="px-4 py-2 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {withPayable.map((v) => (
                      <tr key={v.id} className="border-t last:border-b-0">
                        <td className="px-4 py-2 font-medium">{v.name}</td>
                        <td className="px-4 py-2 text-xs">{v.phone || "—"}</td>
                        <td className="px-4 py-2 text-right font-mono text-xs font-semibold text-primary">
                          {formatNPR(v.payablePaisa)}
                        </td>
                        <td className="px-4 py-2 text-right">
                          <Button asChild variant="outline" size="sm">
                            <Link href={`/vendor-payments?vendor=${v.id}#pay`}>Pay</Link>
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
              <HandCoins className="h-4 w-4" />
              Pay vendor
            </CardTitle>
            <CardDescription>Partial or full payment. The payable balance updates at once.</CardDescription>
          </CardHeader>
          <CardContent>
            {payables.length === 0 ? (
              <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                Nothing to pay right now.
              </p>
            ) : (
              <VendorPaymentForm vendors={payables} banks={banks} defaultVendorId={vendor} />
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Recent vendor payments</CardTitle>
            <Badge variant="secondary">{totalPayments}</Badge>
          </div>
          <CardDescription>Each payment is a posted PAYMENT voucher.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {payments.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-muted-foreground">No vendor payments yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Payment no.</th>
                    <th className="px-4 py-2 font-medium">Date</th>
                    <th className="px-4 py-2 font-medium">Vendor</th>
                    <th className="px-4 py-2 font-medium">Mode</th>
                    <th className="hidden px-4 py-2 font-medium md:table-cell">Paid by</th>
                    <th className="px-4 py-2 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.map((p) => (
                    <tr key={p.id} className="border-t last:border-b-0">
                      <td className="whitespace-nowrap px-4 py-2 font-mono text-xs">{p.paymentNo}</td>
                      <td className="whitespace-nowrap px-4 py-2 text-xs">{formatBsReadable(p.bsDate)} BS</td>
                      <td className="px-4 py-2 text-xs">{p.vendor.name}</td>
                      <td className="px-4 py-2 text-xs">
                        {p.mode === "CASH" ? "Cash" : `Bank${p.bankAccount ? ` - ${p.bankAccount.name}` : ""}`}
                      </td>
                      <td className="hidden px-4 py-2 text-xs md:table-cell">{p.createdBy.name}</td>
                      <td className="px-4 py-2 text-right font-mono text-xs font-semibold">
                        {formatNPR(p.amountPaisa)}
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
            basePath="/vendor-payments"
            itemLabel="payments"
          />
        </CardContent>
      </Card>
    </div>
  );
}
