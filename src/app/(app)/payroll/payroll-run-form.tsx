"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { Save } from "lucide-react";
import { createPayrollRunAction } from "./actions";
import { Field, FormError } from "@/components/form-field";
import { DateInputWithBs } from "@/components/bs-date-hint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { formatNPR, parseRupeesToPaisa } from "@/lib/money";

export type PayrollStaffRow = {
  id: string;
  name: string;
  staffCode: string;
  defaultBasic: string;
  advanceBalancePaisa: number;
  commissionBalancePaisa: number;
};

type LineValues = { basic: string; allowance: string; recovery: string; tds: string };

function toPaisa(value: string): number {
  if (!value.trim()) return 0;
  try {
    return Math.max(0, parseRupeesToPaisa(value));
  } catch {
    return 0;
  }
}

export function PayrollRunForm({
  year,
  month,
  periodLabel,
  adDateDefault,
  rows,
}: {
  year: number;
  month: number;
  periodLabel: string;
  adDateDefault: string;
  rows: PayrollStaffRow[];
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(createPayrollRunAction, {});
  const [values, setValues] = useState<Record<string, LineValues>>(() =>
    Object.fromEntries(
      rows.map((r) => [r.id, { basic: r.defaultBasic, allowance: "", recovery: "", tds: "" }]),
    ),
  );
  const update = (id: string, key: keyof LineValues, value: string) => {
    setValues((prev) => ({ ...prev, [id]: { ...prev[id], [key]: value } }));
  };

  let basicTotal = 0;
  let allowanceTotal = 0;
  let recoveryTotal = 0;
  let tdsTotal = 0;
  for (const r of rows) {
    const v = values[r.id] ?? { basic: "", allowance: "", recovery: "", tds: "" };
    basicTotal += toPaisa(v.basic);
    allowanceTotal += toPaisa(v.allowance);
    recoveryTotal += toPaisa(v.recovery);
    tdsTotal += toPaisa(v.tds);
  }
  const netTotal = basicTotal + allowanceTotal - recoveryTotal - tdsTotal;

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="periodYear" value={year} />
      <input type="hidden" name="periodMonth" value={month} />

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Posting date (AD)" hint={`Voucher and payroll number post on this date. Period: ${periodLabel}.`}>
          <DateInputWithBs type="date" name="adDate" defaultValue={adDateDefault} />
        </Field>
        <Field label="Note (optional)" hint="Shown on the payroll run and voucher narration.">
          <Input name="note" maxLength={200} placeholder="e.g. Poush salary" />
        </Field>
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[820px] text-sm">
          <thead>
            <tr className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-3 py-1.5 font-medium">Staff</th>
              <th className="px-2 py-1.5 text-right font-medium">Basic salary</th>
              <th className="px-2 py-1.5 text-right font-medium">Allowance / bonus</th>
              <th className="px-2 py-1.5 text-right font-medium">Advance recovery</th>
              <th className="px-2 py-1.5 text-right font-medium">TDS</th>
              <th className="px-3 py-1.5 text-right font-medium">Net salary</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const v = values[r.id] ?? { basic: "", allowance: "", recovery: "", tds: "" };
              const net = toPaisa(v.basic) + toPaisa(v.allowance) - toPaisa(v.recovery) - toPaisa(v.tds);
              return (
                <tr key={r.id} className="border-t align-top">
                  <td className="px-3 py-1.5">
                    <input type="hidden" name="staffId" value={r.id} />
                    <p className="font-medium">{r.name}</p>
                    <p className="font-mono text-xs text-muted-foreground">{r.staffCode || "—"}</p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Advance {formatNPR(r.advanceBalancePaisa)} · Commission {formatNPR(r.commissionBalancePaisa)}
                    </p>
                  </td>
                  <td className="px-2 py-1.5">
                    <Input
                      name={`basic_${r.id}`}
                      value={v.basic}
                      onChange={(e) => update(r.id, "basic", e.target.value)}
                      inputMode="decimal"
                      aria-label={`${r.name} basic salary`}
                      placeholder="0.00"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <Input
                      name={`allowance_${r.id}`}
                      value={v.allowance}
                      onChange={(e) => update(r.id, "allowance", e.target.value)}
                      inputMode="decimal"
                      aria-label={`${r.name} allowance`}
                      placeholder="0.00"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <Input
                      name={`recovery_${r.id}`}
                      value={v.recovery}
                      onChange={(e) => update(r.id, "recovery", e.target.value)}
                      inputMode="decimal"
                      aria-label={`${r.name} advance recovery`}
                      placeholder="0.00"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <Input
                      name={`tds_${r.id}`}
                      value={v.tds}
                      onChange={(e) => update(r.id, "tds", e.target.value)}
                      inputMode="decimal"
                      aria-label={`${r.name} TDS`}
                      placeholder="0.00"
                    />
                  </td>
                  <td className="px-3 py-1.5 text-right font-mono text-xs font-semibold">
                    {formatNPR(Math.max(net, 0))}
                    {net < 0 && <span className="block text-[11px] text-destructive">Negative</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t bg-muted/30 font-mono text-xs">
              <td className="px-3 py-1.5 font-sans font-semibold">Totals</td>
              <td className="px-2 py-1.5 text-right">{formatNPR(basicTotal)}</td>
              <td className="px-2 py-1.5 text-right">{formatNPR(allowanceTotal)}</td>
              <td className="px-2 py-1.5 text-right">{formatNPR(recoveryTotal)}</td>
              <td className="px-2 py-1.5 text-right">{formatNPR(tdsTotal)}</td>
              <td className="px-3 py-1.5 text-right font-semibold">{formatNPR(netTotal)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <p className="rounded-md bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        Posts a Journal voucher: Dr 6000 Salary and allowance; Cr 2160 net salary payable (per
        staff), Cr 1300 advance recovered, Cr 2200 TDS withheld. Commission stays in 2150 and is
        paid from Staff Payments. Edit basic salary for unpaid days. Blank or zero lines are skipped.
      </p>

      <FormError error={state.error} />
      <div className="flex flex-wrap gap-2">
        <SubmitButton pendingText="Posting payroll...">
          <Save className="h-4 w-4" /> Post payroll
        </SubmitButton>
        <Button asChild variant="outline">
          <Link href="/payroll">Cancel</Link>
        </Button>
      </div>
    </form>
  );
}
