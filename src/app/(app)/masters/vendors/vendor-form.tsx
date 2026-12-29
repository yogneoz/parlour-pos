"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { saveVendorAction } from "./actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SubmitButton } from "@/components/ui/submit-button";
import { CheckboxField, Field, FormError } from "@/components/form-field";
import { useFormValues } from "@/lib/use-form-values";
import type { ActionState } from "@/lib/forms";

export type VendorFormValues = {
  id: string;
  name: string;
  contactPerson: string;
  phone: string;
  address: string;
  creditDays: number;
  notes: string | null;
  active: boolean;
};

export function VendorForm({ vendor }: { vendor: VendorFormValues | null }) {
  const [state, formAction] = useActionState<ActionState, FormData>(saveVendorAction, {});
  const [active, setActive] = useState(vendor?.active ?? true);
  const { field } = useFormValues({
    name: vendor?.name ?? "",
    contactPerson: vendor?.contactPerson ?? "",
    phone: vendor?.phone ?? "",
    address: vendor?.address ?? "",
    creditDays: vendor ? String(vendor.creditDays) : "0",
    notes: vendor?.notes ?? "",
  });

  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="id" value={vendor?.id ?? ""} />

      <Field label="Vendor / supplier name">
        <Input {...field("name")} placeholder="e.g. Nepal Beauty Supplies" maxLength={120} required />
      </Field>
      <Field label="Contact person">
        <Input {...field("contactPerson")} placeholder="e.g. Ram Bahadur" maxLength={120} />
      </Field>

      <Field label="Phone">
        <Input {...field("phone")} placeholder="01XXXXXXX / 98XXXXXXXX" maxLength={30} />
      </Field>
      <Field label="Address">
        <Input {...field("address")} placeholder="e.g. Kathmandu" maxLength={200} />
      </Field>
      <Field label="Credit days" hint="Days allowed to pay a credit purchase. 0 means due on the bill date.">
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
        <SubmitButton>{vendor ? "Save changes" : "Add vendor"}</SubmitButton>
        <Button asChild variant="outline">
          <Link href="/masters/vendors">Cancel</Link>
        </Button>
      </div>
    </form>
  );
}
