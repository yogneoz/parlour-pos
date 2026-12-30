"use client";

import { useActionState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { addBatchAction, writeOffBatchAction } from "./actions";
import { Field, FormError } from "@/components/form-field";
import { DateInputWithBs } from "@/components/bs-date-hint";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { formatQtyFromMilli } from "@/lib/quantity";

export function WriteOffBatchButton({
  batchId,
  label,
  disabled,
}: {
  batchId: string;
  label: string;
  disabled?: boolean;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(writeOffBatchAction, {});
  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        const ok = window.confirm(`Write off ${label}?\n\nStock goes down and the value posts as an expired stock adjustment.`);
        if (!ok) e.preventDefault();
      }}
      className="flex flex-col items-end gap-1"
    >
      <input type="hidden" name="batchId" value={batchId} />
      <SubmitButton variant="outline" size="sm" disabled={disabled} pendingText="Writing off...">
        <Trash2 className="h-3.5 w-3.5" /> Write off
      </SubmitButton>
      {state.error && <p className="max-w-48 text-right text-[11px] text-destructive">{state.error}</p>}
    </form>
  );
}

export function AddBatchForm({
  items,
}: {
  items: Array<{
    id: string;
    name: string;
    sku: string | null;
    unit: string;
    stockQtyMilli: number;
    unbatchedQtyMilli: number;
  }>;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(addBatchAction, {});
  return (
    <form action={formAction} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
      <Field label="Item" className="lg:col-span-2">
        <SearchableSelect
          name="itemId"
          options={items.map((it) => ({
            value: it.id,
            label: `${it.name}${it.sku ? ` · ${it.sku}` : ""} (${formatQtyFromMilli(it.unbatchedQtyMilli)} ${it.unit} unbatched)`,
            keywords: `${it.name} ${it.sku ?? ""} ${it.unit}`,
          }))}
          placeholder="Choose stock item — search name or SKU"
          searchPlaceholder="Search item name or SKU..."
          required
        />
      </Field>
      <Field label="Batch no. (optional)">
        <Input name="batchNo" maxLength={60} placeholder="e.g. B-104" />
      </Field>
      <Field label="Expiry date (optional)">
        <DateInputWithBs name="expiryDate" type="date" />
      </Field>
      <Field label="Quantity">
        <Input name="qty" inputMode="decimal" placeholder="0" required />
      </Field>
      <div className="flex flex-col gap-2 sm:col-span-2 lg:col-span-5">
        <FormError error={state.error} />
        <div>
          <SubmitButton variant="outline" pendingText="Adding batch...">
            <Plus className="h-4 w-4" /> Add batch
          </SubmitButton>
          <span className="ml-2 text-xs text-muted-foreground">
            Use this when stock is already in inventory and only the batch/expiry label is missing.
            The quantity cannot be more than the unbatched stock.
          </span>
        </div>
      </div>
    </form>
  );
}
