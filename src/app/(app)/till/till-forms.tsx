"use client";

import { useActionState, useState } from "react";
import { addMovementAction, closeTillAction, openTillAction } from "./actions";
import { Field, FormError } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { DENOMINATIONS, denomTotalPaisa } from "@/lib/till";
import { formatNPR, paisaToInput, parseRupeesToPaisa } from "@/lib/money";
import { cn } from "@/lib/utils";

type Denoms = Record<number, string>;

function denomsTotalPaisa(denoms: Denoms): number {
  return denomTotalPaisa(
    DENOMINATIONS.map((rupees) => ({
      rupees,
      qty: Math.max(0, Math.floor(Number(denoms[rupees] || "0") || 0)),
    })),
  );
}

function DenomCounter({
  denoms,
  onChange,
}: {
  denoms: Denoms;
  onChange: (rupees: number, value: string) => void;
}) {
  return (
    <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
      {DENOMINATIONS.map((r) => (
        <label key={r} className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">Rs. {r}</span>
          <Input
            name={`denom_${r}`}
            value={denoms[r] ?? ""}
            onChange={(e) => onChange(r, e.target.value.replace(/\D/g, "").slice(0, 7))}
            inputMode="numeric"
            placeholder="0"
            className="h-9"
          />
        </label>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Account picker for the opening float and closing handover
// ---------------------------------------------------------------------------

function TillAccountSelect({
  accounts,
  name,
  value,
  onChange,
  label,
  hint,
}: {
  accounts: AccountOption[];
  name: string;
  value: string;
  onChange: (value: string) => void;
  label: string;
  hint: string;
}) {
  const isCashLike = (a: AccountOption) => a.isCash || a.isBank;
  const groups = [
    { label: "Cash & Bank", items: accounts.filter(isCashLike) },
    { label: "Other accounts", items: accounts.filter((a) => !isCashLike(a)) },
  ];
  return (
    <Field label={label} hint={hint}>
      <Select name={name} value={value} onChange={(e) => onChange(e.target.value)} required>
        <option value="">Choose account</option>
        {groups
          .filter((group) => group.items.length > 0)
          .map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.items.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} — {a.name}
                </option>
              ))}
            </optgroup>
          ))}
      </Select>
    </Field>
  );
}

// ---------------------------------------------------------------------------
// Open till
// ---------------------------------------------------------------------------

