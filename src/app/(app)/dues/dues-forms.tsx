"use client";

import { useActionState, useState } from "react";
import { collectDueAction } from "./actions";
import { Field, FormError } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { formatNPR, paisaToInput } from "@/lib/money";

type DueCustomer = { id: string; name: string; duePaisa: number; creditLimitPaisa: number };
type BankOption = { id: string; name: string };

export function DueCollectionForm({
  customers,
  banks,
  defaultCustomerId,
}: {
  customers: DueCustomer[];
  banks: BankOption[];
  defaultCustomerId?: string;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(collectDueAction, {});
  const initial = customers.find((c) => c.id === defaultCustomerId) ?? null;
  const [customerId, setCustomerId] = useState(initial?.id ?? "");
  const [amount, setAmount] = useState(initial ? paisaToInput(initial.duePaisa) : "");
  const [mode, setMode] = useState<"CASH" | "BANK">("CASH");
  const [bankAccountId, setBankAccountId] = useState("");
  const [note, setNote] = useState("");

  const selected = customers.find((c) => c.id === customerId) ?? null;

  const onCustomerChange = (id: string) => {
    setCustomerId(id);
    const c = customers.find((x) => x.id === id);
    setAmount(c ? paisaToInput(c.duePaisa) : "");
  };

  return (
    <form action={formAction} className="space-y-4">
      <Field label="Customer">
        <SearchableSelect
          name="customerId"
          value={customerId}
          onChange={onCustomerChange}
          options={customers.map((c) => ({
            value: c.id,
            label: `${c.name} — due ${formatNPR(c.duePaisa)}`,
            keywords: c.name,
          }))}
          placeholder="Choose customer — search name"
          searchPlaceholder="Search customer name..."
          required
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Amount received (Rs.)"
          hint={selected ? `Outstanding due ${formatNPR(selected.duePaisa)}` : "Partial or full settlement is allowed."}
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
        <Field label="Received in">
          <Select name="mode" value={mode} onChange={(e) => setMode(e.target.value as "CASH" | "BANK")}>
            <option value="CASH">Cash (to till)</option>
            <option value="BANK">Bank / QR account</option>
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
          placeholder="Optional, e.g. cash received at counter"
        />
      </Field>

      <p className="rounded-md bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        Posts a Receipt voucher: Dr Cash in Till or Bank, Cr Accounts Receivable (customer). Cash
        receipts need an open till and appear as “Due collection” in the till.
      </p>

      <FormError error={state.error} />
      <SubmitButton pendingText="Posting receipt...">Record receipt</SubmitButton>
    </form>
  );
}
