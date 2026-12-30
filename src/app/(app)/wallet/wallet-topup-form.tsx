"use client";

import { useActionState, useState } from "react";
import { Wallet } from "lucide-react";
import { topUpWalletAction } from "./actions";
import { Field, FormError } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { formatNPR } from "@/lib/money";

export function WalletTopUpForm({
  customers,
  banks,
  openTill,
}: {
  customers: Array<{ id: string; name: string; phone: string; balancePaisa: number }>;
  banks: Array<{ id: string; name: string }>;
  openTill: boolean;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(topUpWalletAction, {});
  const [mode, setMode] = useState<"CASH" | "BANK">("CASH");
  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-2">
      <Field label="Customer" className="sm:col-span-2">
        <SearchableSelect
          name="customerId"
          options={customers.map((c) => ({
            value: c.id,
            label: `${c.name}${c.phone ? ` · ${c.phone}` : ""} · wallet ${formatNPR(c.balancePaisa)}`,
            keywords: `${c.name} ${c.phone}`,
          }))}
          placeholder="Choose customer — search name or phone"
          searchPlaceholder="Search customer name or phone..."
          required
        />
      </Field>
      <Field label="Top-up amount (Rs.)">
        <Input name="amount" inputMode="decimal" placeholder="0.00" required />
      </Field>
      <Field label="Received by">
        <Select name="mode" value={mode} onChange={(e) => setMode(e.target.value as "CASH" | "BANK")}>
          <option value="CASH">Cash (into open till)</option>
          <option value="BANK">Bank / QR account</option>
        </Select>
      </Field>
      {mode === "BANK" && (
        <Field label="Bank account">
          <SearchableSelect
            name="bankAccountId"
            options={banks.map((b) => ({ value: b.id, label: b.name, keywords: b.name }))}
            placeholder="Choose bank account..."
            searchPlaceholder="Search bank account..."
            required
          />
        </Field>
      )}
      <Field label="Note (optional)" className={mode === "BANK" ? undefined : "sm:col-span-2"}>
        <Input name="note" maxLength={300} placeholder="e.g. 10 facial package advance" />
      </Field>
      {mode === "CASH" && !openTill && (
        <p className="text-xs font-medium text-destructive sm:col-span-2">
          No till is open. Open the till first for a cash top-up, or choose Bank.
        </p>
      )}
      <div className="sm:col-span-2">
        <FormError error={state.error} />
        <SubmitButton
          className="mt-2"
          disabled={mode === "CASH" && !openTill}
          pendingText="Saving top-up..."
        >
          <Wallet className="h-4 w-4" /> Top up wallet
        </SubmitButton>
        <p className="mt-2 text-xs text-muted-foreground">
          Posts Dr Cash in Till or Bank / Cr 2100 Customer Advances &amp; Package Liabilities. The
          balance is reduced when the customer pays a bill with the Customer wallet mode in POS.
        </p>
      </div>
    </form>
  );
}
