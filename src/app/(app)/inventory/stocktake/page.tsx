import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { CheckCircle2, Plus } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatAdReadable, formatBsReadable } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { formatQtyFromMilli } from "@/lib/quantity";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { QuickActionDialog } from "@/components/ui/quick-action-dialog";
import { RegisterFilterCard } from "@/components/register-filter-card";
import {
  REGISTER_SEARCH_MAX,
  filterText,
  registerDateRange,
  type FilterParam,
} from "@/lib/register-filters";
import { parseRegisterDateFilter } from "@/lib/register-date-server";
import { StocktakeForm } from "./stocktake-form";

export const metadata: Metadata = { title: "Stocktake" };

export default async function StocktakePage({
  searchParams,
}: {
  searchParams: Promise<{
    created?: string;
    action?: string;
    q?: FilterParam;
    fromBs?: FilterParam;
    toBs?: FilterParam;
    bsMonth?: FilterParam;
    bsQuarter?: FilterParam;
    dateAll?: FilterParam;
  }>;
}) {
  await requirePermission("stock.stocktake");
  const params = await searchParams;
  const { created, action } = params;
  const q = filterText(params.q);
  const dateFilter = await parseRegisterDateFilter(params, { defaultRange: "fytd" });
  const stocktakeWhere: Prisma.StocktakeWhereInput = {};
  if (q) {
    stocktakeWhere.OR = [
      { stocktakeNo: { contains: q } },
      { note: { contains: q } },
      { createdBy: { is: { name: { contains: q } } } },
    ];
  }
  const adRange = registerDateRange(dateFilter);
  if (adRange) stocktakeWhere.adDate = adRange;
  const activeFilterCount = (q ? 1 : 0) + dateFilter.activeCount;

  const [itemRows, stocktakes, openBatches] = await Promise.all([
    prisma.item.findMany({
      where: { active: true, kind: { in: ["RETAIL_PRODUCT", "SALON_CONSUMABLE"] } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, sku: true, kind: true, unit: true, stockQtyMilli: true, avgCostPaisa: true },
    }),
    prisma.stocktake.findMany({
      where: stocktakeWhere,
      orderBy: [{ adDate: "desc" }, { createdAt: "desc" }],
      include: {
        lines: true,
        voucher: { select: { voucherNo: true } },
        createdBy: { select: { name: true } },
      },
    }),
    prisma.itemBatch.findMany({
      where: { remainingQtyMilli: { gt: 0 } },
      orderBy: [{ expiryDate: "asc" }, { createdAt: "asc" }],
    }),
  ]);
  const batchesByItem = new Map<string, Array<{ id: string; batchNo: string; expiryLabel: string; remainingQtyMilli: number }>>();
  const batchedSums = new Map<string, number>();
  for (const b of openBatches) {
    const list = batchesByItem.get(b.itemId) ?? [];
    list.push({
      id: b.id,
      batchNo: b.batchNo,
      expiryLabel: b.expiryDate
        ? `${formatAdReadable(b.expiryDate)}${b.expiryBsDate ? ` (${formatBsReadable(b.expiryBsDate)} BS)` : ""}`
        : "No expiry",
      remainingQtyMilli: b.remainingQtyMilli,
    });
    batchesByItem.set(b.itemId, list);
    batchedSums.set(b.itemId, (batchedSums.get(b.itemId) ?? 0) + b.remainingQtyMilli);
  }
  const items = itemRows.map((it) => ({
    ...it,
    batches: batchesByItem.get(it.id) ?? [],
    unbatchedQtyMilli: Math.max(0, it.stockQtyMilli - (batchedSums.get(it.id) ?? 0)),
  }));

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Stocktake</h1>
          <p className="max-w-3xl text-sm text-muted-foreground">
            Enter counted quantities. Stock is set to the counted figure. Shortages and gains post
            as one STOCK_ADJUSTMENT voucher at weighted average cost against COGS (5000 retail,
            5100 consumables).
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {items.length > 0 ? (
            <Button asChild>
              <Link href="/inventory/stocktake?action=count" scroll={false}>
                <Plus className="h-4 w-4" /> Count stock
              </Link>
            </Button>
          ) : (
            <Button type="button" disabled title="No stock items yet. Add retail products or salon consumables first.">
              <Plus className="h-4 w-4" /> Count stock
            </Button>
          )}
          <Button asChild variant="outline" size="sm">
            <Link href="/inventory/expiry">Expiry &amp; batches</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/inventory">Inventory</Link>
          </Button>
        </div>
      </div>

      {created && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> Stocktake {created} posted. Stock quantities
          and value differences are updated.
        </div>
      )}

      <RegisterFilterCard
        action="/inventory/stocktake"
        dateFilter={dateFilter}
        activeFilterCount={activeFilterCount}
        resultCount={stocktakes.length}
        resultLabel="stocktakes"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: q,
            placeholder: "Stocktake no., note or staff",
            maxLength: REGISTER_SEARCH_MAX,
          },
        ]}
      />

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Recent stocktakes</CardTitle>
            <Badge variant="secondary">{stocktakes.length}</Badge>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {stocktakes.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-muted-foreground">
              {activeFilterCount > 0 ? (
                <>
                  No stocktakes match these filters.{" "}
                  <Link href="/inventory/stocktake" className="font-medium text-primary hover:underline">
                    Clear filters
                  </Link>
                </>
              ) : dateFilter.isDefault ? (
                "No stocktakes in the current fiscal year. Change the BS date range, month or quarter."
              ) : (
                "No stocktake posted yet."
              )}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Stocktake</th>
                    <th className="px-3 py-1.5 font-medium">Date</th>
                    <th className="px-3 py-1.5 text-right font-medium">Items</th>
                    <th className="px-3 py-1.5 text-right font-medium">Adjusted</th>
                    <th className="px-3 py-1.5 text-right font-medium">Value difference</th>
                    <th className="px-3 py-1.5 font-medium">Voucher</th>
                    <th className="px-3 py-1.5 font-medium">By</th>
                  </tr>
                </thead>
                <tbody>
                  {stocktakes.map((s) => {
                    const adjusted = s.lines.filter((l) => l.diffQtyMilli !== 0);
                    const value = s.lines.reduce((sum, l) => sum + l.valuePaisa, 0);
                    return (
                      <tr key={s.id} className="border-t last:border-b-0">
                        <td className="px-3 py-1.5 font-mono text-xs font-semibold">{s.stocktakeNo}</td>
                        <td className="whitespace-nowrap px-3 py-1.5 text-xs">
                          {formatBsReadable(s.bsDate)} BS
                          <span className="block text-[11px] text-muted-foreground">
                            {formatAdReadable(s.adDate)}
                          </span>
                          {s.note ? (
                            <span className="block text-[11px] text-muted-foreground">{s.note}</span>
                          ) : null}
                        </td>
                        <td className="px-3 py-1.5 text-right text-xs">{s.lines.length}</td>
                        <td className="px-3 py-1.5 text-right text-xs">{adjusted.length}</td>
                        <td className="px-3 py-1.5 text-right font-mono text-xs">
                          {value === 0 ? formatNPR(0) : `${value > 0 ? "+" : "-"}${formatNPR(Math.abs(value))}`}
                        </td>
                        <td className="px-3 py-1.5 font-mono text-xs">{s.voucher?.voucherNo ?? "—"}</td>
                        <td className="px-3 py-1.5 text-xs">{s.createdBy.name}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {stocktakes.length > 0 && stocktakes[0].lines.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Last stocktake lines ({stocktakes[0].stocktakeNo})</CardTitle>
            <CardDescription>Counted versus system quantities and value effect.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Item</th>
                    <th className="px-3 py-1.5 text-right font-medium">System</th>
                    <th className="px-3 py-1.5 text-right font-medium">Counted</th>
                    <th className="px-3 py-1.5 text-right font-medium">Difference</th>
                    <th className="px-3 py-1.5 text-right font-medium">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {stocktakes[0].lines.map((l) => (
                    <tr key={l.id} className="border-t last:border-b-0">
                      <td className="px-3 py-1.5 text-xs font-medium">
                        {l.itemName}
                        {l.batchNo ? (
                          <span className="block text-[11px] font-normal text-muted-foreground">
                            Batch {l.batchNo}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">
                        {formatQtyFromMilli(l.systemQtyMilli)} {l.unit}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">
                        {formatQtyFromMilli(l.countedQtyMilli)} {l.unit}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">
                        {l.diffQtyMilli === 0
                          ? "0"
                          : `${l.diffQtyMilli > 0 ? "+" : "-"}${formatQtyFromMilli(Math.abs(l.diffQtyMilli))} ${l.unit}`}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">
                        {l.valuePaisa === 0
                          ? formatNPR(0)
                          : `${l.valuePaisa > 0 ? "+" : "-"}${formatNPR(Math.abs(l.valuePaisa))}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {action === "count" && (
        <QuickActionDialog
          title="Count stock"
          description="Counted quantity becomes the new stock on hand. Items left blank are not changed."
          closeHref="/inventory/stocktake"
          className="max-w-3xl"
        >
          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No stock items yet. Add retail products or salon consumables first.
            </p>
          ) : (
            <StocktakeForm items={items} />
          )}
        </QuickActionDialog>
      )}
    </div>
  );
}
