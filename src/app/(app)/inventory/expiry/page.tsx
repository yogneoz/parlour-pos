import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, CalendarClock, PackageCheck, Plus } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { adToBs, formatAdReadable, formatBsReadable, nepalToday } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { formatQtyFromMilli } from "@/lib/quantity";
import { qtyValuePaisa } from "@/lib/accounting/inventory";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { QuickActionDialog } from "@/components/ui/quick-action-dialog";
import { RegisterFilterCard } from "@/components/register-filter-card";
import {
  REGISTER_SEARCH_MAX,
  filterOption,
  filterText,
  type FilterParam,
} from "@/lib/register-filters";
import { AddBatchForm, WriteOffBatchButton } from "./expiry-forms";

export const metadata: Metadata = { title: "Expiry & Batches" };

const DAY_MS = 24 * 60 * 60 * 1000;
const EXPIRY_STATUSES = ["EXPIRED", "SOON", "OK", "NO_EXPIRY"] as const;
const STATUS_OPTIONS = [
  { value: "", label: "All expiry states" },
  { value: "EXPIRED", label: "Expired" },
  { value: "SOON", label: "Expiring soon" },
  { value: "OK", label: "OK" },
  { value: "NO_EXPIRY", label: "No expiry" },
];

export default async function ExpiryPage({
  searchParams,
}: {
  searchParams: Promise<{
    action?: string;
    q?: FilterParam;
    status?: FilterParam;
  }>;
}) {
  await requirePermission("stock.expiry");
  const params = await searchParams;
  const { action } = params;
  const q = filterText(params.q);
  const expiryStatus = filterOption(params.status, EXPIRY_STATUSES);
  const needle = q.toLowerCase();

  const [batches, items] = await Promise.all([
    prisma.itemBatch.findMany({
      where: { remainingQtyMilli: { gt: 0 } },
      include: {
        item: {
          select: {
            name: true,
            sku: true,
            unit: true,
            kind: true,
            avgCostPaisa: true,
            stockQtyMilli: true,
          },
        },
      },
      orderBy: [{ createdAt: "asc" }],
    }),
    prisma.item.findMany({
      where: { active: true, kind: { in: ["RETAIL_PRODUCT", "SALON_CONSUMABLE"] } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, sku: true, unit: true, stockQtyMilli: true },
    }),
  ]);

  const batchedByItem = new Map<string, number>();
  for (const b of batches) {
    batchedByItem.set(b.itemId, (batchedByItem.get(b.itemId) ?? 0) + b.remainingQtyMilli);
  }
  const addableItems = items
    .map((it) => ({
      ...it,
      unbatchedQtyMilli: Math.max(0, it.stockQtyMilli - (batchedByItem.get(it.id) ?? 0)),
    }))
    .filter((it) => it.unbatchedQtyMilli > 0);

  const sorted = [...batches].sort((a, b) => {
    if (a.expiryDate && b.expiryDate) return a.expiryDate.getTime() - b.expiryDate.getTime();
    if (a.expiryDate) return -1;
    if (b.expiryDate) return 1;
    return a.createdAt.getTime() - b.createdAt.getTime();
  });
  const today = nepalToday();
  const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());

  const rows = sorted.map((b) => {
    const valuePaisa = (() => {
      try {
        return qtyValuePaisa(b.remainingQtyMilli, b.item.avgCostPaisa);
      } catch {
        return 0;
      }
    })();
    let status: "EXPIRED" | "SOON" | "OK" | "NO_EXPIRY" = "NO_EXPIRY";
    let daysLeft: number | null = null;
    if (b.expiryDate) {
      const expiry = b.expiryDate;
      daysLeft = Math.ceil((expiry.getTime() - todayStart.getTime()) / DAY_MS);
      if (daysLeft < 0) status = "EXPIRED";
      else if (daysLeft <= 30) status = "SOON";
      else status = "OK";
    }
    return { batch: b, valuePaisa, status, daysLeft };
  });

  const expiredCount = rows.filter((r) => r.status === "EXPIRED").length;
  const soonCount = rows.filter((r) => r.status === "SOON").length;
  const totalValue = rows.reduce((s, r) => s + r.valuePaisa, 0);
  const activeFilterCount = [q, expiryStatus].filter(Boolean).length;
  const visibleRows = rows.filter((r) => {
    if (expiryStatus && r.status !== expiryStatus) return false;
    if (!needle) return true;
    return [r.batch.item.name, r.batch.item.sku ?? "", r.batch.batchNo, r.batch.note ?? ""].some(
      (text) => text.toLowerCase().includes(needle),
    );
  });

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Expiry &amp; Batches</h1>
          <p className="max-w-3xl text-sm text-muted-foreground">
            Batches and expiry dates are saved from purchase lines, opening stock (or added
            manually). Sales and stock issues consume batches first-expiry-first-out. Returns and
            reversals put stock back into the original batches. Write off expired stock before it
            becomes waste.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {addableItems.length > 0 ? (
            <Button asChild>
              <Link href="/inventory/expiry?action=batch" scroll={false}>
                <Plus className="h-4 w-4" /> Add batch
              </Link>
            </Button>
          ) : (
            <Button type="button" disabled title="No unbatched stock needs a batch label right now.">
              <Plus className="h-4 w-4" /> Add batch
            </Button>
          )}
          <Button asChild variant="outline" size="sm">
            <Link href="/inventory/labels?type=batch">Print batch tags</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/inventory/stocktake">Stocktake</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/inventory">Inventory</Link>
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <p className="flex items-center gap-1 text-xs uppercase tracking-wide text-muted-foreground">
              <AlertTriangle className="h-3.5 w-3.5" /> Expired batches
            </p>
            <p className="text-2xl font-bold">{expiredCount}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="flex items-center gap-1 text-xs uppercase tracking-wide text-muted-foreground">
              <CalendarClock className="h-3.5 w-3.5" /> Expiring in 30 days
            </p>
            <p className="text-2xl font-bold">{soonCount}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="flex items-center gap-1 text-xs uppercase tracking-wide text-muted-foreground">
              <PackageCheck className="h-3.5 w-3.5" /> Open batch value
            </p>
            <p className="text-2xl font-bold">{formatNPR(totalValue)}</p>
          </CardContent>
        </Card>
      </div>

      <RegisterFilterCard
        action="/inventory/expiry"
        activeFilterCount={activeFilterCount}
        resultCount={visibleRows.length}
        resultLabel="open batches"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: q,
            placeholder: "Item, SKU, batch no. or note",
            maxLength: REGISTER_SEARCH_MAX,
          },
          {
            kind: "select",
            name: "status",
            label: "Expiry state",
            value: expiryStatus,
            options: STATUS_OPTIONS,
          },
        ]}
      />

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Open batches</CardTitle>
            <Badge variant="secondary">{visibleRows.length}</Badge>
          </div>
          <CardDescription>
            Sorted by expiry date, earliest first. Write off removes only the selected batch from
            stock at weighted average cost and posts an EXPIRED stock adjustment.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {visibleRows.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-muted-foreground">
              {activeFilterCount > 0 ? (
                <>
                  No open batches match these filters.{" "}
                  <Link href="/inventory/expiry" className="font-medium text-primary hover:underline">
                    Clear filters
                  </Link>
                </>
              ) : (
                "No open batches yet. Record a purchase with a batch number or expiry date, or use Add batch above."
              )}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Item</th>
                    <th className="px-3 py-1.5 font-medium">Batch</th>
                    <th className="px-3 py-1.5 font-medium">Expiry</th>
                    <th className="px-3 py-1.5 text-right font-medium">Remaining</th>
                    <th className="px-3 py-1.5 text-right font-medium">Value</th>
                    <th className="px-3 py-1.5 font-medium">Status</th>
                    <th className="px-3 py-1.5 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map(({ batch: b, valuePaisa, status, daysLeft }) => (
                    <tr key={b.id} className="border-t last:border-b-0">
                      <td className="px-3 py-1.5 text-xs font-medium">
                        {b.item.name}
                        {b.item.sku && (
                          <span className="block font-mono text-[11px] font-normal text-muted-foreground">
                            {b.item.sku}
                          </span>
                        )}
                        <span className="block text-[11px] font-normal text-muted-foreground">
                          In stock {formatQtyFromMilli(b.item.stockQtyMilli)} {b.item.unit}
                        </span>
                      </td>
                      <td className="px-3 py-1.5 font-mono text-xs">{b.batchNo || "—"}</td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-xs">
                        {b.expiryDate ? (
                          <>
                            {formatAdReadable(b.expiryDate)}
                            <span className="block text-[11px] text-muted-foreground">
                              {formatBsReadable(b.expiryBsDate || adToBs(b.expiryDate))} BS
                              {daysLeft !== null &&
                                (daysLeft < 0
                                  ? ` · ${Math.abs(daysLeft)} day(s) overdue`
                                  : ` · ${daysLeft} day(s) left`)}
                            </span>
                          </>
                        ) : (
                          <span className="text-muted-foreground">No expiry</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono text-xs">
                        {formatQtyFromMilli(b.remainingQtyMilli)} {b.item.unit}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">{formatNPR(valuePaisa)}</td>
                      <td className="px-3 py-1.5">
                        {status === "EXPIRED" ? (
                          <Badge variant="destructive">Expired</Badge>
                        ) : status === "SOON" ? (
                          <Badge variant="warning">Expiring soon</Badge>
                        ) : status === "OK" ? (
                          <Badge variant="success">OK</Badge>
                        ) : (
                          <Badge variant="muted">No expiry</Badge>
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <div className="flex flex-col items-end gap-1">
                          <Button asChild variant="ghost" size="sm">
                            <Link href={`/inventory/labels?type=batch&batchId=${b.id}`}>Tag</Link>
                          </Button>
                          <WriteOffBatchButton
                            batchId={b.id}
                            label={`${formatQtyFromMilli(b.remainingQtyMilli)} ${b.item.unit} of ${b.item.name}${b.batchNo ? ` (batch ${b.batchNo})` : ""}`}
                            disabled={b.item.stockQtyMilli < b.remainingQtyMilli || b.item.avgCostPaisa <= 0}
                          />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {action === "batch" && (
        <QuickActionDialog
          title="Add a batch manually"
          description="For stock that is already in inventory but has no batch label yet. Item stock is not changed; only the batch record is created."
          closeHref="/inventory/expiry"
        >
          {addableItems.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No unbatched stock needs a batch label right now. Add a purchase or opening stock with
              batch details, or check the open batches above.
            </p>
          ) : (
            <AddBatchForm items={addableItems} />
          )}
        </QuickActionDialog>
      )}
    </div>
  );
}
