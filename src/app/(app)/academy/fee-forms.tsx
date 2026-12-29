"use client";

import { useActionState, useState } from "react";
import { HandCoins, ReceiptText, Undo2, Wallet } from "lucide-react";
import {
  applyAdvanceAction,
  collectFeeAction,
  refundFeeAction,
  waiveFeeAction,
} from "./actions";
import { Field, FormError } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { formatNPR, paisaToInput } from "@/lib/money";

type BankOption = { id: string; name: string };

export type FeeEnrollmentOption = {
  id: string;
  studentId: string;
  label: string;
  duePaisa: number;
};

function BankSelect({ banks }: { banks: BankOption[] }) {
  return (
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
  );
}

export function CollectFeeForm({
  enrollments,
  banks,
  defaultEnrollmentId,
}: {
  enrollments: FeeEnrollmentOption[];
  banks: BankOption[];
  defaultEnrollmentId?: string;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(collectFeeAction, {});
  const initial = enrollments.find((e) => e.id === defaultEnrollmentId) ?? null;
  const [enrollmentId, setEnrollmentId] = useState(initial?.id ?? "");
  const [amount, setAmount] = useState(initial ? paisaToInput(initial.duePaisa) : "");
  const [mode, setMode] = useState<"CASH" | "BANK">("CASH");
  const selected = enrollments.find((e) => e.id === enrollmentId) ?? null;
  const choose = (id: string) => {
    setEnrollmentId(id);
    const e = enrollments.find((x) => x.id === id);
    setAmount(e ? paisaToInput(e.duePaisa) : "");
  };
  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="studentId" value={selected?.studentId ?? ""} />
      <Field label="Student fee">
        <Select name="enrollmentId" value={enrollmentId} onChange={(e) => choose(e.target.value)} required>
          <option value="">Choose student fee...</option>
          {enrollments.map((e) => (
            <option key={e.id} value={e.id}>
              {e.label} — due {formatNPR(e.duePaisa)}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Amount received (Rs.)"
          hint={selected ? `Outstanding ${formatNPR(selected.duePaisa)}. Partial payment is allowed.` : undefined}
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
      {mode === "BANK" && <BankSelect banks={banks} />}
      <Field label="Note (optional)">
        <Input name="note" maxLength={200} placeholder="e.g. first installment" />
      </Field>
      <p className="rounded-md bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        Posts a Receipt voucher: Dr Cash or Bank / Cr 1150 Student Fee Receivable. Cash receipts
        need an open till and show as “Academy fee” in the till.
      </p>
      <FormError error={state.error} />
      <SubmitButton pendingText="Posting receipt...">
        <ReceiptText className="h-4 w-4" /> Record fee receipt
      </SubmitButton>
    </form>
  );
}

export function FeeAdvanceForm({
  students,
  banks,
}: {
  students: Array<{ id: string; name: string }>;
  banks: BankOption[];
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(collectFeeAction, {});
  const [mode, setMode] = useState<"CASH" | "BANK">("CASH");
  return (
    <form action={formAction} className="space-y-4">
      <Field label="Student">
        <Select name="studentId" required defaultValue="">
          <option value="">Choose active student...</option>
          {students.map((s) => (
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
        <Field label="Received in">
          <Select name="mode" value={mode} onChange={(e) => setMode(e.target.value as "CASH" | "BANK")}>
            <option value="CASH">Cash (to till)</option>
            <option value="BANK">Bank account</option>
          </Select>
        </Field>
      </div>
      {mode === "BANK" && <BankSelect banks={banks} />}
      <Field label="Note (optional)">
        <Input name="note" maxLength={200} placeholder="e.g. advance for next batch" />
      </Field>
      <p className="rounded-md bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        Posts a Receipt voucher: Dr Cash or Bank / Cr 2170 Student Fee Advances. Apply it to a fee
        after admission.
      </p>
      <FormError error={state.error} />
      <SubmitButton pendingText="Posting advance...">
        <Wallet className="h-4 w-4" /> Receive advance
      </SubmitButton>
    </form>
  );
}

export function WaiveFeeForm({ enrollments }: { enrollments: FeeEnrollmentOption[] }) {
  const [state, formAction] = useActionState<ActionState, FormData>(waiveFeeAction, {});
  const [amount, setAmount] = useState("");
  const [enrollmentId, setEnrollmentId] = useState("");
  const choose = (id: string) => {
    setEnrollmentId(id);
    const e = enrollments.find((x) => x.id === id);
    setAmount(e ? paisaToInput(e.duePaisa) : "");
  };
  return (
    <form action={formAction} className="space-y-4">
      <Field label="Student fee">
        <Select name="enrollmentId" value={enrollmentId} onChange={(e) => choose(e.target.value)} required>
          <option value="">Choose fee with due...</option>
          {enrollments.map((e) => (
            <option key={e.id} value={e.id}>
              {e.label} — due {formatNPR(e.duePaisa)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Waiver amount (Rs.)">
        <Input
          name="amount"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          inputMode="decimal"
          placeholder="0.00"
          required
        />
      </Field>
      <Field label="Reason / note (optional)">
        <Input name="note" maxLength={200} placeholder="e.g. scholarship" />
      </Field>
      <p className="rounded-md bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        Posts a Journal voucher: Dr 4210 Training Discount / Cr 1150 Student Fee Receivable.
      </p>
      <FormError error={state.error} />
      <SubmitButton pendingText="Saving waiver..." variant="outline">
        <Undo2 className="h-4 w-4" /> Waive fee
      </SubmitButton>
    </form>
  );
}

export function ApplyAdvanceForm({
  students,
  enrollments,
}: {
  students: Array<{ id: string; name: string; advancePaisa: number }>;
  enrollments: FeeEnrollmentOption[];
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(applyAdvanceAction, {});
  const [studentId, setStudentId] = useState("");
  const [enrollmentId, setEnrollmentId] = useState("");
  const [amount, setAmount] = useState("");
  const student = students.find((s) => s.id === studentId) ?? null;
  const options = enrollments.filter((e) => e.studentId === studentId);
  const chooseStudent = (id: string) => {
    setStudentId(id);
    setEnrollmentId("");
    setAmount("");
  };
  const chooseEnrollment = (id: string) => {
    setEnrollmentId(id);
    const e = enrollments.find((x) => x.id === id);
    const s = students.find((x) => x.id === studentId);
    if (e && s) setAmount(paisaToInput(Math.min(e.duePaisa, s.advancePaisa)));
    else if (e) setAmount(paisaToInput(e.duePaisa));
  };
  return (
    <form action={formAction} className="space-y-4">
      <Field label="Student with advance">
        <Select name="studentId" value={studentId} onChange={(e) => chooseStudent(e.target.value)} required>
          <option value="">Choose student...</option>
          {students.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} — advance {formatNPR(s.advancePaisa)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Fee to apply">
        <Select
          name="enrollmentId"
          value={enrollmentId}
          onChange={(e) => chooseEnrollment(e.target.value)}
          required
          disabled={!student}
        >
          <option value="">{student ? "Choose fee with due..." : "Choose a student first"}</option>
          {options.map((e) => (
            <option key={e.id} value={e.id}>
              {e.label} — due {formatNPR(e.duePaisa)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Amount to apply (Rs.)" hint={student ? `Advance balance ${formatNPR(student.advancePaisa)}` : undefined}>
        <Input
          name="amount"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          inputMode="decimal"
          placeholder="0.00"
          required
        />
      </Field>
      <Field label="Note (optional)">
        <Input name="note" maxLength={200} placeholder="Optional" />
      </Field>
      <p className="rounded-md bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        Posts a Journal voucher: Dr 2170 Student Fee Advances / Cr 1150 Student Fee Receivable.
      </p>
      <FormError error={state.error} />
      <SubmitButton pendingText="Applying advance..." variant="outline">
        <HandCoins className="h-4 w-4" /> Apply advance
      </SubmitButton>
    </form>
  );
}

export function RefundFeeForm({
  enrollments,
  banks,
}: {
  enrollments: Array<{ id: string; label: string; paidPaisa: number }>;
  banks: BankOption[];
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(refundFeeAction, {});
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState<"CASH" | "BANK">("CASH");
  const choose = (id: string) => {
    const e = enrollments.find((x) => x.id === id);
    setAmount(e ? paisaToInput(e.paidPaisa) : "");
  };
  return (
    <form action={formAction} className="space-y-4">
      <Field label="Student fee">
        <Select name="enrollmentId" onChange={(e) => choose(e.target.value)} required defaultValue="">
          <option value="">Choose fee with paid amount...</option>
          {enrollments.map((e) => (
            <option key={e.id} value={e.id}>
              {e.label} — paid {formatNPR(e.paidPaisa)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Refund amount (Rs.)">
        <Input
          name="amount"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          inputMode="decimal"
          placeholder="0.00"
          required
        />
      </Field>
      <Field label="Refund by">
        <Select name="mode" value={mode} onChange={(e) => setMode(e.target.value as "CASH" | "BANK")}>
          <option value="CASH">Cash (from till)</option>
          <option value="BANK">Bank account</option>
        </Select>
      </Field>
      {mode === "BANK" && <BankSelect banks={banks} />}
      <Field label="Reason / note (optional)">
        <Input name="note" maxLength={200} placeholder="e.g. course dropped" />
      </Field>
      <p className="rounded-md bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        Posts a Credit Note voucher: Dr 4400 Academy Training Fee Income / Cr Cash or Bank.
      </p>
      <FormError error={state.error} />
      <SubmitButton pendingText="Posting refund..." variant="outline">
        <Undo2 className="h-4 w-4" /> Post refund
      </SubmitButton>
    </form>
  );
}
