"use client";

import { useActionState, useState } from "react";
import { payVendorAction } from "./actions";
import { Field, FormError } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { formatNPR, paisaToInput } from "@/lib/money";

type PayableVendor = { id: string; name: string; payablePaisa: number };

export function VendorPaymentForm({
  vendors,
  banks,
  defaultVendorId,
}: {
  vendors: PayableVendor[];
  banks: { id: string; name: string }[];
  defaultVendorId?: string;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(payVendorAction, {});
  const initial = vendors.find((v) => v.id === defaultVendorId) ?? null;
  const [vendorId, setVendorId] = useState(initial?.id ?? "");
  const [amount, setAmount] = useState(initial ? paisaToInput(initial.payablePaisa) : "");
  const [mode, setMode] = useState<"CASH" | "BANK">("BANK");
  const [bankAccountId, setBankAccountId] = useState("");
  const [note, setNote] = useState("");

  const selected = vendors.find((v) => v.id === vendorId) ?? null;

  const onVendorChange = (id: string) => {
    setVendorId(id);
    const v = vendors.find((x) => x.id === id);
    setAmount(v ? paisaToInput(v.payablePaisa) : "");
  };

  return (
    <form action={formAction} className="space-y-4">
      <Field label="Vendor">
        <SearchableSelect
          name="vendorId"
          value={vendorId}
          onChange={onVendorChange}
          options={vendors.map((v) => ({
            value: v.id,
            label: `${v.name} — payable ${formatNPR(v.payablePaisa)}`,
            keywords: v.name,
          }))}
          placeholder="Choose vendor — search name"
          searchPlaceholder="Search vendor name..."
          required
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Amount paid (Rs.)"
          hint={selected ? `Outstanding payable ${formatNPR(selected.payablePaisa)}` : "Partial or full payment is allowed."}
        >
          <Input
            name="amount"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="decimal"
            placeholder="0.00"
            required
          />
        </Field>
        <Field label="Paid from">
          <Select name="mode" value={mode} onChange={(e) => setMode(e.target.value as "CASH" | "BANK")}>
            <option value="BANK">Bank / QR account</option>
            <option value="CASH">Cash (from open till)</option>
          </Select>
        </Field>
      </div>

      {mode === "BANK" && (
        <Field label="Bank account" hint={banks.length === 0 ? "No bank accounts yet. Add one under Bank Accounts." : undefined}>
          <SearchableSelect
            name="bankAccountId"
            value={bankAccountId}
            onChange={setBankAccountId}
            options={banks.map((b) => ({ value: b.id, label: b.name, keywords: b.name }))}
            placeholder="Choose bank account..."
            searchPlaceholder="Search bank account..."
            required
          />
        </Field>
      )}

      <Field label="Note">
        <Input
          name="note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={200}
          placeholder="Optional, e.g. cheque no. or bill settled"
        />
      </Field>

      <p className="rounded-md bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        Posts a Payment voucher: Dr Accounts Payable (vendor), Cr Bank or Cash in Till. Cash
        payments need an open till.
      </p>

      <FormError error={state.error} />
      <SubmitButton pendingText="Posting payment...">Record vendor payment</SubmitButton>
    </form>
  );
}
