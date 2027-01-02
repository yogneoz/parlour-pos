import type { Metadata } from "next";
import Link from "next/link";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatAdDate, formatBsReadable } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { QuickActionDialog } from "@/components/ui/quick-action-dialog";
import { PurchaseReturnForm } from "../../return-forms";

export const metadata: Metadata = { title: "New Purchase Return" };

export default async function NewPurchaseReturnPage({
  searchParams,
}: {
  searchParams: Promise<{ purchaseId?: string }>;
}) {
  await requirePermission("purchases.returns");
  const { purchaseId } = await searchParams;

  if (!purchaseId) {
    const purchases = await prisma.purchase.findMany({
      where: { voucher: { status: { not: "REVERSED" } } },
      orderBy: { createdAt: "desc" },
      take: 30,
      include: { vendor: { select: { name: true } } },
    });
    return (
      <div className="mx-auto w-full max-w-5xl space-y-4">
        <div className="flex flex-col gap-0.5">
          <h1 className="text-xl font-bold tracking-tight">New purchase return</h1>
          <p className="text-sm text-muted-foreground">
            Choose the vendor bill that has items going back.
          </p>
        </div>
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Recent purchase bills</CardTitle>
            <CardDescription>Only posted, non-reversed bills are listed.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {purchases.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                No purchase bills available for return.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="px-3 py-1.5 font-medium">Purchase no.</th>
                      <th className="px-3 py-1.5 font-medium">Date</th>
                      <th className="px-3 py-1.5 font-medium">Vendor</th>
                      <th className="px-3 py-1.5 text-right font-medium">Total</th>
                      <th className="px-3 py-1.5 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {purchases.map((p) => (
                      <tr key={p.id} className="border-t last:border-b-0">
                        <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs font-semibold">
                          {p.purchaseNo}
                        </td>
                        <td className="whitespace-nowrap px-3 py-1.5 text-xs">{formatBsReadable(p.bsDate)} BS</td>
                        <td className="px-3 py-1.5 text-xs">{p.vendor.name}</td>
                        <td className="px-3 py-1.5 text-right font-mono text-xs">{formatNPR(p.totalPaisa)}</td>
                        <td className="px-3 py-1.5 text-right">
                          <Button asChild size="sm" variant="outline">
                            <Link href={`/returns/purchases/new?purchaseId=${p.id}`} scroll={false}>
                              Return items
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
      </div>
    );
  }

  const purchase = await prisma.purchase.findUnique({
    where: { id: purchaseId },
    include: {
      vendor: { select: { name: true } },
      voucher: { select: { status: true } },
      lines: {
        orderBy: { id: "asc" },
        include: { item: { select: { stockQtyMilli: true } } },
      },
      purchaseReturns: {
        where: { voucher: { status: { not: "REVERSED" } } },
        include: { lines: true },
      },
    },
  });
  const returnBatchIds = purchase
    ? purchase.lines.map((l) => l.batchId).filter((id): id is string => Boolean(id))
    : [];
  const returnBatches = returnBatchIds.length
    ? await prisma.itemBatch.findMany({
        where: { id: { in: returnBatchIds } },
        select: { id: true, batchNo: true, expiryDate: true, expiryBsDate: true, remainingQtyMilli: true },
      })
    : [];
  const returnBatchById = new Map(returnBatches.map((b) => [b.id, b]));

  return (
    <div className="mx-auto w-full max-w-7xl space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h1 className="text-xl font-bold tracking-tight">Purchase return</h1>
          <p className="text-sm text-muted-foreground">Partial or full return to one vendor bill.</p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/returns/purchases">All purchase returns</Link>
        </Button>
      </div>
      {!purchase ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            Purchase not found.{" "}
            <Link href="/returns/purchases/new" className="text-primary hover:underline">
              Choose another bill
            </Link>
          </CardContent>
        </Card>
      ) : purchase.voucher.status === "REVERSED" ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            Purchase {purchase.purchaseNo} is reversed. Returns cannot be posted against a reversed bill.
          </CardContent>
        </Card>
      ) : (
        <QuickActionDialog
          title={`Return items from ${purchase.purchaseNo}`}
          description={`${purchase.vendor.name} · ${formatBsReadable(purchase.bsDate)} BS · purchase total ${formatNPR(purchase.totalPaisa)}${purchase.vatPaisa > 0 ? ` (includes VAT ${formatNPR(purchase.vatPaisa)})` : ""}. Stock goes out at purchase cost; weighted average cost is restated.`}
          closeHref="/returns/purchases/new"
          className="max-w-4xl"
        >
          <PurchaseReturnForm
            purchase={{
            id: purchase.id,
            purchaseNo: purchase.purchaseNo,
            bsDate: formatBsReadable(purchase.bsDate),
            vendorName: purchase.vendor.name,
            totalPaisa: purchase.totalPaisa,
            vatPaisa: purchase.vatPaisa,
          }}
          lines={purchase.lines.map((line) => {
            const returned = purchase.purchaseReturns
              .flatMap((r) => r.lines)
              .filter((l) => l.purchaseLineId === line.id)
              .reduce((s, l) => s + l.qtyMilli, 0);
            const batch = line.batchId ? returnBatchById.get(line.batchId) : undefined;
            return {
              id: line.id,
              itemName: line.itemName,
              unit: line.unit,
              qtyMilli: line.qtyMilli,
              returnableMilli: Math.max(0, line.qtyMilli - returned),
              unitCostPaisa: line.unitCostPaisa,
              lineTotalPaisa: line.lineTotalPaisa,
              stockQtyMilli: line.item.stockQtyMilli,
              batchId: line.batchId,
              batchNo: batch?.batchNo || line.batchNo,
              batchExpiryLabel: batch?.expiryDate
                ? batch.expiryBsDate
                  ? `${formatBsReadable(batch.expiryBsDate)} BS`
                  : formatAdDate(batch.expiryDate)
                : null,
              batchRemainingMilli: batch?.remainingQtyMilli ?? null,
            };
          })}
          />
        </QuickActionDialog>
      )}
    </div>
  );
}
