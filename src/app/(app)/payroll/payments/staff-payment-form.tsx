"use client";

import { useActionState, useState } from "react";
import { HandCoins } from "lucide-react";
import { payStaffAction } from "../actions";
import { Field, FormError } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { formatNPR, parseRupeesToPaisa, paisaToInput } from "@/lib/money";

type PayableStaff = {
  id: string;
  name: string;
  salaryPaisa: number;
  commissionPaisa: number;
};

type BankOption = { id: string; name: string };

function toPaisa(value: string): number {
  if (!value.trim()) return 0;
  try {
    return Math.max(0, parseRupeesToPaisa(value));
  } catch {
    return 0;
  }
}

export function StaffPaymentForm({ staff, banks }: { staff: PayableStaff[]; banks: BankOption[] }) {
  const [state, formAction] = useActionState<ActionState, FormData>(payStaffAction, {});
  const [staffId, setStaffId] = useState("");
  const [salary, setSalary] = useState("");
  const [commission, setCommission] = useState("");
  const [mode, setMode] = useState<"CASH" | "BANK">("CASH");
  const selected = staff.find((s) => s.id === staffId) ?? null;

  const choose = (id: string) => {
    setStaffId(id);
    const s = staff.find((x) => x.id === id);
    setSalary(s && s.salaryPaisa > 0 ? paisaToInput(s.salaryPaisa) : "");
    setCommission(s && s.commissionPaisa > 0 ? paisaToInput(s.commissionPaisa) : "");
  };

  const total = toPaisa(salary) + toPaisa(commission);

  return (
    <form action={formAction} className="space-y-3">
      <Field label="Staff member">
        <SearchableSelect
          name="staffId"
          value={staffId}
          onChange={choose}
          options={staff.map((s) => ({
            value: s.id,
            label: `${s.name} — salary ${formatNPR(s.salaryPaisa)}, commission ${formatNPR(s.commissionPaisa)}`,
            keywords: s.name,
          }))}
          placeholder="Choose staff — search name"
          searchPlaceholder="Search staff name..."
          required
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Salary payment (Rs.)"
          hint={selected ? `Salary payable ${formatNPR(selected.salaryPaisa)}` : "Unpaid salary only."}
        >
          <Input
            name="salary"
            value={salary}
            onChange={(e) => setSalary(e.target.value)}
            inputMode="decimal"
            placeholder="0.00"
          />
        </Field>
        <Field
          label="Commission payment (Rs.)"
          hint={selected ? `Commission payable ${formatNPR(selected.commissionPaisa)}` : "Unpaid commission only."}
        >
          <Input
            name="commission"
            value={commission}
            onChange={(e) => setCommission(e.target.value)}
            inputMode="decimal"
            placeholder="0.00"
          />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Paid by">
          <Select name="mode" value={mode} onChange={(e) => setMode(e.target.value as "CASH" | "BANK")}>
            <option value="CASH">Cash (from till)</option>
            <option value="BANK">Bank account</option>
          </Select>
        </Field>
        {mode === "BANK" && (
          <Field
            label="Bank account"
            hint={banks.length === 0 ? "No bank accounts yet. Add one under Bank Accounts." : undefined}
          >
            <SearchableSelect
              name="bankAccountId"
              required
              options={banks.map((b) => ({ value: b.id, label: b.name, keywords: b.name }))}
              placeholder="Choose bank account..."
              searchPlaceholder="Search bank account..."
            />
          </Field>
        )}
      </div>
      <Field label="Note (optional)">
        <Input name="note" maxLength={200} placeholder="e.g. Poush salary and commission" />
      </Field>
      <p className="rounded-md bg-muted/60 px-2.5 py-1.5 text-[11px] leading-snug text-muted-foreground">
        Posts a Payment voucher: Dr 2160 salary payable and/or Dr 2150 commission payable / Cr
        Cash or Bank. Total: <span className="font-semibold text-foreground">{formatNPR(total)}</span>.
        Cash payments need an open till.
      </p>
      <FormError error={state.error} />
      <SubmitButton className="w-full sm:w-auto" pendingText="Posting payment...">
        <HandCoins className="h-4 w-4" /> Pay staff
      </SubmitButton>
    </form>
  );
}
