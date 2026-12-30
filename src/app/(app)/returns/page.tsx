import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, RotateCcw } from "lucide-react";
import { requireUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatBsReadable } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { pageOffset, parsePage } from "@/lib/pagination";

export const metadata: Metadata = { title: "Sales & Purchase Returns" };

export default async function ReturnsPage({
  searchParams,
}: {
  searchParams: Promise<{ created?: string; spage?: string; ppage?: string }>;
}) {
  await requireUser();
  const { created, spage, ppage } = await searchParams;
  const salesPage = parsePage(spage);
  const purchasePage = parsePage(ppage);
  const PAGE_SIZE = 30;
  const salesSearch = { spage: spage || undefined, ppage: ppage || undefined };

  const [salesReturns, totalSalesReturns, purchaseReturns, totalPurchaseReturns] = await Promise.all([
    prisma.salesReturn.findMany({
      orderBy: { createdAt: "desc" },
      skip: pageOffset(salesPage, PAGE_SIZE),
      take: PAGE_SIZE,
      include: {
        sale: { select: { invoiceNo: true } },
        customer: { select: { name: true } },
        voucher: { select: { status: true } },
        _count: { select: { lines: true } },
      },
    }),
    prisma.salesReturn.count(),
    prisma.purchaseReturn.findMany({
      orderBy: { createdAt: "desc" },
      skip: pageOffset(purchasePage, PAGE_SIZE),
      take: PAGE_SIZE,
      include: {
        purchase: { select: { purchaseNo: true } },
        vendor: { select: { name: true } },
        voucher: { select: { status: true } },
        _count: { select: { lines: true } },
      },
    }),
    prisma.purchaseReturn.count(),
  ]);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">Returns</h1>
          <p className="text-sm text-muted-foreground">
            Partial sales returns refund cash, bank or customer due. Only good stock marked
            Restock goes back to batches; Hold aside and Write off do not add stock. Purchase
            returns take stock from the original purchase batch, restate weighted average cost and
            reduce vendor payable.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/returns/sales/new">
              <RotateCcw className="h-4 w-4" /> Sales return
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/returns/purchases/new">Purchase return</Link>
          </Button>
        </div>
      </div>

      {created && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" />
          Return {created} posted. Stock, VAT and ledger are updated.
        </div>
      )}

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Sales returns</CardTitle>
            <Badge variant="secondary">{totalSalesReturns}</Badge>
          </div>
          <CardDescription>Refunds against customer bills (SRN vouchers).</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {salesReturns.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-muted-foreground">
              No sales returns yet. Open a bill from Sales &amp; Receipts and choose Return items.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Return no.</th>
                    <th className="px-4 py-2 font-medium">Date</th>
                    <th className="px-4 py-2 font-medium">Bill</th>
                    <th className="px-4 py-2 font-medium">Customer</th>
                    <th className="px-4 py-2 font-medium">Condition</th>
                    <th className="px-4 py-2 font-medium">Refund</th>
                    <th className="px-4 py-2 text-right font-medium">VAT</th>
                    <th className="px-4 py-2 text-right font-medium">Refund total</th>
                  </tr>
                </thead>
                <tbody>
                  {salesReturns.map((r) => (
                    <tr key={r.id} className="border-t last:border-b-0">
                      <td className="whitespace-nowrap px-4 py-2 font-mono text-xs font-semibold">
                        {r.returnNo}
                        {r.voucher.status === "REVERSED" ? (
                          <Badge variant="muted" className="ml-2 align-middle">
                            Reversed
                          </Badge>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 text-xs">
                        {formatBsReadable(r.bsDate)} BS
                      </td>
                      <td className="px-4 py-2 font-mono text-xs">{r.sale.invoiceNo}</td>
                      <td className="px-4 py-2 text-xs">{r.customer?.name ?? "Walk-in"}</td>
                      <td className="px-4 py-2 text-xs">
                        <Badge
                          variant={
                            r.condition === "RESTOCK"
                              ? "success"
                              : r.condition === "WRITE_OFF"
                                ? "destructive"
                                : "warning"
                          }
                        >
                          {r.condition === "RESTOCK"
                            ? "Restock"
                            : r.condition === "WRITE_OFF"
                              ? "Write off"
                              : "Hold aside"}
                        </Badge>
                      </td>
                      <td className="px-4 py-2 text-xs">
                        {r.refundMode === "DUE" ? "Customer due" : r.refundMode === "BANK" ? "Bank" : "Cash"}
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-xs">{formatNPR(r.vatPaisa)}</td>
                      <td className="px-4 py-2 text-right font-mono text-xs font-semibold">
                        {formatNPR(r.totalPaisa)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            page={salesPage}
            totalItems={totalSalesReturns}
            pageSize={PAGE_SIZE}
            basePath="/returns"
            searchParams={salesSearch}
            pageParam="spage"
            itemLabel="sales returns"
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Purchase returns</CardTitle>
            <Badge variant="secondary">{totalPurchaseReturns}</Badge>
          </div>
          <CardDescription>Items sent back to vendors (PRN vouchers).</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {purchaseReturns.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-muted-foreground">
              No purchase returns yet. Open Purchases and choose Return items on a bill.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Return no.</th>
                    <th className="px-4 py-2 font-medium">Date</th>
                    <th className="px-4 py-2 font-medium">Purchase</th>
                    <th className="px-4 py-2 font-medium">Vendor</th>
                    <th className="px-4 py-2 font-medium">Claim reason</th>
                    <th className="px-4 py-2 text-right font-medium">Net</th>
                    <th className="px-4 py-2 text-right font-medium">VAT</th>
                    <th className="px-4 py-2 text-right font-medium">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {purchaseReturns.map((r) => (
                    <tr key={r.id} className="border-t last:border-b-0">
                      <td className="whitespace-nowrap px-4 py-2 font-mono text-xs font-semibold">
                        {r.returnNo}
                        {r.voucher.status === "REVERSED" ? (
                          <Badge variant="muted" className="ml-2 align-middle">
                            Reversed
                          </Badge>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 text-xs">
                        {formatBsReadable(r.bsDate)} BS
                      </td>
                      <td className="px-4 py-2 font-mono text-xs">{r.purchase.purchaseNo}</td>
                      <td className="px-4 py-2 text-xs">{r.vendor.name}</td>
                      <td className="px-4 py-2 text-xs">{r.claimReason || "—"}</td>
                      <td className="px-4 py-2 text-right font-mono text-xs">{formatNPR(r.netPaisa)}</td>
                      <td className="px-4 py-2 text-right font-mono text-xs">{formatNPR(r.vatPaisa)}</td>
                      <td className="px-4 py-2 text-right font-mono text-xs font-semibold">
                        {formatNPR(r.totalPaisa)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            page={purchasePage}
            totalItems={totalPurchaseReturns}
            pageSize={PAGE_SIZE}
            basePath="/returns"
            searchParams={salesSearch}
            pageParam="ppage"
            itemLabel="purchase returns"
          />
        </CardContent>
      </Card>
    </div>
  );
}
