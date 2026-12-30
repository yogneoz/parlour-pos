"use client";

import { useActionState, useState } from "react";
import { adjustStockAction } from "./actions";
import { Field, FormError } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { formatNPR } from "@/lib/money";
import { formatQtyFromMilli, parseQtyToMilli } from "@/lib/quantity";
import { qtyValuePaisa } from "@/lib/accounting/inventory";
import { ADJUSTMENT_TYPES, ADJUSTMENT_TYPE_LABELS } from "@/lib/stock";

type StockItem = {
  id: string;
  name: string;
  sku: string | null;
  unit: string;
  kind: string;
  stockQtyMilli: number;
  stockValuePaisa: number;
  avgCostPaisa: number;
};

export function AdjustStockForm({ items, defaultItemId }: { items: StockItem[]; defaultItemId?: string }) {
  const [state, formAction] = useActionState<ActionState, FormData>(adjustStockAction, {});
  const initial = items.find((i) => i.id === defaultItemId) ?? null;
  const [itemId, setItemId] = useState(initial?.id ?? "");
  const [type, setType] = useState("INTERNAL_USE");
  const [qty, setQty] = useState("");
  const [note, setNote] = useState("");

  const selected = items.find((i) => i.id === itemId) ?? null;

  let qtyMilli: number | null = null;
  try {
    const q = parseQtyToMilli(qty);
    if (q > 0) qtyMilli = q;
  } catch {
    qtyMilli = null;
  }
  let valuePaisa = 0;
  let tooMuch = false;
  if (selected && qtyMilli) {
    tooMuch = qtyMilli > selected.stockQtyMilli;
    try {
      valuePaisa =
        !tooMuch && qtyMilli === selected.stockQtyMilli && selected.stockValuePaisa > 0
          ? selected.stockValuePaisa
          : qtyValuePaisa(qtyMilli, selected.avgCostPaisa);
    } catch {
      valuePaisa = 0;
    }
  }
  const noCost = selected !== null && selected.avgCostPaisa <= 0;

  return (
    <form action={formAction} className="space-y-4">
      <Field label="Item">
        <Select name="itemId" value={itemId} onChange={(e) => setItemId(e.target.value)} required>
          <option value="">Choose product / consumable...</option>
          {items.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
              {i.sku ? ` · ${i.sku}` : ""} — stock {formatQtyFromMilli(i.stockQtyMilli)}{" "}
              {i.unit}
            </option>
          ))}
        </Select>
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Reason">
          <Select name="type" value={type} onChange={(e) => setType(e.target.value)}>
            {ADJUSTMENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {ADJUSTMENT_TYPE_LABELS[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={`Quantity (${selected?.unit ?? "unit"})`}
          hint={selected ? `In stock ${formatQtyFromMilli(selected.stockQtyMilli)} ${selected.unit}` : undefined}
        >
          <Input
            name="qty"
            value={qty}
            onChange={(e) => setQty(e.target.value.replace(/[^\d.]/g, ""))}
            inputMode="decimal"
            placeholder="0"
            required
          />
        </Field>
      </div>

      {selected && (
        <div className="space-y-1 rounded-lg border bg-muted/40 p-3 text-sm">
          <div className="flex justify-between">
            <span className="text-muted-foreground">Average cost</span>
            <span className="font-mono">{formatNPR(selected.avgCostPaisa)} / {selected.unit}</span>
          </div>
          <div className="flex justify-between border-t pt-1">
            <span className="text-muted-foreground">Stock value removed</span>
            <span className="font-mono font-semibold">{formatNPR(valuePaisa)}</span>
          </div>
          {tooMuch && (
            <p className="text-xs font-medium text-destructive">
              Quantity is more than the stock on hand ({formatQtyFromMilli(selected.stockQtyMilli)} {selected.unit}).
            </p>
          )}
          {noCost && (
            <p className="text-xs font-medium text-amber-700">
              This item has no purchase cost yet. Record a purchase before adjusting stock.
            </p>
          )}
        </div>
      )}

      <Field label="Note">
        <Input
          name="note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={200}
          placeholder="Optional, e.g. used for a client, damaged bottle"
        />
      </Field>

      <p className="rounded-md bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        Posts a stock adjustment voucher: Dr Direct Salon Consumables Used (5100) or COGS - Retail
        Products (5000), Cr Inventory Asset at weighted average cost.
      </p>

      <FormError error={state.error} />
      <SubmitButton
        disabled={!selected || qtyMilli === null || tooMuch || noCost}
        pendingText="Posting adjustment..."
      >
        Post stock adjustment
      </SubmitButton>
    </form>
  );
}
