"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { saveItemAction } from "./actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SubmitButton } from "@/components/ui/submit-button";
import { CheckboxField, Field, FormError } from "@/components/form-field";
import { useFormValues } from "@/lib/use-form-values";
import type { ActionState } from "@/lib/forms";
import { paisaToInput } from "@/lib/money";
import { formatQtyFromMilli } from "@/lib/quantity";
import { ITEM_KINDS, ITEM_KIND_LABELS, tracksStock } from "@/lib/items";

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
  notes: string | null;
  active: boolean;
};

export function ItemForm({ item }: { item: ItemFormValues | null }) {
  const [state, formAction] = useActionState<ActionState, FormData>(saveItemAction, {});
  const initialKind = ITEM_KINDS.includes(item?.kind as (typeof ITEM_KINDS)[number])
    ? (item!.kind as (typeof ITEM_KINDS)[number])
    : "SERVICE";
  const [kind, setKind] = useState<string>(initialKind);
  const [active, setActive] = useState(item?.active ?? true);
  const { field } = useFormValues({
    name: item?.name ?? "",
    sku: item?.sku ?? "",
    barcode: item?.barcode ?? "",
    unit: item?.unit ?? (initialKind === "SERVICE" ? "service" : "pcs"),
    salePrice: item ? paisaToInput(item.salePricePaisa) : "",
    purchasePrice: item ? paisaToInput(item.purchasePricePaisa) : "",
    reorderLevel: item && item.reorderLevelMilli > 0 ? formatQtyFromMilli(item.reorderLevelMilli) : "",
    notes: item?.notes ?? "",
  });
  const stock = tracksStock(kind);

  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="id" value={item?.id ?? ""} />

      <Field
        label="Item kind"
        hint={
          kind === "SERVICE"
            ? "Service: no stock is kept or deducted."
            : kind === "RETAIL_PRODUCT"
              ? "Retail product: stock tracked with weighted average cost."
              : "Salon consumable: stock tracked, used in services or salon work."
        }
      >
        <Select name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>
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

      <Field label="SKU / item code" hint="Optional. Must be unique.">
        <Input {...field("sku")} placeholder="e.g. SRV-001" maxLength={60} />
      </Field>
      <Field label="Barcode" hint="Optional. Must be unique.">
        <Input {...field("barcode")} placeholder="Scan or type barcode" maxLength={60} />
      </Field>

      <Field label="Unit" hint="e.g. service, pcs, ml, g, bottle">
        <Input {...field("unit")} maxLength={20} required />
      </Field>
      <Field label="Sale price (Rs.)">
        <Input {...field("salePrice")} inputMode="decimal" placeholder="0.00" />
      </Field>

      <Field
        label="Purchase cost (Rs.)"
        hint="Starting cost per unit. Purchases update the weighted average cost in Phase 3."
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
