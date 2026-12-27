"use client";

import { useActionState, useState } from "react";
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
  vatEnabled: boolean;
  vatRatePercent: number;
};

export function ShopProfileForm({ profile }: { profile: ShopProfileValues }) {
  const [state, formAction] = useActionState<ActionState, FormData>(updateShopProfileAction, {});
  const [vatEnabled, setVatEnabled] = useState(profile.vatEnabled);
  const { field } = useFormValues({
    name: profile.name,
    address: profile.address,
    phone: profile.phone,
    panNo: profile.panNo,
    vatNo: profile.vatNo,
    vatRatePercent: String(profile.vatRatePercent),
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
      <Field label="VAT No." hint="Required when VAT billing is on. Shown on tax invoices.">
        <Input {...field("vatNo")} maxLength={30} placeholder="Optional" />
      </Field>
      <Field label="VAT rate (%)" hint="Whole number, 1 to 100. VAT is added on top of prices.">
        <Input
          {...field("vatRatePercent")}
          name="vatRatePercent"
          inputMode="numeric"
          maxLength={3}
          placeholder="13"
        />
      </Field>
      <label className="flex items-start gap-3 rounded-lg border bg-background/60 p-3 text-sm sm:col-span-2">
        <input
          type="checkbox"
          name="vatEnabled"
          checked={vatEnabled}
          onChange={(e) => setVatEnabled(e.target.checked)}
          className="mt-0.5 h-4 w-4 accent-rose-700"
        />
        <span>
          <span className="font-medium">Charge VAT on sales and track input VAT on purchases</span>
          <span className="block text-xs text-muted-foreground">
            When on, POS bills add VAT on the taxable value and print as a Tax Invoice. Purchases
            record VAT paid. Both post to account 2200. Turn off only if the shop is not
            VAT-registered.
          </span>
        </span>
      </label>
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
