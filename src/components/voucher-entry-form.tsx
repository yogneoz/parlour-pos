"use client";

import { useActionState, useRef, useState } from "react";
import { Plus, Scale, Trash2 } from "lucide-react";
import { Field, FormError } from "@/components/form-field";
import { BsDateHint } from "@/components/bs-date-hint";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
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

  const groupedAccounts = ACCOUNT_TYPE_ORDER.map((type) => ({
    type,
    label: ACCOUNT_TYPE_LABELS[type] ?? type,
    items: accounts.filter((a) => a.type === type),
  })).filter((group) => group.items.length > 0);

  return (
    <form action={formAction} className="space-y-5">
      <input type="hidden" name="lines" value={payload} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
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
        <Field label="Voucher date (AD)" hint="Format YYYY-MM-DD">
          <Input
            name="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            placeholder="2026-12-27"
            required
          />
          <BsDateHint value={date} />
        </Field>
        <Field label="Narration" className="sm:col-span-2" hint="Required. Explain why this entry is posted.">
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

      <Field
        label="Party (optional)"
        hint="Link a customer to Accounts Receivable (1100) lines, or a vendor to Accounts Payable (2000) lines."
      >
        <Select name="party" value={party} onChange={(e) => setParty(e.target.value)}>
          <option value="">No party</option>
          {customers.length > 0 && (
            <optgroup label="Customers">
              {customers.map((c) => (
                <option key={c.id} value={`CUSTOMER:${c.id}`}>
                  {c.name}
                </option>
              ))}
            </optgroup>
          )}
          {vendors.length > 0 && (
            <optgroup label="Vendors">
              {vendors.map((v) => (
                <option key={v.id} value={`VENDOR:${v.id}`}>
                  {v.name}
                </option>
              ))}
            </optgroup>
          )}
        </Select>
      </Field>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-medium">Debit and credit lines</p>
            <p className="text-xs text-muted-foreground">
              Every line takes one account and either a debit or a credit. At least two lines are
              needed and total debits must equal total credits.
            </p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={addLine}>
            <Plus className="h-3.5 w-3.5" />
            Add line
          </Button>
        </div>

        {lines.map((l, index) => (
          <Card key={l.key}>
            <CardContent className="grid gap-3 p-3 sm:grid-cols-12 sm:items-end">
              <Field label={`Line ${index + 1}: account`} className="sm:col-span-6">
                <Select
                  value={l.accountId}
                  onChange={(e) => updateLine(l.key, { accountId: e.target.value })}
                  aria-label={`Account for line ${index + 1}`}
                >
                  <option value="">Choose ledger account...</option>
                  {groupedAccounts.map((group) => (
                    <optgroup key={group.type} label={group.label}>
                      {group.items.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code} — {a.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </Select>
              </Field>
              <Field label="Debit (Rs.)" className="sm:col-span-2">
                <Input
                  value={l.debit}
                  onChange={(e) => updateAmount(l.key, "debit", e.target.value)}
                  inputMode="decimal"
                  placeholder="0.00"
                  aria-label={`Debit for line ${index + 1}`}
                />
              </Field>
              <Field label="Credit (Rs.)" className="sm:col-span-2">
                <Input
                  value={l.credit}
                  onChange={(e) => updateAmount(l.key, "credit", e.target.value)}
                  inputMode="decimal"
                  placeholder="0.00"
                  aria-label={`Credit for line ${index + 1}`}
                />
              </Field>
              <div className="sm:col-span-2 sm:text-right">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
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

      <div className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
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
          <p className="text-xs text-muted-foreground">
            {currentKind.summary} Cash in Till is not available here: use Till → Cash in / cash out
            for drawer cash.
          </p>
          {lineError && <p className="text-xs text-destructive">{lineError}</p>}
        </div>
        <SubmitButton
          className="h-11 sm:min-w-52"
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
