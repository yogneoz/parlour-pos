"use client";

import { useActionState } from "react";
import { Save } from "lucide-react";
import { saveBatchAction, saveCourseAction } from "./actions";
import { Field, FormError } from "@/components/form-field";
import { DateInputWithBs } from "@/components/bs-date-hint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";

export type CourseFormValues = {
  id: string;
  code: string;
  name: string;
  duration: string;
  defaultFee: string;
  description: string;
  active: boolean;
};

export function CourseForm({ course }: { course: CourseFormValues }) {
  const [state, formAction] = useActionState<ActionState, FormData>(saveCourseAction, {});
  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="id" value={course.id} />
      <Field label="Course code">
        <Input name="code" defaultValue={course.code} maxLength={30} required placeholder="e.g. BEAUTY-BASIC" />
      </Field>
      <Field label="Course name">
        <Input name="name" defaultValue={course.name} maxLength={100} required placeholder="e.g. Basic Beautician Course" />
      </Field>
      <Field label="Duration">
        <Input name="duration" defaultValue={course.duration} maxLength={50} placeholder="e.g. 3 months" />
      </Field>
      <Field label="Default fee (Rs.)" hint="Fills the fee on new admissions. You can change it per student.">
        <Input name="defaultFee" defaultValue={course.defaultFee} inputMode="decimal" placeholder="0.00" />
      </Field>
      <Field label="Description" className="sm:col-span-2">
        <Input name="description" defaultValue={course.description} maxLength={300} placeholder="Optional" />
      </Field>
      <label className="flex items-center gap-2 text-sm sm:col-span-2">
        <input type="checkbox" name="active" defaultChecked={course.active} className="h-4 w-4 accent-rose-700" />
        Active (can be chosen for new batches)
      </label>
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <SubmitButton pendingText="Saving...">
          <Save className="h-4 w-4" /> {course.id ? "Save course" : "Add course"}
        </SubmitButton>
        {course.id && (
          <Button asChild variant="outline">
            <a href="/academy/courses">Cancel edit</a>
          </Button>
        )}
      </div>
      <div className="sm:col-span-2">
        <FormError error={state.error} />
      </div>
    </form>
  );
}

export type BatchFormValues = {
  id: string;
  courseId: string;
  name: string;
  startDate: string;
  endDate: string;
  schedule: string;
  instructorStaffId: string;
  capacity: string;
  status: string;
  notes: string;
};

export function BatchForm({
  batch,
  courses,
  staff,
}: {
  batch: BatchFormValues;
  courses: Array<{ id: string; label: string }>;
  staff: Array<{ id: string; name: string }>;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(saveBatchAction, {});
  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="id" value={batch.id} />
      <Field label="Course">
        <SearchableSelect
          name="courseId"
          defaultValue={batch.courseId}
          options={courses.map((c) => ({ value: c.id, label: c.label, keywords: c.label }))}
          placeholder="Choose course — search name or code"
          searchPlaceholder="Search course..."
          required
        />
      </Field>
      <Field label="Batch name">
        <Input name="name" defaultValue={batch.name} maxLength={100} required placeholder="e.g. Morning batch" />
      </Field>
      <Field label="Start date (AD)">
        <DateInputWithBs type="date" name="startDate" defaultValue={batch.startDate} />
      </Field>
      <Field label="End date (AD)">
        <DateInputWithBs type="date" name="endDate" defaultValue={batch.endDate} />
      </Field>
      <Field label="Schedule">
        <Input name="schedule" defaultValue={batch.schedule} maxLength={100} placeholder="e.g. Sun-Fri, 7-9 AM" />
      </Field>
      <Field label="Instructor">
        <SearchableSelect
          name="instructorStaffId"
          defaultValue={batch.instructorStaffId}
          options={staff.map((s) => ({ value: s.id, label: s.name, keywords: s.name }))}
          placeholder="No instructor"
          searchPlaceholder="Search staff name..."
        />
      </Field>
      <Field label="Capacity" hint="Blank or 0 means no seat limit.">
        <Input name="capacity" defaultValue={batch.capacity} inputMode="numeric" placeholder="0" />
      </Field>
      <Field label="Status">
        <Select name="status" defaultValue={batch.status}>
          <option value="ACTIVE">Active (open for admission)</option>
          <option value="COMPLETED">Completed</option>
          <option value="CANCELLED">Cancelled</option>
        </Select>
      </Field>
      <Field label="Notes" className="sm:col-span-2">
        <Input name="notes" defaultValue={batch.notes} maxLength={300} placeholder="Optional" />
      </Field>
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <SubmitButton pendingText="Saving...">
          <Save className="h-4 w-4" /> {batch.id ? "Save batch" : "Add batch"}
        </SubmitButton>
        {batch.id && (
          <Button asChild variant="outline">
            <a href="/academy/courses">Cancel edit</a>
          </Button>
        )}
      </div>
      <div className="sm:col-span-2">
        <FormError error={state.error} />
      </div>
    </form>
  );
}
