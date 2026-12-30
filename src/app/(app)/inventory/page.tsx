import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, ClipboardMinus, Package } from "lucide-react";
import { requireUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatNPR } from "@/lib/money";
import { formatQtyFromMilli } from "@/lib/quantity";
import { stockStateOf } from "@/lib/stock-ledger";
import { ADJUSTMENT_TYPE_LABELS, type AdjustmentType } from "@/lib/stock";
import { ITEM_KIND_LABELS, type ItemKind } from "@/lib/items";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { pageOffset, parsePage } from "@/lib/pagination";
import { AdjustStockForm } from "./adjust-form";

export const metadata: Metadata = { title: "Inventory" };

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<{ item?: string; adjusted?: string; page?: string }>;
}) {
  await requireUser();
  const { item: itemParam, adjusted, page: pageParam } = await searchParams;
  const page = parsePage(pageParam);
  const PAGE_SIZE = 10;

  const [items, adjustments, totalAdjustments, openBatches] = await Promise.all([
    prisma.item.findMany({
      where: { kind: { in: ["RETAIL_PRODUCT", "SALON_CONSUMABLE"] } },
      orderBy: [{ kind: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        sku: true,
        kind: true,
        unit: true,
        stockQtyMilli: true,
        stockValuePaisa: true,
        avgCostPaisa: true,
        reorderLevelMilli: true,
        active: true,
      },
    }),
    prisma.stockAdjustment.findMany({
      orderBy: { createdAt: "desc" },
      skip: pageOffset(page, PAGE_SIZE),
      take: PAGE_SIZE,
      include: { item: { select: { name: true, unit: true } }, createdBy: { select: { name: true } } },
    }),
    prisma.stockAdjustment.count(),
    prisma.itemBatch.findMany({
      where: { remainingQtyMilli: { gt: 0 } },
      orderBy: [{ expiryDate: "asc" }, { createdAt: "asc" }],
      select: { id: true, itemId: true, batchNo: true, expiryDate: true, remainingQtyMilli: true },
    }),
  ]);
  const batchesByItem = new Map<string, Array<{ id: string; batchNo: string; expiryLabel: string; remainingQtyMilli: number }>>();
  for (const b of openBatches) {
    const list = batchesByItem.get(b.itemId) ?? [];
    list.push({
      id: b.id,
      batchNo: b.batchNo,
      expiryLabel: b.expiryDate ? b.expiryDate.toISOString().slice(0, 10) : "No expiry",
      remainingQtyMilli: b.remainingQtyMilli,
    });
    batchesByItem.set(b.itemId, list);
  }

  const rows = items.map((i) => {
    let valuePaisa = 0;
    try {
      valuePaisa = stockStateOf(i).stockValuePaisa;
    } catch {
      valuePaisa = 0;
    }
    const low = i.reorderLevelMilli > 0 && i.stockQtyMilli <= i.reorderLevelMilli;
    return { ...i, valuePaisa, low };
  });
  const totalValue = rows.reduce((s, r) => s + r.valuePaisa, 0);
  const adjustable = rows
    .filter((i) => i.active && i.stockQtyMilli > 0)
    .map((i) => ({
      id: i.id,
      name: i.name,
      sku: i.sku,
      unit: i.unit,
      kind: i.kind,
      stockQtyMilli: i.stockQtyMilli,
      stockValuePaisa: i.stockValuePaisa,
      avgCostPaisa: i.avgCostPaisa,
      batches: batchesByItem.get(i.id) ?? [],
    }));

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">Inventory</h1>
          <p className="text-sm text-muted-foreground">
            Live stock at weighted average cost. Stock value on hand:{" "}
            <span className="font-semibold text-foreground">{formatNPR(totalValue)}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link href="/inventory/labels">Print labels</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/inventory/expiry">Expiry &amp; batches</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/purchases/new">Record purchase</Link>
          </Button>
        </div>
      </div>

      {adjusted && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" />
          Stock adjustment {adjusted} posted and stock updated.
        </div>
      )}

      {rows.length === 0 ? (
        <Card className="border-dashed">
          <CardHeader className="items-center text-center">
            <CardTitle>No stock items yet</CardTitle>
            <CardDescription>
              Add retail products or salon consumables in Items &amp; Services, then record a purchase.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center gap-2">
            <Button asChild>
              <Link href="/masters/items?edit=new">Add item</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/purchases/new">New purchase</Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-3">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-base">Stock on hand</CardTitle>
                <Badge variant="secondary">{rows.length}</Badge>
              </div>
              <CardDescription>Products are for resale; consumables are used in the salon.</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="px-4 py-2 font-medium">Item</th>
                      <th className="px-4 py-2 font-medium">Kind</th>
                      <th className="px-4 py-2 text-right font-medium">Stock</th>
                      <th className="px-4 py-2 text-right font-medium">Avg cost</th>
                      <th className="px-4 py-2 text-right font-medium">Value</th>
                      <th className="hidden px-4 py-2 font-medium md:table-cell">Alert</th>
                      <th className="px-4 py-2 text-right font-medium">Adjust</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((i) => (
                      <tr key={i.id} className="border-t last:border-b-0">
                        <td className="px-4 py-2">
                          <span className="font-medium">{i.name}</span>
                          {!i.active && <Badge variant="muted" className="ml-2">Inactive</Badge>}
                        </td>
                        <td className="px-4 py-2 text-xs">
                          {ITEM_KIND_LABELS[i.kind as ItemKind] ?? i.kind}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2 text-right font-mono text-xs">
                          {formatQtyFromMilli(i.stockQtyMilli)} {i.unit}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-xs">
                          {i.avgCostPaisa > 0 ? formatNPR(i.avgCostPaisa) : "—"}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-xs font-semibold">
                          {formatNPR(i.valuePaisa)}
                        </td>
                        <td className="hidden px-4 py-2 md:table-cell">
                          {i.stockQtyMilli <= 0 ? (
                            <Badge variant="muted">Out of stock</Badge>
                          ) : i.low ? (
                            <Badge variant="warning">
                              Low · reorder at {formatQtyFromMilli(i.reorderLevelMilli)}
                            </Badge>
                          ) : (
                            <span className="text-xs text-muted-foreground">OK</span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-right">
                          {i.stockQtyMilli > 0 && i.active && (
                            <Button asChild variant="ghost" size="sm">
                              <Link href={`/inventory?item=${i.id}#adjust`}>Adjust</Link>
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <Card id="adjust" className="lg:col-span-2">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ClipboardMinus className="h-4 w-4" />
                Stock adjustment
              </CardTitle>
              <CardDescription>Wastage, expiry or internal salon use. Posts a voucher at average cost.</CardDescription>
            </CardHeader>
            <CardContent>
              {adjustable.length === 0 ? (
                <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                  <Package className="h-7 w-7 text-muted-foreground/50" />
                  No stock on hand to adjust. Record a purchase first.
                </div>
              ) : (
                <AdjustStockForm items={adjustable} defaultItemId={itemParam} />
              )}
            </CardContent>
          </Card>
        </div>
      )}

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Recent stock adjustments</CardTitle>
            <Badge variant="secondary">{totalAdjustments}</Badge>
          </div>
          <CardDescription>Each adjustment is a posted STOCK_ADJUSTMENT voucher.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {adjustments.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-muted-foreground">No stock adjustments yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Adjustment no.</th>
                    <th className="px-4 py-2 font-medium">Date</th>
                    <th className="px-4 py-2 font-medium">Item</th>
                    <th className="px-4 py-2 font-medium">Reason</th>
                    <th className="px-4 py-2 text-right font-medium">Qty</th>
                    <th className="px-4 py-2 text-right font-medium">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {adjustments.map((a) => (
                    <tr key={a.id} className="border-t last:border-b-0">
                      <td className="whitespace-nowrap px-4 py-2 font-mono text-xs">{a.adjustmentNo}</td>
                      <td className="whitespace-nowrap px-4 py-2 text-xs">{a.bsDate}</td>
                      <td className="px-4 py-2 text-xs">{a.item.name}</td>
                      <td className="px-4 py-2 text-xs">
                        {ADJUSTMENT_TYPE_LABELS[a.type as AdjustmentType] ?? a.type}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 text-right font-mono text-xs">
                        {formatQtyFromMilli(a.qtyMilli)} {a.item.unit}
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-xs font-semibold">
                        {formatNPR(a.valuePaisa)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            page={page}
            totalItems={totalAdjustments}
            pageSize={PAGE_SIZE}
            basePath="/inventory"
            itemLabel="adjustments"
          />
        </CardContent>
      </Card>
    </div>
  );
}
