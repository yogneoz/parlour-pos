"use client";

import { useActionState } from "react";
import { Save } from "lucide-react";
import { saveStaffAction } from "./actions";
import { Field, FormError } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";

export type StaffFormValues = {
  id: string;
  name: string;
  phone: string;
  commissionRate: string;
  active: boolean;
};

export const EMPTY_STAFF: StaffFormValues = {
  id: "",
  name: "",
  phone: "",
  commissionRate: "0",
  active: true,
};

export function StaffForm({ staff }: { staff: StaffFormValues }) {
  const [state, formAction] = useActionState<ActionState, FormData>(saveStaffAction, {});
  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="id" value={staff.id} />
      <Field label="Staff name" className="sm:col-span-2">
        <Input name="name" defaultValue={staff.name} maxLength={80} required placeholder="e.g. Anita Shrestha" />
      </Field>
      <Field label="Phone">
        <Input name="phone" defaultValue={staff.phone} maxLength={30} placeholder="Optional" />
      </Field>
      <Field label="Commission (%)" hint="Rate on staff-linked lines after line discount, e.g. 10 or 12.5.">
        <Input
          name="commissionRate"
          defaultValue={staff.commissionRate}
          inputMode="decimal"
          placeholder="0"
        />
      </Field>
      <label className="flex items-center gap-2 text-sm sm:col-span-2">
        <input
          type="checkbox"
          name="active"
          defaultChecked={staff.active}
          className="h-4 w-4 accent-rose-700"
        />
        Active (can be chosen on bills and appointments)
      </label>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
        <SubmitButton pendingText="Saving...">
          <Save className="h-4 w-4" /> {staff.id ? "Save changes" : "Add staff member"}
        </SubmitButton>
        {staff.id && (
          <Button asChild variant="outline">
            <a href="/masters/staff">Cancel edit</a>
          </Button>
        )}
      </div>
      <div className="sm:col-span-2">
        <FormError error={state.error} />
      </div>
    </form>
  );
}
