"use client";

import { useActionState } from "react";
import { Trash2 } from "lucide-react";
import { FormError } from "@/components/form-field";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { deleteFiscalYearAction } from "./actions";

export function DeleteFiscalYearButton({ id, name }: { id: string; name: string }) {
  const [state, action] = useActionState<ActionState, FormData>(deleteFiscalYearAction, {});

  return (
    <form
      action={action}
      onSubmit={(event) => {
        const ok = window.confirm(
          `Delete fiscal year ${name}?\n\nThis removes the fiscal year row. It is allowed only when the fiscal year has no records.`,
        );
        if (!ok) event.preventDefault();
      }}
      className="flex flex-col items-end gap-1"
    >
      <input type="hidden" name="id" value={id} />
      <SubmitButton size="sm" variant="outline" pendingText="Deleting...">
        <Trash2 className="h-4 w-4" /> Delete
      </SubmitButton>
      <FormError error={state.error} />
    </form>
  );
}
