"use client";

import { useActionState } from "react";
import { CalendarPlus } from "lucide-react";
import { createAppointmentAction, setAppointmentStatusAction } from "./actions";
import { Field, FormError } from "@/components/form-field";
import { DateInputWithBs } from "@/components/bs-date-hint";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";

export function AppointmentForm({
  date,
  customers,
  staff,
}: {
  date: string;
  customers: Array<{ id: string; name: string; phone: string }>;
  staff: Array<{ id: string; name: string }>;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(createAppointmentAction, {});
  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <Field label="Date (AD)">
        <DateInputWithBs name="date" type="date" defaultValue={date} required />
      </Field>
      <Field label="Start time" hint="24-hour, e.g. 10:30">
        <Input name="startTime" type="time" defaultValue="10:00" required />
      </Field>
      <Field label="Duration (minutes)">
        <Input name="durationMinutes" type="number" min={5} max={720} step={5} defaultValue={30} />
      </Field>
      <Field label="Existing customer" hint="Leave blank for a new or walk-in customer.">
        <Select name="customerId" defaultValue="">
          <option value="">New / walk-in customer</option>
          {customers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.phone ? ` · ${c.phone}` : ""}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Customer name" hint="Required when no customer is chosen above.">
        <Input name="customerName" maxLength={120} placeholder="e.g. Gita Tamang" />
      </Field>
      <Field label="Customer phone">
        <Input name="customerPhone" maxLength={30} placeholder="Optional" />
      </Field>
      <Field label="Staff / stylist">
        <Select name="staffId" defaultValue="">
          <option value="">Any staff</option>
          {staff.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Notes" className="sm:col-span-2">
        <Input name="notes" maxLength={300} placeholder="Service requested, e.g. bridal makeup" />
      </Field>
      <div className="sm:col-span-2 lg:col-span-3">
        <FormError error={state.error} />
      </div>
      <div className="lg:col-span-3">
        <SubmitButton pendingText="Booking...">
          <CalendarPlus className="h-4 w-4" /> Book appointment
        </SubmitButton>
      </div>
    </form>
  );
}

export function AppointmentStatusForm({
  appointmentId,
  status,
}: {
  appointmentId: string;
  status: string;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(
    setAppointmentStatusAction,
    {},
  );
  return (
    <form action={formAction} className="flex flex-wrap items-center justify-end gap-1.5">
      <input type="hidden" name="id" value={appointmentId} />
      <Select name="status" defaultValue={status} className="h-8 w-28 text-xs" aria-label="Appointment status">
        <option value="BOOKED">Booked</option>
        <option value="DONE">Done</option>
        <option value="CANCELLED">Cancelled</option>
        <option value="NO_SHOW">No show</option>
      </Select>
      <SubmitButton variant="outline" size="sm" pendingText="...">
        Update
      </SubmitButton>
      {state.error && <span className="text-xs text-destructive">{state.error}</span>}
    </form>
  );
}
