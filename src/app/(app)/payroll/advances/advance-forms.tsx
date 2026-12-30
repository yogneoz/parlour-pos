"use client";

import { useActionState, useState } from "react";
import { HandCoins, Undo2 } from "lucide-react";
import { giveAdvanceAction, repayAdvanceAction } from "../actions";
import { Field, FormError } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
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
        <SearchableSelect
          name="staffId"
          required
          options={staff.map((s) => ({ value: s.id, label: s.name, keywords: s.name }))}
          placeholder="Choose active staff — search name"
          searchPlaceholder="Search staff name..."
        />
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
          <SearchableSelect
            name="bankAccountId"
            required
            options={banks.map((b) => ({ value: b.id, label: b.name, keywords: b.name }))}
            placeholder="Choose bank account..."
            searchPlaceholder="Search bank account..."
          />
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
        <SearchableSelect
          name="staffId"
          value={staffId}
          onChange={choose}
          options={staff.map((s) => ({
            value: s.id,
            label: `${s.name} — balance ${formatNPR(s.balancePaisa ?? 0)}`,
            keywords: s.name,
          }))}
          placeholder="Choose staff with advance — search name"
          searchPlaceholder="Search staff name..."
          required
        />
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
          <SearchableSelect
            name="bankAccountId"
            required
            options={banks.map((b) => ({ value: b.id, label: b.name, keywords: b.name }))}
            placeholder="Choose bank account..."
            searchPlaceholder="Search bank account..."
          />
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
