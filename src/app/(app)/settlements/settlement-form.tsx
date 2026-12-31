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
import { paisaToInput } from "@/lib/money";
import type { ActionState } from "@/lib/forms";

export type SettlementFormInitial = {
  provider: string;
  groupKey: string;
  sourceBankAccountId: string;
  collectionBsDate: string;
  collectionProvider: string;
  bankAccountId: string;
  adDate: string;
  gross: string;
  fee: string;
  reference: string;
  note: string;
};

export type SettlementFormGroup = {
  key: string;
  label: string;
  sourceBankAccountId: string;
  collectionBsDate: string;
  collectionProvider: string;
  provider: string;
  grossPaisa: number;
  postedFeePaisa: number;
};

/** "Use" button in the pending collections table: fill the form from one group. */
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
  groups,
  initial,
}: {
  banks: Array<{ id: string; name: string }>;
  groups: SettlementFormGroup[];
  initial: SettlementFormInitial;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(recordSettlementAction, {});
  const { values, field, setValues } = useFormValues(initial);

  const selectGroup = (key: string) => {
    const group = groups.find((g) => g.key === key);
    if (!group) {
      setValues((v) => ({
        ...v,
        groupKey: "",
        sourceBankAccountId: "",
        collectionBsDate: "",
        collectionProvider: "",
        gross: "",
        fee: "",
      }));
      return;
    }
    setValues((v) => ({
      ...v,
      groupKey: key,
      sourceBankAccountId: group.sourceBankAccountId,
      collectionBsDate: group.collectionBsDate,
      collectionProvider: group.collectionProvider,
      provider: group.provider || v.provider,
      gross: paisaToInput(group.grossPaisa),
      fee: paisaToInput(group.postedFeePaisa),
    }));
  };

  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-3">
      <input type="hidden" name="sourceBankAccountId" value={values.sourceBankAccountId} />
      <input type="hidden" name="collectionBsDate" value={values.collectionBsDate} />
      <input type="hidden" name="collectionProvider" value={values.collectionProvider} />
      <Field
        label="Pending QR collection"
        className="sm:col-span-3"
        hint={
          groups.length === 0
            ? "No pending QR collections right now."
            : "Choose a pending group here or click Use on a row above."
        }
      >
        <Select
          value={values.groupKey}
          onChange={(e) => selectGroup(e.target.value)}
          disabled={groups.length === 0}
        >
          <option value="">Choose pending collections...</option>
          {groups.map((g) => (
            <option key={g.key} value={g.key}>
              {g.label}
            </option>
          ))}
        </Select>
      </Field>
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
      <Field
        label="Actual bank account"
        hint="The money moves from the QR settlement account into this bank account."
      >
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
      <Field label="Gross amount (Rs.)" hint="Total of the selected pending collections.">
        <Input {...field("gross")} inputMode="decimal" readOnly required />
      </Field>
      <Field
        label="Provider fee (Rs.)"
        hint="Total fee. Fees already posted at sale count toward this total."
      >
        <Input {...field("fee")} inputMode="decimal" placeholder="0.00" required />
      </Field>
      <Field label="Reference" hint="Bank credit or provider statement reference.">
        <Input {...field("reference")} maxLength={80} placeholder="Optional" />
      </Field>
      <Field label="Note" className="sm:col-span-3">
        <Input {...field("note")} maxLength={300} placeholder="Optional" />
      </Field>
      <p className="rounded-md bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground sm:col-span-3">
        Posts a JOURNAL voucher: Dr actual bank (net), Dr Bank Charges (any new fee), Cr QR
        settlement account. The selected sales and due receipts are marked settled.
      </p>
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
              groupKey: "",
              sourceBankAccountId: "",
              collectionBsDate: "",
              collectionProvider: "",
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
