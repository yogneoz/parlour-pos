"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { saveCustomerAction } from "./actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SubmitButton } from "@/components/ui/submit-button";
import { CheckboxField, Field, FormError } from "@/components/form-field";
import { useFormValues } from "@/lib/use-form-values";
import type { ActionState } from "@/lib/forms";
import { paisaToInput } from "@/lib/money";

export type CustomerFormValues = {
  id: string;
  name: string;
  phone: string;
  address: string;
  creditLimitPaisa: number;
  creditDays: number;
  notes: string | null;
  active: boolean;
};

export function CustomerForm({ customer }: { customer: CustomerFormValues | null }) {
  const [state, formAction] = useActionState<ActionState, FormData>(saveCustomerAction, {});
  const [active, setActive] = useState(customer?.active ?? true);
  const { field } = useFormValues({
    name: customer?.name ?? "",
    phone: customer?.phone ?? "",
    address: customer?.address ?? "",
    creditLimit: customer ? paisaToInput(customer.creditLimitPaisa) : "",
    creditDays: customer ? String(customer.creditDays) : "0",
    notes: customer?.notes ?? "",
  });

  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="id" value={customer?.id ?? ""} />

      <Field label="Customer name">
        <Input {...field("name")} placeholder="e.g. Sita Sharma" maxLength={120} required />
      </Field>
      <Field label="Phone">
        <Input {...field("phone")} placeholder="98XXXXXXXX" maxLength={30} />
      </Field>

      <Field label="Address">
        <Input {...field("address")} placeholder="e.g. Lalitpur" maxLength={200} />
      </Field>
      <Field label="Credit limit (Rs.)" hint="Maximum unpaid due allowed. 0 means no credit limit set.">
        <Input {...field("creditLimit")} inputMode="decimal" placeholder="0.00" />
      </Field>
      <Field label="Credit days" hint="Days allowed to pay a credit bill. 0 means due on the bill date.">
        <Input {...field("creditDays")} inputMode="numeric" placeholder="0" />
      </Field>

      <Field label="Notes" className="sm:col-span-2">
        <Textarea {...field("notes")} rows={2} maxLength={500} placeholder="Optional note" />
      </Field>

      <div className="sm:col-span-2">
        <CheckboxField label="Active" name="active" checked={active} onChange={setActive} />
      </div>

      <FormError error={state.error} />

      <div className="flex gap-2 sm:col-span-2">
        <SubmitButton>{customer ? "Save changes" : "Add customer"}</SubmitButton>
        <Button asChild variant="outline">
          <Link href="/masters/customers">Cancel</Link>
        </Button>
      </div>
    </form>
  );
}
