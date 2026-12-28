"use client";

import { useActionState } from "react";
import { RotateCcw, Trash2 } from "lucide-react";
import { clearDemoDataAction, resetDemoDataAction } from "./demo-actions";
import { FormError } from "@/components/form-field";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";

export function DemoPanel() {
  const [resetState, resetAction] = useActionState<ActionState, FormData>(
    resetDemoDataAction,
    {},
  );
  const [clearState, clearAction] = useActionState<ActionState, FormData>(
    clearDemoDataAction,
    {},
  );

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <form
        action={resetAction}
        onSubmit={(e) => {
          const ok = window.confirm(
            "Reset all practice data and load fresh demo data?\n\n" +
              "All current sales, purchases, items, parties, stock, tills, vouchers and " +
              "audit history will be removed first. A safety backup will be saved.",
          );
          if (!ok) e.preventDefault();
        }}
        className="flex flex-col gap-3 rounded-lg border bg-background/60 p-4"
      >
        <div>
          <p className="text-sm font-medium">Reset demo data</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Clear everything, then load the demo services, consumables, product, customer,
            vendor, staff, purchase and open till again. Use this to start practice from a
            clean state.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SubmitButton pendingText="Resetting...">
            <RotateCcw className="h-4 w-4" /> Reset demo data
          </SubmitButton>
        </div>
        <FormError error={resetState.error} />
      </form>

      <form
        action={clearAction}
        onSubmit={(e) => {
          const ok = window.confirm(
            "Clear all practice data?\n\n" +
              "All sales, purchases, items, parties, stock, tills, vouchers and audit history " +
              "will be removed. A safety backup will be saved.",
          );
          if (!ok) e.preventDefault();
        }}
        className="flex flex-col gap-3 rounded-lg border bg-background/60 p-4"
      >
        <div>
          <p className="text-sm font-medium">Clear practice data</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Remove all records and leave the app empty, ready for your own items, parties and
            bills. Your logins, shop profile, chart of accounts and backup settings stay.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SubmitButton variant="outline" pendingText="Clearing...">
            <Trash2 className="h-4 w-4" /> Clear practice data
          </SubmitButton>
        </div>
        <FormError error={clearState.error} />
      </form>
    </div>
  );
}
