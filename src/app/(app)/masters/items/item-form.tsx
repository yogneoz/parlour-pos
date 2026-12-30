"use client";

import { useActionState, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Plus, X } from "lucide-react";
import { saveItemAction } from "./actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SubmitButton } from "@/components/ui/submit-button";
import { CheckboxField, Field, FormError } from "@/components/form-field";
import { useFormValues } from "@/lib/use-form-values";
import type { ActionState } from "@/lib/forms";
import { paisaToInput } from "@/lib/money";
import { formatQtyFromMilli } from "@/lib/quantity";
import {
  BASE_UNITS,
  BASE_UNIT_LABELS,
  isBaseUnit,
  ITEM_KINDS,
  ITEM_KIND_LABELS,
  tracksStock,
} from "@/lib/items";

export type ItemFormValues = {
  id: string;
  kind: string;
  name: string;
  sku: string | null;
  barcode: string | null;
  unit: string;
  salePricePaisa: number;
  purchasePricePaisa: number;
  reorderLevelMilli: number;
  requireBatchExpiry: boolean;
  shelfLifeDays: number | null;
  supplierItemCode: string | null;
  notes: string | null;
  active: boolean;
  categoryId: string | null;
};

export type ItemCategoryOption = {
  id: string;
  name: string;
  active: boolean;
};

export type ItemConsumableOption = {
  id: string;
  name: string;
  unit: string;
  active: boolean;
};

export type ItemServiceLinkValue = {
  consumableItemId: string;
  defaultQtyMilli: number;
};

type LinkRow = { key: number; consumableItemId: string; qty: string };

