"use client";

import { useActionState, useState } from "react";
import { HandCoins, Undo2 } from "lucide-react";
import { giveAdvanceAction, repayAdvanceAction } from "../actions";
import { Field, FormError } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { formatNPR, paisaToInput } from "@/lib/money";

type StaffOption = { id: string; name: string; balancePaisa?: number };
type BankOption = { id: string; name: string };

export function GiveAdvanceForm({ staff, banks }: { staff: StaffOption[]; banks: BankOption[] }) {
  const [state, formAction] = useActionState<ActionState, FormData>(giveAdvanceAction, {});
  const [mode, setMode] = useState<"CASH" | "BANK">("CASH");
  return (
    <form action={formAction} className="space-y-4">
      <Field label="Staff member">
        <Select name="staffId" required defaultValue="">
          <option value="">Choose active staff...</option>
          {staff.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Advance amount (Rs.)">
          <Input name="amount" inputMode="decimal" placeholder="0.00" required />
        </Field>
        <Field label="Paid by">
          <Select name="mode" value={mode} onChange={(e) => setMode(e.target.value as "CASH" | "BANK")}>
            <option value="CASH">Cash (from till)</option>
            <option value="BANK">Bank account</option>
          </Select>
        </Field>
      </div>
      {mode === "BANK" && (
        <Field label="Bank account" hint={banks.length === 0 ? "Add a bank account first." : undefined}>
          <Select name="bankAccountId" required defaultValue="">
            <option value="">Choose bank account...</option>
            {banks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field label="Note (optional)">
        <Input name="note" maxLength={200} placeholder="e.g. Festival advance" />
      </Field>
      <p className="rounded-md bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        Posts a Payment voucher: Dr 1300 Staff Advances / Cr Cash or Bank. Recover it from a
        payroll run or record a cash repayment here.
      </p>
      <FormError error={state.error} />
      <SubmitButton pendingText="Saving advance...">
        <HandCoins className="h-4 w-4" /> Give advance
      </SubmitButton>
    </form>
  );
}

export function RepayAdvanceForm({ staff, banks }: { staff: StaffOption[]; banks: BankOption[] }) {
  const [state, formAction] = useActionState<ActionState, FormData>(repayAdvanceAction, {});
  const [staffId, setStaffId] = useState("");
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState<"CASH" | "BANK">("CASH");
  const selected = staff.find((s) => s.id === staffId) ?? null;
  const choose = (id: string) => {
    setStaffId(id);
    const s = staff.find((x) => x.id === id);
    setAmount(s?.balancePaisa ? paisaToInput(s.balancePaisa) : "");
  };
  return (
    <form action={formAction} className="space-y-4">
      <Field label="Staff member">
        <Select name="staffId" value={staffId} onChange={(e) => choose(e.target.value)} required>
          <option value="">Choose staff with advance...</option>
          {staff.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} — balance {formatNPR(s.balancePaisa ?? 0)}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Repayment amount (Rs.)"
          hint={selected ? `Advance balance ${formatNPR(selected.balancePaisa ?? 0)}` : "Partial repayment is allowed."}
        >
          <Input
            name="amount"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="decimal"
            placeholder="0.00"
            required
          />
        </Field>
        <Field label="Received in">
          <Select name="mode" value={mode} onChange={(e) => setMode(e.target.value as "CASH" | "BANK")}>
            <option value="CASH">Cash (to till)</option>
            <option value="BANK">Bank account</option>
          </Select>
        </Field>
      </div>
      {mode === "BANK" && (
        <Field label="Bank account" hint={banks.length === 0 ? "Add a bank account first." : undefined}>
          <Select name="bankAccountId" required defaultValue="">
            <option value="">Choose bank account...</option>
            {banks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field label="Note (optional)">
        <Input name="note" maxLength={200} placeholder="e.g. Cash repayment" />
      </Field>
      <p className="rounded-md bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        Posts a Receipt voucher: Dr Cash or Bank / Cr 1300 Staff Advances.
      </p>
      <FormError error={state.error} />
      <SubmitButton pendingText="Saving repayment...">
        <Undo2 className="h-4 w-4" /> Record repayment
      </SubmitButton>
    </form>
  );
}
