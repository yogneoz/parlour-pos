"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { saveCategoryAction } from "./actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SubmitButton } from "@/components/ui/submit-button";
import { CheckboxField, Field, FormError } from "@/components/form-field";
import { useFormValues } from "@/lib/use-form-values";
import type { ActionState } from "@/lib/forms";

export type CategoryFormValues = {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
};

export function CategoryForm({ category }: { category: CategoryFormValues | null }) {
  const [state, formAction] = useActionState<ActionState, FormData>(saveCategoryAction, {});
  const [active, setActive] = useState(category?.active ?? true);
  const { field } = useFormValues({
    name: category?.name ?? "",
    description: category?.description ?? "",
  });

  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="id" value={category?.id ?? ""} />
      <Field label="Category name">
        <Input {...field("name")} placeholder="e.g. Hair, Skin, Nails, Retail" maxLength={60} required />
      </Field>
      <Field label="Description">
        <Textarea {...field("description")} rows={1} maxLength={300} placeholder="Optional" />
      </Field>
      <div className="sm:col-span-2">
        <CheckboxField label="Active" name="active" checked={active} onChange={setActive} />
      </div>
      <FormError error={state.error} />
      <div className="flex gap-2 sm:col-span-2">
        <SubmitButton>{category ? "Save changes" : "Add category"}</SubmitButton>
        <Button asChild variant="outline">
          <Link href="/masters/categories">Cancel</Link>
        </Button>
      </div>
    </form>
  );
}
