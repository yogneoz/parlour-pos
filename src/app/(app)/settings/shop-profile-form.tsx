"use client";

import { useActionState } from "react";
import { Save } from "lucide-react";
import { Field, FormError } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { useFormValues } from "@/lib/use-form-values";
import { updateShopProfileAction } from "./security-actions";

export type ShopProfileValues = {
  name: string;
  address: string;
  phone: string;
  panNo: string;
  vatNo: string;
};

export function ShopProfileForm({ profile }: { profile: ShopProfileValues }) {
  const [state, formAction] = useActionState<ActionState, FormData>(updateShopProfileAction, {});
  const { field } = useFormValues({
    name: profile.name,
    address: profile.address,
    phone: profile.phone,
    panNo: profile.panNo,
    vatNo: profile.vatNo,
  });

  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-2">
      <Field label="Shop name" className="sm:col-span-2">
        <Input {...field("name")} maxLength={120} placeholder="e.g. Shree Beauty Parlour & Store" required />
      </Field>
      <Field label="Address" className="sm:col-span-2">
        <Input {...field("address")} maxLength={200} placeholder="e.g. New Road, Kathmandu" />
      </Field>
      <Field label="Phone">
        <Input {...field("phone")} maxLength={30} placeholder="e.g. 01-4250000" />
      </Field>
      <Field label="PAN No.">
        <Input {...field("panNo")} maxLength={30} placeholder="Optional" />
      </Field>
      <Field label="VAT No." hint="Shown on receipts below the shop details.">
        <Input {...field("vatNo")} maxLength={30} placeholder="Optional" />
      </Field>
      <div className="flex items-end">
        <SubmitButton pendingText="Saving...">
          <Save className="h-4 w-4" /> Save shop profile
        </SubmitButton>
      </div>
      <div className="sm:col-span-2">
        <FormError error={state.error} />
      </div>
    </form>
  );
}