export function OpenTillForm({
  accounts,
  defaultAccountId,
}: {
  accounts: AccountOption[];
  defaultAccountId: string;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(openTillAction, {});
  const [denoms, setDenoms] = useState<Denoms>({});
  const [float, setFloat] = useState("");
  const [sourceAccountId, setSourceAccountId] = useState(defaultAccountId);

  const denomTotal = denomsTotalPaisa(denoms);
  const useDenoms = denomTotal > 0;
  const floatValue = useDenoms ? paisaToInput(denomTotal) : float;

  return (
    <form action={formAction} className="space-y-4">
      <div className="space-y-2">
        <p className="text-sm font-medium">Opening float — denomination count (optional)</p>
        <DenomCounter
          denoms={denoms}
          onChange={(r, v) => setDenoms((d) => ({ ...d, [r]: v }))}
        />
        <p className="text-xs text-muted-foreground">
          Count the notes and coins in the drawer. The float below fills in from the count.
        </p>
      </div>

      <Field
        label="Opening cash float (Rs.)"
        hint={useDenoms ? "From the denomination count." : "Type the float amount, or use the counter above."}
      >
        <Input
          name="openingFloat"
          value={floatValue}
          onChange={(e) => setFloat(e.target.value)}
          readOnly={useDenoms}
          inputMode="decimal"
          placeholder="0.00"
          className={cn(useDenoms && "bg-muted/50")}
        />
      </Field>

      <TillAccountSelect
        accounts={accounts}
        name="sourceAccountId"
        value={sourceAccountId}
        onChange={setSourceAccountId}
        label="Opening float comes from"
        hint="Source account for the float: Cash in Till is debited and this account is credited. No voucher is posted when the float is 0."
      />

      <FormError error={state.error} />
      <SubmitButton pendingText="Opening till...">Open Till</SubmitButton>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Cash in / cash out against the open till
// ---------------------------------------------------------------------------

export type AccountOption = {
  id: string;
  code: string;
  name: string;
  type: string;
  classification: string;
  isCash: boolean;
  isBank: boolean;
};

export function MovementForm({
  sessionId,
  accounts,
}: {
  sessionId: string;
  accounts: AccountOption[];
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(addMovementAction, {});
  const [type, setType] = useState("CASH_OUT");
  const [amount, setAmount] = useState("");
  const [accountId, setAccountId] = useState("");
  const [note, setNote] = useState("");

  const isCashLike = (a: AccountOption) => a.isCash || a.isBank;
  const groups = [
    { label: "Cash & Bank", items: accounts.filter(isCashLike) },
    {
      label: "Expenses",
      items: accounts.filter((a) => !isCashLike(a) && (a.type === "EXPENSE" || a.type === "COGS")),
    },
    {
      label: "Equity & Income",
      items: accounts.filter((a) => !isCashLike(a) && (a.type === "EQUITY" || a.type === "INCOME")),
    },
    {
      label: "Other ledgers",
      items: accounts.filter(
        (a) =>
          !isCashLike(a) &&
          !["EXPENSE", "COGS", "EQUITY", "INCOME"].includes(a.type),
      ),
    },
  ].filter((g) => g.items.length > 0);

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="sessionId" value={sessionId} />

      <Field label="Direction">
        <Select name="type" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="CASH_OUT">Cash out — bank deposit or petty expense</option>
          <option value="CASH_IN">Cash in — cash added to the drawer</option>
        </Select>
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Amount (Rs.)">
          <Input
            name="amount"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="decimal"
            placeholder="0.00"
            required
          />
        </Field>
        <Field label={type === "CASH_OUT" ? "Against account (where cash went)" : "Against account (where cash came from)"}>
          <Select
            name="accountId"
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            required
          >
            <option value="">Choose account...</option>
            {groups.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.items.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} — {a.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </Field>
      </div>

      <Field label="Note" hint="Optional. Example: deposited at bank, bought cleaning items.">
        <Input
          name="note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={200}
          placeholder="e.g. Daily cash deposit"
        />
      </Field>

      <p className="rounded-md bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        Each movement posts a balanced voucher: cash drop or withdrawal → Contra; cash out for an
        expense → Payment; cash in → Receipt. Voucher numbers are automatic.
      </p>

      <FormError error={state.error} />
      <SubmitButton pendingText="Posting...">Record movement</SubmitButton>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Close till & reconcile
// ---------------------------------------------------------------------------

export function CloseTillForm({
  sessionId,
  expectedPaisa,
  accounts,
  defaultAccountId,
}: {
  sessionId: string;
  expectedPaisa: number;
  accounts: AccountOption[];
  defaultAccountId: string;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(closeTillAction, {});
  const [denoms, setDenoms] = useState<Denoms>({});
  const [actual, setActual] = useState("");
  const [note, setNote] = useState("");
  const [destinationAccountId, setDestinationAccountId] = useState(defaultAccountId);

  const denomTotal = denomsTotalPaisa(denoms);
  const useDenoms = denomTotal > 0;
  const actualValue = useDenoms ? paisaToInput(denomTotal) : actual;

  let actualPaisa: number | null = null;
  try {
    actualPaisa = actualValue.trim() ? parseRupeesToPaisa(actualValue) : null;
  } catch {
    actualPaisa = null;
  }
  const difference = actualPaisa === null ? null : actualPaisa - expectedPaisa;

  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        if (!window.confirm("Close this till and lock the day? This cannot be undone.")) {
          e.preventDefault();
        }
      }}
      className="space-y-4"
    >
      <input type="hidden" name="sessionId" value={sessionId} />

      <div className="space-y-2">
        <p className="text-sm font-medium">Closing count — denominations (optional)</p>
        <DenomCounter
          denoms={denoms}
          onChange={(r, v) => setDenoms((d) => ({ ...d, [r]: v }))}
        />
      </div>

      <Field
        label="Actual physical cash (Rs.)"
        hint={useDenoms ? "From the denomination count." : "Count the cash in the drawer and type the total."}
      >
        <Input
          name="actualCash"
          value={actualValue}
          onChange={(e) => setActual(e.target.value)}
          readOnly={useDenoms}
          inputMode="decimal"
          placeholder="0.00"
          required
          className={cn(useDenoms && "bg-muted/50")}
        />
      </Field>

      <div className="space-y-2 rounded-lg border bg-muted/40 p-4 text-sm">
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">Expected cash</span>
          <span className="font-mono font-medium">{formatNPR(expectedPaisa)}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">Actual physical cash</span>
          <span className="font-mono font-medium">
            {actualPaisa === null ? "—" : formatNPR(actualPaisa)}
          </span>
        </div>
        <div className="flex items-center justify-between border-t pt-2">
          <span className="font-medium">Difference</span>
          {difference === null ? (
            <span className="text-xs text-muted-foreground">Enter actual cash</span>
          ) : difference === 0 ? (
            <span className="font-medium text-success">Balanced — no voucher needed</span>
          ) : difference > 0 ? (
            <span className="font-mono font-semibold text-success">
              Over by {formatNPR(difference)}
            </span>
          ) : (
            <span className="font-mono font-semibold text-destructive">
              Short by {formatNPR(-difference)}
            </span>
          )}
        </div>
      </div>

      <TillAccountSelect
        accounts={accounts}
        name="destinationAccountId"
        value={destinationAccountId}
        onChange={setDestinationAccountId}
        label="Closing cash handed over to"
        hint="The counted cash is posted out of Cash in Till to this account. Over/short, if any, is posted first. No handover voucher is posted when the cash is 0."
      />

      <Field label="Closing note" hint="Optional. Explain any cash difference.">
        <Input
          name="closeNote"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={300}
          placeholder="e.g. Rs. 5 short, change given by mistake"
        />
      </Field>

      <p className="text-xs leading-relaxed text-muted-foreground">
        Closing locks this till. Any over/short is posted to 6060 Cash Over/Short with a TILL_CLOSE
        voucher. The opening float of the next till is the cash actually counted now.
      </p>

      <FormError error={state.error} />
      <SubmitButton pendingText="Closing...">Close Till &amp; Lock Day</SubmitButton>
    </form>
  );
}
