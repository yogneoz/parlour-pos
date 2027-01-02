"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { Save } from "lucide-react";
import {
  enrollStudentAction,
  saveStudentAction,
  updateEnrollmentStatusAction,
} from "./actions";
import { Field, FormError } from "@/components/form-field";
import { DateInputWithBs } from "@/components/bs-date-hint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { paisaToInput } from "@/lib/money";

export type StudentFormValues = {
  id: string;
  name: string;
  phone: string;
  guardianName: string;
  guardianPhone: string;
  address: string;
  admissionDate: string;
  status: string;
  notes: string;
};

export function StudentForm({
  student,
  cancelHref = "/academy/students",
}: {
  student: StudentFormValues;
  cancelHref?: string;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(saveStudentAction, {});
  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="id" value={student.id} />
      <Field label="Student name">
        <Input name="name" defaultValue={student.name} maxLength={100} required placeholder="e.g. Sita Gurung" />
      </Field>
      <Field label="Phone">
        <Input name="phone" defaultValue={student.phone} maxLength={30} placeholder="Optional" />
      </Field>
      <Field label="Guardian name">
        <Input name="guardianName" defaultValue={student.guardianName} maxLength={100} placeholder="Optional" />
      </Field>
      <Field label="Guardian phone">
        <Input name="guardianPhone" defaultValue={student.guardianPhone} maxLength={30} placeholder="Optional" />
      </Field>
      <Field label="Address" className="sm:col-span-2">
        <Input name="address" defaultValue={student.address} maxLength={200} placeholder="Optional" />
      </Field>
      <Field label="Admission date (AD)">
        <DateInputWithBs type="date" name="admissionDate" defaultValue={student.admissionDate} />
      </Field>
      <Field label="Student status">
        <Select name="status" defaultValue={student.status}>
          <option value="ACTIVE">Active</option>
          <option value="COMPLETED">Completed</option>
          <option value="DROPPED">Dropped</option>
        </Select>
      </Field>
      <Field label="Notes" className="sm:col-span-2">
        <Input name="notes" defaultValue={student.notes} maxLength={500} placeholder="Optional" />
      </Field>
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <SubmitButton pendingText="Saving...">
          <Save className="h-4 w-4" /> {student.id ? "Save student" : "Add student"}
        </SubmitButton>
        {student.id && (
          <Button asChild variant="outline">
            <Link href={cancelHref} scroll={false}>Cancel edit</Link>
          </Button>
        )}
      </div>
      <div className="sm:col-span-2">
        <FormError error={state.error} />
      </div>
    </form>
  );
}

export type BatchOption = {
  id: string;
  label: string;
  defaultFeePaisa: number;
};

export function EnrollForm({
  studentId,
  batches,
  defaultDate,
}: {
  studentId: string;
  batches: BatchOption[];
  defaultDate: string;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(enrollStudentAction, {});
  const [batchId, setBatchId] = useState("");
  const [grossFee, setGrossFee] = useState("");
  const choose = (id: string) => {
    setBatchId(id);
    const b = batches.find((x) => x.id === id);
    setGrossFee(b && b.defaultFeePaisa > 0 ? paisaToInput(b.defaultFeePaisa) : "");
  };
  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="studentId" value={studentId} />
      <Field label="Batch" className="sm:col-span-2">
        <SearchableSelect
          name="batchId"
          value={batchId}
          onChange={choose}
          options={batches.map((b) => ({ value: b.id, label: b.label, keywords: b.label }))}
          placeholder="Choose active batch — search course or time"
          searchPlaceholder="Search batch..."
          required
        />
      </Field>
      <Field label="Course fee (Rs.)">
        <Input
          name="grossFee"
          value={grossFee}
          onChange={(e) => setGrossFee(e.target.value)}
          inputMode="decimal"
          placeholder="0.00"
          required
        />
      </Field>
      <Field label="Discount / scholarship (Rs.)">
        <Input name="discount" inputMode="decimal" placeholder="0.00" />
      </Field>
      <Field label="Enrolled date (AD)" hint="Admission invoice date. Defaults to today.">
        <DateInputWithBs type="date" name="enrolledDate" defaultValue={defaultDate} />
      </Field>
      <Field label="Fee due date (AD)" hint="Optional. Used for dues aging.">
        <DateInputWithBs type="date" name="dueDate" />
      </Field>
      <Field label="Notes" className="sm:col-span-2">
        <Input name="notes" maxLength={300} placeholder="Optional" />
      </Field>
      <p className="rounded-md bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground sm:col-span-2">
        Posts a Journal voucher: Dr 1150 Student Fee Receivable (net) + Dr 4210 Training Discount
        / Cr 4400 Training Fee Income (gross fee).
      </p>
      <div className="sm:col-span-2">
        <FormError error={state.error} />
      </div>
      <div className="sm:col-span-2">
        <SubmitButton pendingText="Posting admission...">Admit student</SubmitButton>
      </div>
    </form>
  );
}

export function EnrollmentStatusForm({
  enrollmentId,
  studentId,
  status,
}: {
  enrollmentId: string;
  studentId: string;
  status: string;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(
    updateEnrollmentStatusAction,
    {},
  );
  return (
    <form action={formAction} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="studentId" value={studentId} />
      <input type="hidden" name="enrollmentId" value={enrollmentId} />
      <label className="flex flex-col gap-1 text-xs font-medium">
        Enrollment status
        <Select name="status" defaultValue={status} className="w-36">
          <option value="ACTIVE">Active</option>
          <option value="COMPLETED">Completed</option>
          <option value="DROPPED">Dropped</option>
        </Select>
      </label>
      <SubmitButton pendingText="Saving..." variant="outline" size="sm">
        Update
      </SubmitButton>
      <div className="w-full">
        <FormError error={state.error} />
      </div>
    </form>
  );
}