"use client";

import { useActionState } from "react";
import { KeyRound } from "lucide-react";
import { Field, FormError } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { changeOwnPinAction } from "./security-actions";

export function PinForm() {
  const [state, formAction] = useActionState<ActionState, FormData>(changeOwnPinAction, {});

  return (
    <form action={formAction} className="space-y-4">
      <Field label="Current PIN">
        <Input
          name="currentPin"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={8}
          required
          placeholder="Your current PIN"
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="New PIN">
          <Input
            name="newPin"
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={8}
            required
            placeholder="4 to 8 digits"
          />
        </Field>
        <Field label="Confirm new PIN">
          <Input
            name="confirmPin"
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={8}
            required
            placeholder="Repeat new PIN"
          />
        </Field>
      </div>
      <FormError error={state.error} />
      <SubmitButton pendingText="Changing PIN...">
        <KeyRound className="h-4 w-4" /> Change my PIN
      </SubmitButton>
    </form>
  );
}
