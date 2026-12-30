"use client";

import { useActionState } from "react";
import { saveVatReturnAction } from "./actions";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { Field, FormError } from "@/components/form-field";
import { DateInputWithBs } from "@/components/bs-date-hint";
import { useFormValues } from "@/lib/use-form-values";
import type { ActionState } from "@/lib/forms";

export function VatReturnForm({
  periodKey,
  defaultFiledOn,
  initial,
}: {
  periodKey: string;
  defaultFiledOn: string;
  initial: { acknowledgementNo: string; note: string };
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(saveVatReturnAction, {});
  const { field } = useFormValues({
    acknowledgementNo: initial.acknowledgementNo,
    note: initial.note,
    filedOn: defaultFiledOn,
  });

  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-3">
      <input type="hidden" name="periodKey" value={periodKey} />
      <Field
        label="Filed date (AD)"
        hint="Used when you mark the return as filed."
      >
        <DateInputWithBs {...field("filedOn")} type="date" />
      </Field>
      <Field
        label="IRD acknowledgement number"
        hint="Required to mark the return as filed. After filing, the month is locked."
      >
        <Input {...field("acknowledgementNo")} maxLength={60} placeholder="e.g. 123456789" />
      </Field>
      <Field label="Note">
        <Input {...field("note")} maxLength={300} placeholder="Optional" />
      </Field>
      <FormError error={state.error} />
      <div className="flex flex-wrap gap-2 sm:col-span-3">
        <SubmitButton name="intent" value="draft" variant="outline" pendingText="Saving...">
          Save draft
        </SubmitButton>
        <SubmitButton name="intent" value="filed" pendingText="Filing...">
          Mark as filed
        </SubmitButton>
      </div>
      <p className="text-xs text-muted-foreground sm:col-span-3">
        Saving stores the figures shown above. Marking as filed needs the IRD acknowledgement
        number and locks the month; later voucher changes do not change a filed return.
      </p>
    </form>
  );
}
