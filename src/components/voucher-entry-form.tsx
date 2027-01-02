"use client";

import { useActionState, useRef, useState } from "react";
import { Plus, Scale, Trash2 } from "lucide-react";
import { Field, FormError } from "@/components/form-field";
import { BsDateHint } from "@/components/bs-date-hint";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { formatNPR, parseRupeesToPaisa } from "@/lib/money";

export type VoucherEntryKind = "JOURNAL" | "EXPENSE" | "CREDIT_NOTE" | "DEBIT_NOTE";

export type VoucherKindConfig = {
  value: VoucherEntryKind;
  label: string;
  button: string;
  summary: string;
};

type AccountOption = { id: string; code: string; name: string; type: string };
type PartyOption = { id: string; name: string };
type Line = { key: number; accountId: string; debit: string; credit: string };

function parseAmount(text: string): number | null {
  if (text.trim() === "") return 0;
  try {
    const value = parseRupeesToPaisa(text.trim());
    return value >= 0 ? value : null;
  } catch {
    return null;
  }
}

const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  ASSET: "Assets",
  LIABILITY: "Liabilities",
  EQUITY: "Equity",
  INCOME: "Income",
  COGS: "Cost of goods sold",
  EXPENSE: "Expenses",
};
const ACCOUNT_TYPE_ORDER = ["ASSET", "LIABILITY", "EQUITY", "INCOME", "COGS", "EXPENSE"];

function buildEntry(
  lines: Line[],
  accountById: Map<string, AccountOption>,
  kind: VoucherEntryKind,
  partyType: string,
) {
  let lineError: string | null = null;
  let totalDebit = 0;
  let totalCredit = 0;
  let hasExpenseDebit = false;
  let touchesReceivable = false;
  let touchesPayable = false;

  const prepared = lines.map((l) => {
    const debitPaisa = parseAmount(l.debit);
    const creditPaisa = parseAmount(l.credit);
    const debit = debitPaisa ?? 0;
    const credit = creditPaisa ?? 0;
    const account = accountById.get(l.accountId);
    if (debitPaisa === null || creditPaisa === null) {
      lineError = lineError ?? "Enter valid amounts (0 or more).";
    }
    if (!account) lineError = lineError ?? "Choose an account on every line.";
    if (debit > 0 && credit > 0) {
      lineError = lineError ?? "A line can have a debit or a credit, not both.";
    }
    if (debit === 0 && credit === 0) {
      lineError = lineError ?? "Every line needs a debit or a credit amount.";
    }
    if (account) {
      if (account.code === "1100") touchesReceivable = true;
      if (account.code === "2000") touchesPayable = true;
      if (debit > 0 && (account.type === "EXPENSE" || account.type === "COGS")) {
        hasExpenseDebit = true;
      }
    }
    totalDebit += debit;
    totalCredit += credit;
    return { accountId: l.accountId, debitPaisa: debit, creditPaisa: credit };
  });

  if (!lineError && totalDebit <= 0) {
    lineError = "Enter at least one debit line and one credit line.";
  }
  if (!lineError && totalDebit !== totalCredit) {
    lineError = `Voucher is not balanced. Debit ${formatNPR(totalDebit)} and credit ${formatNPR(
      totalCredit,
    )} must match.`;
  }
  if (!lineError && kind === "EXPENSE" && !hasExpenseDebit) {
    lineError = "An expense voucher needs a debit on an expense or cost account.";
  }
  if (!lineError && partyType === "CUSTOMER" && !touchesReceivable) {
    lineError = "A customer party needs a line on Accounts Receivable (1100).";
  }
  if (!lineError && partyType === "VENDOR" && !touchesPayable) {
    lineError = "A vendor party needs a line on Accounts Payable (2000).";
  }
  if (!lineError && touchesReceivable && touchesPayable) {
    lineError = "A manual voucher cannot mix Accounts Receivable (1100) and Accounts Payable (2000).";
  }
  if (!lineError && touchesReceivable && partyType !== "CUSTOMER") {
    lineError = "Choose a Customer party for Accounts Receivable (1100) lines.";
  }
  if (!lineError && touchesPayable && partyType !== "VENDOR") {
    lineError = "Choose a Vendor party for Accounts Payable (2000) lines.";
  }

  return { lineError, totalDebit, totalCredit, prepared };
}