export function ItemForm({
  item,
  consumables,
  categories,
  linkedConsumables = [],
}: {
  item: ItemFormValues | null;
  consumables: ItemConsumableOption[];
  categories: ItemCategoryOption[];
  linkedConsumables?: ItemServiceLinkValue[];
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(saveItemAction, {});
  const initialKind = ITEM_KINDS.includes(item?.kind as (typeof ITEM_KINDS)[number])
    ? (item!.kind as (typeof ITEM_KINDS)[number])
    : "SERVICE";
  const [kind, setKind] = useState<string>(initialKind);
  const [active, setActive] = useState(item?.active ?? true);
  const [requireBatchExpiry, setRequireBatchExpiry] = useState(
    item?.requireBatchExpiry ?? false,
  );
  const [links, setLinks] = useState<LinkRow[]>(() =>
    linkedConsumables.map((link, index) => ({
      key: index + 1,
      consumableItemId: link.consumableItemId,
      qty: link.defaultQtyMilli > 0 ? formatQtyFromMilli(link.defaultQtyMilli) : "",
    })),
  );
  const linkKeyRef = useRef(linkedConsumables.length + 1);
  const { values, setValues, field } = useFormValues({
    name: item?.name ?? "",
    sku: item?.sku ?? "",
    barcode: item?.barcode ?? "",
    unit: item?.unit ?? (initialKind === "SERVICE" ? "service" : "pcs"),
    salePrice: item ? paisaToInput(item.salePricePaisa) : "",
    purchasePrice: item ? paisaToInput(item.purchasePricePaisa) : "",
    reorderLevel: item && item.reorderLevelMilli > 0 ? formatQtyFromMilli(item.reorderLevelMilli) : "",
    shelfLifeDays: item?.shelfLifeDays ? String(item.shelfLifeDays) : "",
    supplierItemCode: item?.supplierItemCode ?? "",
    notes: item?.notes ?? "",
    categoryId: item?.categoryId ?? "",
  });
  const stock = tracksStock(kind);

  const consumableById = useMemo(
    () => new Map(consumables.map((c) => [c.id, c])),
    [consumables],
  );
  const usedIds = new Set(links.map((l) => l.consumableItemId).filter(Boolean));
  const canAddLink = consumables.some((c) => !usedIds.has(c.id));

  const changeKind = (nextKind: string) => {
    setKind(nextKind);
    setValues((v) => {
      if (nextKind === "SALON_CONSUMABLE") {
        return isBaseUnit(v.unit) ? v : { ...v, unit: "ml" };
      }
      if (isBaseUnit(v.unit)) {
        return { ...v, unit: nextKind === "SERVICE" ? "service" : "pcs" };
      }
      return v;
    });
  };

  const addLink = () => {
    const next = consumables.find((c) => !usedIds.has(c.id));
    if (!next) return;
    setLinks((prev) => [
      ...prev,
      { key: linkKeyRef.current++, consumableItemId: next.id, qty: "" },
    ]);
  };

  const updateLink = (key: number, patch: Partial<LinkRow>) =>
    setLinks((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const setLinkQty = (key: number, raw: string) => {
    const clean = raw.replace(/[^\d.]/g, "");
    if (!/^\d*\.?\d{0,3}$/.test(clean) || clean.length > 9) return;
    updateLink(key, { qty: clean });
  };

  const removeLink = (key: number) => setLinks((prev) => prev.filter((l) => l.key !== key));

  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="id" value={item?.id ?? ""} />

      <Field
        label="Item kind"
        hint={
          kind === "SERVICE"
            ? "Service: staff record the consumables used on the POS bill."
            : kind === "RETAIL_PRODUCT"
              ? "Retail product: stock tracked with weighted average cost."
              : "Salon consumable: bought and used in a base unit (ml, g or pcs)."
        }
      >
        <Select name="kind" value={kind} onChange={(e) => changeKind(e.target.value)}>
          {ITEM_KINDS.map((k) => (
            <option key={k} value={k}>
              {ITEM_KIND_LABELS[k]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Item name">
        <Input {...field("name")} placeholder="e.g. Hair Cut / Shampoo 200ml" maxLength={120} required />
      </Field>

      <Field
        label="SKU / item code"
        hint="Leave blank to auto-generate (SRV-, PRD- or CON-). Saved in upper case. Letters, numbers, dash, dot, underscore and slash only."
      >
        <Input {...field("sku")} placeholder="Auto (e.g. PRD-0001)" maxLength={60} />
      </Field>
      <Field label="Barcode" hint="Optional. Must be unique.">
        <Input {...field("barcode")} placeholder="Scan or type barcode" maxLength={60} />
      </Field>
      <Field
        label="Supplier item code"
        hint="Optional. The vendor's own code for this item. Search finds it."
      >
        <Input {...field("supplierItemCode")} placeholder="e.g. SUP-SH-200" maxLength={60} />
      </Field>

      <Field
        label="Category"
        hint={
          categories.length === 0
            ? "No categories yet. Add them in Item Categories."
            : "Filters Quick pick on POS and splits sales in the MIS report."
        }
      >
        <SearchableSelect
          name="categoryId"
          value={values.categoryId}
          onChange={(id) => setValues((v) => ({ ...v, categoryId: id }))}
          options={categories.map((c) => ({
            value: c.id,
            label: `${c.name}${c.active ? "" : " (inactive)"}`,
            keywords: c.name,
          }))}
          placeholder="No category"
          searchPlaceholder="Search category..."
          disabled={categories.length === 0}
        />
      </Field>

      <Field
        label="Unit"
        hint={
          kind === "SALON_CONSUMABLE"
            ? "Base unit. Buy and use this consumable in ml, g or pcs."
            : kind === "SERVICE"
              ? "e.g. service"
              : "e.g. pcs, bottle"
        }
      >
        {kind === "SALON_CONSUMABLE" ? (
          <Select {...field("unit")}>
            {BASE_UNITS.map((u) => (
              <option key={u} value={u}>
                {BASE_UNIT_LABELS[u]}
              </option>
            ))}
          </Select>
        ) : (
          <Input {...field("unit")} maxLength={20} required />
        )}
      </Field>
      <Field
        label="Sale price (Rs.)"
        hint={kind === "SALON_CONSUMABLE" ? "Consumables are not sold at the counter; keep 0." : undefined}
      >
        <Input {...field("salePrice")} inputMode="decimal" placeholder="0.00" />
      </Field>

      <Field
        label="Purchase cost (Rs.)"
        hint={
          kind === "SALON_CONSUMABLE"
            ? `Cost per ${values.unit || "base unit"}. Purchases update the weighted average cost.`
            : "Starting cost per unit. Purchases update the weighted average cost."
        }
      >
        <Input {...field("purchasePrice")} inputMode="decimal" placeholder="0.00" />
      </Field>
      <Field
        label="Reorder alert level"
        hint={stock ? "Alert when stock falls to or below this quantity." : "Not used for services."}
      >
        <Input
          {...field("reorderLevel")}
          inputMode="decimal"
          placeholder="0"
          disabled={!stock}
          className={!stock ? "bg-muted/50" : undefined}
        />
      </Field>

      {stock && (
        <div className="grid gap-4 rounded-lg border bg-muted/20 p-3 sm:col-span-2 sm:grid-cols-2">
          <div className="space-y-2">
            <CheckboxField
              label="Batch and expiry required on purchases"
              name="requireBatchExpiry"
              checked={requireBatchExpiry}
              onChange={setRequireBatchExpiry}
            />
            <p className="text-xs text-muted-foreground">
              Every purchase line for this item must enter a batch number and expiry date.
            </p>
          </div>
          <Field
            label="Shelf life (days)"
            hint="Optional. Purchase entry suggests expiry = purchase date + these days."
          >
            <Input
              {...field("shelfLifeDays")}
              inputMode="numeric"
              placeholder="e.g. 365"
              maxLength={4}
            />
          </Field>
        </div>
      )}

      {kind === "SERVICE" && (
        <div className="space-y-3 rounded-lg border bg-muted/20 p-3 sm:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-medium">Consumables used by this service</p>
              <p className="text-xs text-muted-foreground">
                Optional. Link the consumables this service usually uses. On POS, staff search
                and pick the consumables used.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={addLink}
              disabled={!canAddLink}
            >
              <Plus className="h-3.5 w-3.5" /> Add consumable
            </Button>
          </div>
          {consumables.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No salon consumables exist yet. Add one with the Salon Consumable kind first.
            </p>
          ) : links.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No consumables linked. Staff can still add consumables to this service on the POS
              bill.
            </p>
          ) : (
            <div className="space-y-2">
              {links.map((link) => {
                const selected = consumableById.get(link.consumableItemId);
                return (
                  <div key={link.key} className="flex items-start gap-2">
                    <SearchableSelect
                      value={link.consumableItemId}
                      onChange={(id) => updateLink(link.key, { consumableItemId: id })}
                      options={consumables.map((c) => ({
                        value: c.id,
                        label: `${c.name} (${c.unit})${c.active ? "" : " — inactive"}`,
                        keywords: `${c.name} ${c.unit}`,
                        disabled: c.id !== link.consumableItemId && usedIds.has(c.id),
                      }))}
                      placeholder="Choose consumable — search name"
                      searchPlaceholder="Search consumable..."
                      size="md"
                      className="min-w-0 flex-1"
                      aria-label="Linked consumable"
                    />
                    <div className="flex items-center gap-1.5">
                      <Input
                        value={link.qty}
                        onChange={(e) => setLinkQty(link.key, e.target.value)}
                        inputMode="decimal"
                        placeholder="Default"
                        className="h-9 w-24 text-right text-sm"
                        aria-label={`Default quantity for ${selected?.name ?? "consumable"}`}
                      />
                      <span className="w-7 text-xs text-muted-foreground">
                        {selected?.unit ?? ""}
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-9 w-9"
                      onClick={() => removeLink(link.key)}
                      aria-label={`Remove ${selected?.name ?? "consumable"}`}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Linked consumables show first in the POS consumable search, with the default quantity
            as a hint. They are not added to the bill automatically. Leave the default blank for
            zero. Returning a service restores the same share of the recorded usage.
          </p>
          <input
            type="hidden"
            name="serviceLinks"
            value={JSON.stringify(
              links.map((l) => ({ consumableItemId: l.consumableItemId, qty: l.qty })),
            )}
          />
        </div>
      )}

      <Field label="Notes" className="sm:col-span-2">
        <Textarea {...field("notes")} rows={2} maxLength={500} placeholder="Optional note" />
      </Field>

      <div className="sm:col-span-2">
        <CheckboxField label="Active" name="active" checked={active} onChange={setActive} />
      </div>

      <FormError error={state.error} />

      <div className="flex gap-2 sm:col-span-2">
        <SubmitButton>{item ? "Save changes" : "Add item"}</SubmitButton>
        <Button asChild variant="outline">
          <Link href="/masters/items">Cancel</Link>
        </Button>
      </div>
    </form>
  );
}
