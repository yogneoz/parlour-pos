import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { CheckCircle2, Plus } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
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
import { QuickActionDialog } from "@/components/ui/quick-action-dialog";
import { RegisterFilterCard } from "@/components/register-filter-card";
import { pageOffset, parsePage } from "@/lib/pagination";
import {
  REGISTER_SEARCH_MAX,
  filterOption,
  filterText,
  registerDateRange,
  type FilterParam,
} from "@/lib/register-filters";
import { parseRegisterDateFilter } from "@/lib/register-date-server";
import { AdjustStockForm } from "./adjust-form";

export const metadata: Metadata = { title: "Inventory" };

const ADJUSTMENT_TYPES = ["WASTAGE", "EXPIRED", "INTERNAL_USE", "OTHER"] as const;
const TYPE_OPTIONS = [
  { value: "", label: "All reasons" },
  { value: "WASTAGE", label: "Wastage" },
  { value: "EXPIRED", label: "Expired" },
  { value: "INTERNAL_USE", label: "Internal use" },
  { value: "OTHER", label: "Other" },
];

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<{
    item?: string;
    adjusted?: string;
    page?: string;
    action?: string;
    q?: FilterParam;
    type?: FilterParam;
    fromBs?: FilterParam;
    toBs?: FilterParam;
    bsMonth?: FilterParam;
    bsQuarter?: FilterParam;
    dateAll?: FilterParam;
  }>;
}) {
  await requirePermission("stock.inventory");
  const params = await searchParams;
  const { item: itemParam, adjusted, page: pageParam, action } = params;
  const page = parsePage(pageParam);
  const PAGE_SIZE = 10;
  const q = filterText(params.q);
  const type = filterOption(params.type, ADJUSTMENT_TYPES);
  const dateFilter = await parseRegisterDateFilter(params, { defaultRange: "fytd" });
  const adjustmentWhere: Prisma.StockAdjustmentWhereInput = {};
  if (q) {
    adjustmentWhere.OR = [
      { adjustmentNo: { contains: q } },
      { note: { contains: q } },
      { item: { is: { name: { contains: q } } } },
    ];
  }
  if (type) adjustmentWhere.type = type;
  const adRange = registerDateRange(dateFilter);
  if (adRange) adjustmentWhere.adDate = adRange;
  const filterQuery: Record<string, string | undefined> = {
    q: q || undefined,
    type: type || undefined,
    ...dateFilter.query,
  };
  const activeFilterCount = [q, type].filter(Boolean).length + dateFilter.activeCount;
  const closeHref = pageParam ? `/inventory?page=${pageParam}` : "/inventory";
  const adjustHref = (itemId?: string) => {
    const params = new URLSearchParams();
    if (pageParam) params.set("page", pageParam);
    params.set("action", "adjust");
    if (itemId) params.set("item", itemId);
    return `/inventory?${params.toString()}`;
  };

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
      where: adjustmentWhere,
      orderBy: [{ adDate: "desc" }, { createdAt: "desc" }],
      skip: pageOffset(page, PAGE_SIZE),
      take: PAGE_SIZE,
      include: { item: { select: { name: true, unit: true } }, createdBy: { select: { name: true } } },
    }),
    prisma.stockAdjustment.count({ where: adjustmentWhere }),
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
    <div className="mx-auto w-full max-w-[1600px] space-y-4">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Inventory</h1>
          <p className="text-sm text-muted-foreground">
            Live stock at weighted average cost. Stock value on hand:{" "}
            <span className="font-semibold text-foreground">{formatNPR(totalValue)}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {adjustable.length > 0 ? (
            <Button asChild>
              <Link href={adjustHref()} scroll={false}>
                <Plus className="h-4 w-4" /> Adjust stock
              </Link>
            </Button>
          ) : (
            <Button type="button" disabled title="No stock on hand to adjust. Record a purchase first.">
              <Plus className="h-4 w-4" /> Adjust stock
            </Button>
          )}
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
        <Card>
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
                      <th className="px-3 py-1.5 font-medium">Item</th>
                      <th className="px-3 py-1.5 font-medium">Kind</th>
                      <th className="px-3 py-1.5 text-right font-medium">Stock</th>
                      <th className="px-3 py-1.5 text-right font-medium">Avg cost</th>
                      <th className="px-3 py-1.5 text-right font-medium">Value</th>
                      <th className="hidden px-3 py-1.5 font-medium md:table-cell">Alert</th>
                      <th className="px-3 py-1.5 text-right font-medium">Adjust</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((i) => (
                      <tr key={i.id} className="border-t last:border-b-0">
                        <td className="px-3 py-1.5">
                          <span className="font-medium">{i.name}</span>
                          {!i.active && <Badge variant="muted" className="ml-2">Inactive</Badge>}
                        </td>
                        <td className="px-3 py-1.5 text-xs">
                          {ITEM_KIND_LABELS[i.kind as ItemKind] ?? i.kind}
                        </td>
                        <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono text-xs">
                          {formatQtyFromMilli(i.stockQtyMilli)} {i.unit}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono text-xs">
                          {i.avgCostPaisa > 0 ? formatNPR(i.avgCostPaisa) : "—"}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono text-xs font-semibold">
                          {formatNPR(i.valuePaisa)}
                        </td>
                        <td className="hidden px-3 py-1.5 md:table-cell">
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
                        <td className="px-3 py-1.5 text-right">
                          {i.stockQtyMilli > 0 && i.active && (
                            <Button asChild variant="ghost" size="sm">
                              <Link href={adjustHref(i.id)} scroll={false}>
                                Adjust
                              </Link>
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
      )}

      <RegisterFilterCard
        action="/inventory"
        dateFilter={dateFilter}
        activeFilterCount={activeFilterCount}
        resultCount={totalAdjustments}
        resultLabel="stock adjustments"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: q,
            placeholder: "Adjustment no., item or note",
            maxLength: REGISTER_SEARCH_MAX,
          },
          {
            kind: "select",
            name: "type",
            label: "Reason",
            value: type,
            options: TYPE_OPTIONS,
          },
        ]}
      />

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
            <p className="px-6 py-8 text-center text-sm text-muted-foreground">
              {activeFilterCount > 0 ? (
                <>
                  No stock adjustments match these filters.{" "}
                  <Link href="/inventory" className="font-medium text-primary hover:underline">
                    Clear filters
                  </Link>
                </>
              ) : dateFilter.isDefault ? (
                "No stock adjustments in the current fiscal year. Change the BS date range, month or quarter."
              ) : (
                "No stock adjustments yet."
              )}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Adjustment no.</th>
                    <th className="px-3 py-1.5 font-medium">Date</th>
                    <th className="px-3 py-1.5 font-medium">Item</th>
                    <th className="px-3 py-1.5 font-medium">Reason</th>
                    <th className="px-3 py-1.5 text-right font-medium">Qty</th>
                    <th className="px-3 py-1.5 text-right font-medium">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {adjustments.map((a) => (
                    <tr key={a.id} className="border-t last:border-b-0">
                      <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs">{a.adjustmentNo}</td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-xs">{a.bsDate}</td>
                      <td className="px-3 py-1.5 text-xs">{a.item.name}</td>
                      <td className="px-3 py-1.5 text-xs">
                        {ADJUSTMENT_TYPE_LABELS[a.type as AdjustmentType] ?? a.type}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono text-xs">
                        {formatQtyFromMilli(a.qtyMilli)} {a.item.unit}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs font-semibold">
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
            searchParams={filterQuery}
            itemLabel="adjustments"
          />
        </CardContent>
      </Card>

      {action === "adjust" && adjustable.length > 0 && (
        <QuickActionDialog
          title="Stock adjustment"
          description="Wastage, expiry or internal salon use. Posts a voucher at average cost."
          closeHref={closeHref}
        >
          <AdjustStockForm items={adjustable} defaultItemId={itemParam} />
        </QuickActionDialog>
      )}
    </div>
  );
}
