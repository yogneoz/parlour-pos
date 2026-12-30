"use client";

import { useActionState } from "react";
import { useRouter } from "next/navigation";
import { recordSettlementAction } from "./actions";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { Field, FormError } from "@/components/form-field";
import { DateInputWithBs } from "@/components/bs-date-hint";
import { useFormValues } from "@/lib/use-form-values";
import { PAYMENT_PROVIDERS } from "@/lib/payments";
import type { ActionState } from "@/lib/forms";

export type SettlementFormInitial = {
  provider: string;
  bankAccountId: string;
  adDate: string;
  gross: string;
  fee: string;
  reference: string;
  note: string;
};

/** "Use" button in the collections table: fill the form from one day group. */
export function UseSettlementLink({ href }: { href: string }) {
  const router = useRouter();
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => {
        const target = new URL(href, window.location.origin);
        const sameQuery =
          target.pathname === window.location.pathname && target.search === window.location.search;
        if (sameQuery) {
          // Clicking the row that is already in the URL: reload so the form fills again.
          window.location.hash = target.hash;
          window.location.reload();
        } else {
          router.push(href);
        }
      }}
    >
      Use
    </Button>
  );
}

export function SettlementForm({
  banks,
  initial,
}: {
  banks: Array<{ id: string; name: string }>;
  initial: SettlementFormInitial;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(recordSettlementAction, {});
  const { values, field, setValues } = useFormValues(initial);

  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-3">
      <Field label="Provider">
        <Select {...field("provider")} required>
          <option value="">Choose provider...</option>
          {PAYMENT_PROVIDERS.map((p) => (
            <option key={p.code} value={p.code}>
              {p.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Bank account">
        <SearchableSelect
          name="bankAccountId"
          value={values.bankAccountId}
          onChange={(id) => setValues((v) => ({ ...v, bankAccountId: id }))}
          options={banks.map((b) => ({ value: b.id, label: b.name, keywords: b.name }))}
          placeholder="Choose bank account..."
          searchPlaceholder="Search bank account..."
          required
        />
      </Field>
      <Field label="Settlement date (AD)">
        <DateInputWithBs {...field("adDate")} type="date" required />
      </Field>
      <Field label="Gross amount (Rs.)" hint="Total customer payments the provider collected.">
        <Input {...field("gross")} inputMode="decimal" placeholder="0.00" required />
      </Field>
      <Field label="Provider fee (Rs.)" hint="Must be less than the gross amount.">
        <Input {...field("fee")} inputMode="decimal" placeholder="0.00" />
      </Field>
      <Field label="Reference" hint="Bank credit or provider statement reference.">
        <Input {...field("reference")} maxLength={80} placeholder="Optional" />
      </Field>
      <Field label="Note" className="sm:col-span-3">
        <Input {...field("note")} maxLength={300} placeholder="Optional" />
      </Field>
      <FormError error={state.error} />
      <div className="flex gap-2 sm:col-span-3">
        <SubmitButton>Record settlement</SubmitButton>
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            setValues({
              ...initial,
              provider: "",
              bankAccountId: "",
              gross: "",
              fee: "",
              reference: "",
              note: "",
            })
          }
        >
          Clear
        </Button>
      </div>
    </form>
  );
}
