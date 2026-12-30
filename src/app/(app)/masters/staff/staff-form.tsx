"use client";

import { useActionState, useState } from "react";
import { Save } from "lucide-react";
import { saveStaffAction } from "./actions";
import { Field, FormError } from "@/components/form-field";
import { DateInputWithBs } from "@/components/bs-date-hint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";

export type StaffFormValues = {
  id: string;
  name: string;
  phone: string;
  commissionRate: string;
  payType: string;
  monthlySalary: string;
  payDay: string;
  joinDate: string;
  salaryEffectiveFrom: string;
  active: boolean;
};

export function StaffForm({ staff }: { staff: StaffFormValues }) {
  const [state, formAction] = useActionState<ActionState, FormData>(saveStaffAction, {});
  const [payType, setPayType] = useState(staff.payType || "COMMISSION");
  const hasSalary = payType !== "COMMISSION";
  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="id" value={staff.id} />
      <Field label="Staff name" className="sm:col-span-2">
        <Input name="name" defaultValue={staff.name} maxLength={80} required placeholder="e.g. Anita Shrestha" />
      </Field>
      <Field label="Phone">
        <Input name="phone" defaultValue={staff.phone} maxLength={30} placeholder="Optional" />
      </Field>
      <Field label="Pay basis" hint="Salary staff get a monthly payroll run. Commission-only staff are paid from sales.">
        <Select name="payType" value={payType} onChange={(e) => setPayType(e.target.value)}>
          <option value="COMMISSION">Commission only</option>
          <option value="SALARY">Monthly salary</option>
          <option value="SALARY_COMMISSION">Salary + commission</option>
        </Select>
      </Field>
      <Field label="Commission (%)" hint="Rate on staff-linked lines after line discount, e.g. 10 or 12.5.">
        <Input
          name="commissionRate"
          defaultValue={staff.commissionRate}
          inputMode="decimal"
          placeholder="0"
        />
      </Field>
      {hasSalary && (
        <>
          <Field label="Monthly salary (Rs.)" hint="Used for the monthly payroll run.">
            <Input
              name="monthlySalary"
              defaultValue={staff.monthlySalary}
              inputMode="decimal"
              placeholder="0.00"
              required
            />
          </Field>
          <Field label="Salary effective from (AD date)" hint="Payroll uses the salary effective on the month end. A new date saves salary history.">
            <DateInputWithBs type="date" name="salaryEffectiveFrom" defaultValue={staff.salaryEffectiveFrom} />
          </Field>
        </>
      )}
      <Field label="Join date (AD)" hint="New staff default to today when blank.">
        <DateInputWithBs type="date" name="joinDate" defaultValue={staff.joinDate} />
      </Field>
      <Field label="Pay day" hint="Preferred day of the month (1 to 31). This is a reminder only.">
        <Input name="payDay" defaultValue={staff.payDay} inputMode="numeric" placeholder="1" />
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
