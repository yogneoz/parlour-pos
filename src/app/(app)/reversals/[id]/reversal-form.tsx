"use client";

import { useActionState, useState } from "react";
import { RotateCcw } from "lucide-react";
import { reverseVoucherAction } from "../actions";
import { Field, FormError } from "@/components/form-field";
import { BsDateHint } from "@/components/bs-date-hint";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";

export function ReversalForm({
  voucherId,
  voucherNo,
  totalText,
  defaultDate,
  needsTill,
}: {
  voucherId: string;
  voucherNo: string;
  totalText: string;
  defaultDate: string;
  needsTill: boolean;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(reverseVoucherAction, {});
  const [date, setDate] = useState(defaultDate);
  const [reason, setReason] = useState("");

  return (
    <form
      action={formAction}
      className="space-y-4"
      onSubmit={(e) => {
        const ok = window.confirm(
          `Reverse ${voucherNo} for ${totalText}?\n\n` +
            "A new REVERSAL voucher is posted and the original voucher is marked Reversed. " +
            "No voucher is deleted. Stock and till entries are put back where needed.",
        );
        if (!ok) e.preventDefault();
      }}
    >
      <input type="hidden" name="voucherId" value={voucherId} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Reversal date (AD)" hint="Format YYYY-MM-DD">
          <Input
            name="adDate"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            placeholder={defaultDate}
            required
          />
          <BsDateHint value={date} />
        </Field>
        <Field label="Reason (optional)" hint="Added to the reversal voucher narration and shown in reports.">
          <Input
            name="reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={200}
            placeholder="e.g. Wrong customer bill"
          />
        </Field>
      </div>
      {needsTill && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900">
          This voucher moved cash in the till. Open the till first. The reversal adds an opposite
          till entry in the open session.
        </p>
      )}
      <FormError error={state.error} />
      <SubmitButton pendingText="Posting reversal...">
        <RotateCcw className="h-4 w-4" /> Post reversal
      </SubmitButton>
    </form>
  );
}
