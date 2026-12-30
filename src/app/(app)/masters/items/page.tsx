import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, Package, Pencil, Plus } from "lucide-react";
import { requireUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { adToBs, formatBsReadable, formatNepalDateTime } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { formatQtyFromMilli } from "@/lib/quantity";
import { ITEM_KIND_LABELS, ITEM_KINDS, tracksStock, type ItemKind } from "@/lib/items";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { cn } from "@/lib/utils";
import { ItemForm } from "./item-form";

export const metadata: Metadata = { title: "Items" };

const KIND_BADGE: Record<string, string> = {
  SERVICE: "bg-accent text-accent-foreground",
  RETAIL_PRODUCT: "bg-primary/10 text-primary",
  SALON_CONSUMABLE: "bg-secondary text-secondary-foreground",
};

export default async function ItemsPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string; saved?: string; kind?: string; category?: string; q?: string }>;
}) {
  await requireUser();
  const { edit, saved, kind: kindFilter, category: categoryParam, q: searchParam } = await searchParams;

  const items = await prisma.item.findMany({
    orderBy: [{ kind: "asc" }, { name: "asc" }],
    include: {
      category: { select: { id: true, name: true } },
      skuHistory: { orderBy: { changedAt: "desc" } },
    },
  });
  const categories = await prisma.category.findMany({
    orderBy: [{ active: "desc" }, { name: "asc" }],
    select: { id: true, name: true, active: true },
  });
  const editingNew = edit === "new";
  const editing = edit && !editingNew ? items.find((i) => i.id === edit) : undefined;
  const [consumableOptions, linkedConsumables, priceHistory] = await Promise.all([
    prisma.item.findMany({
      where: { kind: "SALON_CONSUMABLE" },
      orderBy: [{ active: "desc" }, { name: "asc" }],
      select: { id: true, name: true, unit: true, active: true },
    }),
    editing && editing.kind === "SERVICE"
      ? prisma.serviceConsumable.findMany({
          where: { serviceItemId: editing.id },
          orderBy: { createdAt: "asc" },
          select: { consumableItemId: true, defaultQtyMilli: true },
        })
      : Promise.resolve([]),
    editing
      ? prisma.itemPriceHistory.findMany({
          where: { itemId: editing.id },
          orderBy: { changedAt: "desc" },
          take: 10,
          include: { changedBy: { select: { name: true } } },
        })
      : Promise.resolve([]),
  ]);
  const showForm = editingNew || Boolean(editing);
  const activeFilter = ITEM_KINDS.includes(kindFilter as ItemKind) ? (kindFilter as ItemKind) : null;
  const categoryFilter = (categoryParam ?? "").trim();
  const categoryKnown =
    categoryFilter === "none" || categories.some((c) => c.id === categoryFilter);
  const activeCategory = categoryKnown ? categoryFilter : "";
  const searchQuery = (searchParam ?? "").trim().toLowerCase();
  const visible = items.filter(
    (i) =>
      (!activeFilter || i.kind === activeFilter) &&
      (!activeCategory ||
        (activeCategory === "none" ? i.categoryId === null : i.categoryId === activeCategory)) &&
      (!searchQuery ||
        [
          i.name,
          i.sku ?? "",
          i.barcode ?? "",
          i.supplierItemCode ?? "",
          i.category?.name ?? "",
          ...i.skuHistory.map((h) => h.sku),
        ].some((t) => t.toLowerCase().includes(searchQuery))),
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">Items &amp; Services</h1>
          <p className="text-sm text-muted-foreground">
            Services, retail products and salon consumables with SKU/barcode, price and reorder level.
          </p>
        </div>
        {!showForm && (
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link href="/inventory/labels">Print labels</Link>
            </Button>
            <Button asChild>
              <Link href="/masters/items?edit=new">
                <Plus className="h-4 w-4" />
                Add item
              </Link>
            </Button>
          </div>
        )}
      </div>

      {saved && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" />
          Item saved.
        </div>
      )}

      {showForm && (
        <Card id="form">
          <CardHeader>
            <CardTitle>{editing ? `Edit ${editing.name}` : "New item"}</CardTitle>
            <CardDescription>
              Prices are stored in paisa. Salon consumables use a base unit (ml, g or pcs).
              Services can link their usual consumables here; staff record the actual used
              quantity on the POS bill.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ItemForm
              item={
                editing
                  ? {
                      id: editing.id,
                      kind: editing.kind,
                      name: editing.name,
                      sku: editing.sku,
                      barcode: editing.barcode,
                      unit: editing.unit,
                      salePricePaisa: editing.salePricePaisa,
                      purchasePricePaisa: editing.purchasePricePaisa,
                      reorderLevelMilli: editing.reorderLevelMilli,
                      requireBatchExpiry: editing.requireBatchExpiry,
                      shelfLifeDays: editing.shelfLifeDays,
                      supplierItemCode: editing.supplierItemCode,
                      notes: editing.notes,
                      active: editing.active,
                      categoryId: editing.categoryId,
                    }
                  : null
              }
              consumables={consumableOptions}
              categories={categories}
              linkedConsumables={linkedConsumables}
            />
          </CardContent>
        </Card>
      )}

      {editing && editing.skuHistory.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Old SKU codes — {editing.name}</CardTitle>
            <CardDescription>
              Old codes stay searchable on POS and Items, and another item cannot reuse them.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {editing.skuHistory.map((h) => (
              <Badge key={h.id} variant="secondary" className="font-mono">
                {h.sku}
              </Badge>
            ))}
          </CardContent>
        </Card>
      )}

      {editing && priceHistory.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Price history — {editing.name}</CardTitle>
            <CardDescription>
              Last 10 changes to the sale price and purchase cost. Each change is also in the audit
              log.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">When</th>
                    <th className="px-4 py-2 font-medium">Field</th>
                    <th className="px-4 py-2 text-right font-medium">Old</th>
                    <th className="px-4 py-2 text-right font-medium">New</th>
                    <th className="hidden px-4 py-2 font-medium sm:table-cell">Changed by</th>
                  </tr>
                </thead>
                <tbody>
                  {priceHistory.map((h) => (
                    <tr key={h.id} className="border-t last:border-b-0">
                      <td className="whitespace-nowrap px-4 py-2 text-xs">
                        {formatNepalDateTime(h.changedAt)}
                        <span className="block text-[11px] text-muted-foreground">
                          {formatBsReadable(h.changedBsDate || adToBs(h.changedAt))} BS
                        </span>
                      </td>
                      <td className="px-4 py-2 text-xs">{h.field === "SALE" ? "Sale price" : "Purchase cost"}</td>
                      <td className="px-4 py-2 text-right font-mono text-xs">{formatNPR(h.oldPaisa)}</td>
                      <td className="px-4 py-2 text-right font-mono text-xs font-semibold">{formatNPR(h.newPaisa)}</td>
                      <td className="hidden px-4 py-2 text-xs sm:table-cell">{h.changedBy?.name ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <form method="get" action="/masters/items" className="flex items-center gap-2">
          {activeFilter && <input type="hidden" name="kind" value={activeFilter} />}
          {activeCategory && <input type="hidden" name="category" value={activeCategory} />}
          <label htmlFor="item-search" className="sr-only">
            Search items
          </label>
          <input
            id="item-search"
            name="q"
            defaultValue={searchQuery}
            placeholder="Search name, SKU, old SKU, supplier code..."
            className="h-8 w-64 rounded-md border border-input bg-card px-2 text-xs shadow-sm"
          />
          <Button type="submit" variant="outline" size="sm">
            Search
          </Button>
          {searchQuery && (
            <Link href="/masters/items" className="text-xs text-primary hover:underline">
              Clear
            </Link>
          )}
        </form>
        <Button asChild variant={activeFilter === null ? "default" : "outline"} size="sm">
          <Link href={activeCategory ? `/masters/items?category=${activeCategory}` : "/masters/items"}>
            All ({items.length})
          </Link>
        </Button>
        {ITEM_KINDS.map((k) => (
          <Button key={k} asChild variant={activeFilter === k ? "default" : "outline"} size="sm">
            <Link
              href={`/masters/items?kind=${k}${activeCategory ? `&category=${activeCategory}` : ""}`}
            >
              {ITEM_KIND_LABELS[k]} ({items.filter((i) => i.kind === k).length})
            </Link>
          </Button>
        ))}
        {categories.length > 0 && (
          <form method="get" action="/masters/items" className="ml-auto flex items-center gap-2">
            {activeFilter && <input type="hidden" name="kind" value={activeFilter} />}
            <label htmlFor="category-filter" className="text-xs text-muted-foreground">
              Category
            </label>
            <SearchableSelect
              id="category-filter"
              name="category"
              defaultValue={activeCategory}
              options={[
                { value: "", label: "All categories" },
                { value: "none", label: "Uncategorised" },
                ...categories.map((c) => ({
                  value: c.id,
                  label: `${c.name}${c.active ? "" : " (inactive)"}`,
                  keywords: c.name,
                })),
              ]}
              placeholder="All categories"
              searchPlaceholder="Search category..."
              size="sm"
              className="w-56"
            />
            <Button type="submit" variant="outline" size="sm">
              Filter
            </Button>
          </form>
        )}
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Item list</CardTitle>
            <Badge variant="secondary">{visible.length}</Badge>
          </div>
          <CardDescription>Stock quantities and weighted average cost are managed from Phase 3.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {visible.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
              <Package className="h-8 w-8 text-muted-foreground/50" />
              No items here yet. Add a service, a retail product or a salon consumable.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Kind</th>
                    <th className="px-4 py-2 font-medium">Item</th>
                    <th className="hidden px-4 py-2 font-medium md:table-cell">Category</th>
                    <th className="hidden px-4 py-2 font-medium lg:table-cell">SKU / Barcode</th>
                    <th className="px-4 py-2 font-medium">Unit</th>
                    <th className="px-4 py-2 text-right font-medium">Sale price</th>
                    <th className="hidden px-4 py-2 text-right font-medium sm:table-cell">Cost</th>
                    <th className="hidden px-4 py-2 text-right font-medium sm:table-cell">Reorder</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((i) => (
                    <tr key={i.id} className="border-t last:border-b-0">
                      <td className="px-4 py-2">
                        <span
                          className={cn(
                            "inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium",
                            KIND_BADGE[i.kind] ?? "bg-muted",
                          )}
                        >
                          {ITEM_KIND_LABELS[i.kind as ItemKind] ?? i.kind}
                        </span>
                      </td>
                      <td className="px-4 py-2 font-medium">
                        {i.name}
                        {i.requireBatchExpiry && (
                          <Badge variant="warning" className="ml-2 align-middle">
                            Batch + expiry required
                          </Badge>
                        )}
                        {i.shelfLifeDays ? (
                          <span className="block text-[11px] font-normal text-muted-foreground">
                            Shelf life {i.shelfLifeDays} days
                          </span>
                        ) : null}
                      </td>
                      <td className="hidden px-4 py-2 text-xs md:table-cell">{i.category?.name ?? "—"}</td>
                      <td className="hidden px-4 py-2 font-mono text-xs text-muted-foreground lg:table-cell">
                        {[i.sku, i.barcode].filter(Boolean).join(" · ") || "—"}
                        {i.supplierItemCode && (
                          <span className="block font-sans text-[11px]">
                            Supplier code: {i.supplierItemCode}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-xs">{i.unit}</td>
                      <td className="px-4 py-2 text-right font-mono text-xs">{formatNPR(i.salePricePaisa)}</td>
                      <td className="hidden px-4 py-2 text-right font-mono text-xs sm:table-cell">
                        {formatNPR(i.purchasePricePaisa)}
                      </td>
                      <td className="hidden px-4 py-2 text-right font-mono text-xs sm:table-cell">
                        {tracksStock(i.kind) && i.reorderLevelMilli > 0
                          ? `${formatQtyFromMilli(i.reorderLevelMilli)} ${i.unit}`
                          : "—"}
                      </td>
                      <td className="px-4 py-2">
                        <Badge variant={i.active ? "success" : "muted"}>
                          {i.active ? "Active" : "Inactive"}
                        </Badge>
                      </td>
                      <td className="px-4 py-2 text-right">
                        <div className="flex items-center justify-end gap-1">
                          {tracksStock(i.kind) && (
                            <Button asChild variant="ghost" size="sm">
                              <Link href={`/inventory/labels?type=item&itemId=${i.id}`}>
                                Label
                              </Link>
                            </Button>
                          )}
                          <Button asChild variant="ghost" size="sm">
                            <Link href={`/masters/items?edit=${i.id}#form`}>
                              <Pencil className="h-3.5 w-3.5" />
                              Edit
                            </Link>
                          </Button>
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
    </div>
  );
}
