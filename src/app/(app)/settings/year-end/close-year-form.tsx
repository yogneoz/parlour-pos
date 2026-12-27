"use client";

import { useActionState } from "react";
import { LockKeyhole } from "lucide-react";
import { closeFiscalYearAction } from "./actions";
import { FormError } from "@/components/form-field";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";

export function CloseYearForm({ fiscalYear, lastBsDate }: { fiscalYear: string; lastBsDate: string }) {
  const [state, formAction] = useActionState<ActionState, FormData>(closeFiscalYearAction, {});
  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        const ok = window.confirm(
          `Close fiscal year ${fiscalYear}?\n\nIncome, COGS and expense balances move to Retained Earnings. ` +
            "After closing, no new voucher, reversal or backdated entry can be posted in this year.",
        );
        if (!ok) e.preventDefault();
      }}
      className="flex flex-col gap-2 sm:flex-row sm:items-center"
    >
      <input type="hidden" name="fiscalYear" value={fiscalYear} />
      <SubmitButton variant="outline" pendingText="Closing year...">
        <LockKeyhole className="h-4 w-4" /> Close {fiscalYear} (ends {lastBsDate} BS)
      </SubmitButton>
      <FormError error={state.error} />
    </form>
  );
}
