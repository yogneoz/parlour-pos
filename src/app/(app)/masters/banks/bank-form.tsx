"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { saveBankAction } from "./actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SubmitButton } from "@/components/ui/submit-button";
import { CheckboxField, Field, FormError } from "@/components/form-field";
import { useFormValues } from "@/lib/use-form-values";
import type { ActionState } from "@/lib/forms";
import { BANK_TYPES, BANK_TYPE_LABELS } from "@/lib/banks";

export type BankFormValues = {
  id: string;
  name: string;
  bankName: string;
  accountNumber: string;
  branch: string;
  type: string;
  active: boolean;
  notes: string | null;
  ledgerCode?: string;
};

export function BankForm({ bank }: { bank: BankFormValues | null }) {
  const [state, formAction] = useActionState<ActionState, FormData>(saveBankAction, {});
  const [active, setActive] = useState(bank?.active ?? true);
  const { field } = useFormValues({
    name: bank?.name ?? "",
    bankName: bank?.bankName ?? "",
    accountNumber: bank?.accountNumber ?? "",
    branch: bank?.branch ?? "",
    type: bank?.type ?? "CURRENT",
    notes: bank?.notes ?? "",
  });

  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="id" value={bank?.id ?? ""} />

      <Field label="Display name" hint="Shown on receipts and reports. Also the ledger account name.">
        <Input {...field("name")} placeholder="e.g. Nabil Bank - Current" maxLength={120} required />
      </Field>
      <Field label="Bank / wallet name">
        <Input {...field("bankName")} placeholder="e.g. Nabil Bank, eSewa" maxLength={120} required />
      </Field>

      <Field label="Account type">
        <Select {...field("type")}>
          {BANK_TYPES.map((t) => (
            <option key={t} value={t}>
              {BANK_TYPE_LABELS[t]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Account number / merchant ID">
        <Input {...field("accountNumber")} placeholder="e.g. 01234567890123" maxLength={60} required />
      </Field>

      <Field label="Branch">
        <Input {...field("branch")} placeholder="e.g. New Road" maxLength={120} />
      </Field>
      <Field label="Ledger account" hint={bank ? undefined : "A ledger account is created under 1020 Bank Accounts."}>
        <Input
          value={bank?.ledgerCode ? `${bank.ledgerCode} (existing)` : "Auto (next code under 1020)"}
          readOnly
          className="bg-muted/50 text-muted-foreground"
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
        <SubmitButton>{bank ? "Save changes" : "Add bank account"}</SubmitButton>
        <Button asChild variant="outline">
          <Link href="/masters/banks">Cancel</Link>
        </Button>
      </div>
    </form>
  );
}