export function VoucherEntryForm({
  action,
  kinds,
  defaultKind,
  kindHint,
  accounts,
  customers,
  vendors,
  defaultDate,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  kinds: VoucherKindConfig[];
  defaultKind: VoucherEntryKind;
  kindHint: string;
  accounts: AccountOption[];
  customers: PartyOption[];
  vendors: PartyOption[];
  defaultDate: string;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(action, {});
  const [kind, setKind] = useState<VoucherEntryKind>(defaultKind);
  const [date, setDate] = useState(defaultDate);
  const [narration, setNarration] = useState("");
  const [party, setParty] = useState("");
  const [lines, setLines] = useState<Line[]>([
    { key: 1, accountId: "", debit: "", credit: "" },
    { key: 2, accountId: "", debit: "", credit: "" },
  ]);
  const keyRef = useRef(3);

  const accountById = new Map(accounts.map((a) => [a.id, a]));

  const updateLine = (key: number, patch: Partial<Line>) =>
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const updateAmount = (key: number, side: "debit" | "credit", value: string) => {
    const amount = parseAmount(value);
    const other = side === "debit" ? "credit" : "debit";
    setLines((prev) =>
      prev.map((l) =>
        l.key === key
          ? { ...l, [side]: value, ...(amount !== null && amount > 0 ? { [other]: "" } : {}) }
          : l,
      ),
    );
  };
  const addLine = () => {
    setLines((prev) => [...prev, { key: keyRef.current++, accountId: "", debit: "", credit: "" }]);
  };
  const removeLine = (key: number) =>
    setLines((prev) => (prev.length > 2 ? prev.filter((l) => l.key !== key) : prev));

  const partyType = party.split(":")[0];
  const { lineError, totalDebit, totalCredit, prepared } = buildEntry(
    lines,
    accountById,
    kind,
    partyType,
  );
  const difference = totalDebit - totalCredit;
  const canSubmit = narration.trim() !== "" && date.trim() !== "" && !lineError;
  const payload = JSON.stringify(prepared);
  const currentKind = kinds.find((k) => k.value === kind) ?? {
    value: kind,
    label: kind,
    button: "Post voucher",
    summary: "",
  };

  const accountOptions = ACCOUNT_TYPE_ORDER.flatMap((type) =>
    accounts
      .filter((a) => a.type === type)
      .map((a) => ({
        value: a.id,
        label: `${a.code} — ${a.name}`,
        keywords: `${a.code} ${a.name} ${ACCOUNT_TYPE_LABELS[type] ?? type}`,
      })),
  );
  const partyOptions = [
    ...customers.map((c) => ({
      value: `CUSTOMER:${c.id}`,
      label: `Customer · ${c.name}`,
      keywords: `customer ${c.name}`,
    })),
    ...vendors.map((v) => ({
      value: `VENDOR:${v.id}`,
      label: `Vendor · ${v.name}`,
      keywords: `vendor ${v.name}`,
    })),
  ];

  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="lines" value={payload} />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Voucher type" hint={kindHint}>
          <Select
            name="kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as VoucherEntryKind)}
          >
            {kinds.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Voucher date (AD)">
          <Input
            name="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            placeholder="2026-12-27"
            required
          />
          <BsDateHint value={date} />
        </Field>
        <Field
          label="Party (required for 1100 or 2000 lines)"
          className="sm:col-span-2"
          hint="Customer is required when a line uses Accounts Receivable (1100). Vendor is required when a line uses Accounts Payable (2000)."
        >
          <SearchableSelect
            name="party"
            value={party}
            onChange={setParty}
            options={partyOptions}
            placeholder="No party (not for AR/AP)"
            searchPlaceholder="Search customer or vendor..."
          />
        </Field>
        <Field label="Narration" className="sm:col-span-2 lg:col-span-4">
          <Input
            name="narration"
            value={narration}
            onChange={(e) => setNarration(e.target.value)}
            maxLength={300}
            placeholder="Example: Rent paid for Poush, or stock correction"
            required
          />
        </Field>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold">Debit and credit lines</p>
            <p className="text-[11px] leading-snug text-muted-foreground">
              One account per line, with a debit or a credit. Total debits must equal total
              credits.
            </p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={addLine}>
            <Plus className="h-3.5 w-3.5" />
            Add line
          </Button>
        </div>

        {lines.map((l, index) => (
          <Card key={l.key} className="shadow-none">
            <CardContent className="grid grid-cols-3 items-end gap-2 p-2.5 sm:grid-cols-12 sm:gap-3">
              <Field label={`Line ${index + 1}: account`} className="col-span-3 sm:col-span-6">
                <SearchableSelect
                  value={l.accountId}
                  onChange={(id) => updateLine(l.key, { accountId: id })}
                  options={accountOptions}
                  placeholder="Choose account"
                  searchPlaceholder="Search account code or name..."
                  aria-label={`Account for line ${index + 1}`}
                />
              </Field>
              <Field label="Debit (Rs.)" className="col-span-1 sm:col-span-2">
                <Input
                  value={l.debit}
                  onChange={(e) => updateAmount(l.key, "debit", e.target.value)}
                  inputMode="decimal"
                  placeholder="0.00"
                  aria-label={`Debit for line ${index + 1}`}
                />
              </Field>
              <Field label="Credit (Rs.)" className="col-span-1 sm:col-span-2">
                <Input
                  value={l.credit}
                  onChange={(e) => updateAmount(l.key, "credit", e.target.value)}
                  inputMode="decimal"
                  placeholder="0.00"
                  aria-label={`Credit for line ${index + 1}`}
                />
              </Field>
              <div className="col-span-1 flex justify-end sm:col-span-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  onClick={() => removeLine(l.key)}
                  disabled={lines.length <= 2}
                  aria-label={`Remove line ${index + 1}`}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="flex flex-col gap-2 rounded-lg border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span>
              <span className="text-xs uppercase tracking-wide text-muted-foreground">Debit </span>
              <span className="font-mono font-semibold">{formatNPR(totalDebit)}</span>
            </span>
            <span>
              <span className="text-xs uppercase tracking-wide text-muted-foreground">Credit </span>
              <span className="font-mono font-semibold">{formatNPR(totalCredit)}</span>
            </span>
            {difference === 0 && totalDebit > 0 ? (
              <Badge variant="success" className="gap-1">
                <Scale className="h-3 w-3" /> Balanced
              </Badge>
            ) : (
              <Badge variant={difference === 0 ? "muted" : "warning"}>
                {difference === 0
                  ? "Enter lines"
                  : `Out of balance by ${formatNPR(Math.abs(difference))}`}
              </Badge>
            )}
          </div>
          <p className="text-[11px] leading-snug text-muted-foreground">
            {currentKind.summary} Cash in Till, customer/staff advances, other control accounts and
            QR settlement accounts are not available here: use their own transaction screens.
          </p>
          {lineError && <p className="text-[11px] text-destructive">{lineError}</p>}
        </div>
        <SubmitButton
          className="w-full sm:w-auto sm:min-w-44"
          disabled={!canSubmit}
          pendingText="Posting voucher..."
        >
          {currentKind.button}
        </SubmitButton>
      </div>
      <FormError error={state.error} />
    </form>
  );
}
