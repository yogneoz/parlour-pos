"use client";

import { useActionState } from "react";
import { Upload } from "lucide-react";
import { importCsvAction, postOpeningBalancesAction } from "./actions";
import { FormError } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { QuickActionDialog } from "@/components/ui/quick-action-dialog";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { formatNPR } from "@/lib/money";
import { formatQtyFromMilli } from "@/lib/quantity";

export function OpeningBalancesForm({
  customers,
  vendors,
  items,
  open,
}: {
  customers: Array<{ id: string; name: string; phone: string }>;
  vendors: Array<{ id: string; name: string; phone: string }>;
  items: Array<{
    id: string;
    name: string;
    sku: string | null;
    unit: string;
    stockQtyMilli: number;
    avgCostPaisa: number;
  }>;
  open: boolean;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(postOpeningBalancesAction, {});

  if (!open) return null;

  return (
    <QuickActionDialog
      title="Opening balances"
      description="Load what the shop already had on day one: customer dues, vendor payables and stock on hand. One balanced Opening Balance voucher (OPN) is posted; the net other side goes to Owner's Capital (3000). Leave fields blank for zero. Batch number and expiry are optional for each item with opening stock."
      closeHref="/settings/setup"
      className="max-w-4xl"
    >
      <form action={formAction} className="space-y-6">
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Customer dues (receivable)</h3>
          {customers.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No active customers yet. Import customers first.
            </p>
          ) : (
            <div className="space-y-1 rounded-lg border p-2 sm:max-h-64 sm:overflow-y-auto">
              {customers.map((c) => (
                <label
                  key={c.id}
                  className="flex items-center justify-between gap-3 rounded px-1 py-1 text-sm hover:bg-accent/40"
                >
                  <span className="min-w-0 flex-1 break-words">
                    {c.name}
                    {c.phone ? <span className="text-xs text-muted-foreground"> · {c.phone}</span> : null}
                  </span>
                  <Input
                    name={`due_${c.id}`}
                    inputMode="decimal"
                    placeholder="0.00"
                    className="h-8 w-32 text-right"
                    aria-label={`Opening due for ${c.name}`}
                  />
                </label>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Vendor payables</h3>
          {vendors.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No active vendors yet. Import vendors first.
            </p>
          ) : (
            <div className="space-y-1 rounded-lg border p-2 sm:max-h-64 sm:overflow-y-auto">
              {vendors.map((v) => (
                <label
                  key={v.id}
                  className="flex items-center justify-between gap-3 rounded px-1 py-1 text-sm hover:bg-accent/40"
                >
                  <span className="min-w-0 flex-1 break-words">
                    {v.name}
                    {v.phone ? <span className="text-xs text-muted-foreground"> · {v.phone}</span> : null}
                  </span>
                  <Input
                    name={`pay_${v.id}`}
                    inputMode="decimal"
                    placeholder="0.00"
                    className="h-8 w-32 text-right"
                    aria-label={`Opening payable for ${v.name}`}
                  />
                </label>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Opening stock</h3>
          {items.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No stock items yet. Import items first.
            </p>
          ) : (
            <div className="space-y-1 rounded-lg border p-2 sm:max-h-72 sm:overflow-y-auto">
              {items.map((it) => (
                <div
                  key={it.id}
                  className="flex flex-col gap-2 rounded px-1 py-2 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
                >
                  <span className="min-w-0 break-words sm:flex-1">
                    <span className="block font-medium">{it.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {it.sku ? `${it.sku} · ` : ""}In stock {formatQtyFromMilli(it.stockQtyMilli)}{" "}
                      {it.unit} · avg cost {formatNPR(it.avgCostPaisa)}
                    </span>
                  </span>
                  <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
                    <Input
                      name={`qty_${it.id}`}
                      inputMode="decimal"
                      placeholder={`Qty (${it.unit})`}
                      className="h-8 w-full text-right sm:w-28"
                      aria-label={`Opening quantity for ${it.name}`}
                    />
                    <Input
                      name={`cost_${it.id}`}
                      inputMode="decimal"
                      placeholder="Unit cost Rs."
                      className="h-8 w-full text-right sm:w-32"
                      aria-label={`Opening unit cost for ${it.name}`}
                    />
                    <Input
                      name={`batch_${it.id}`}
                      maxLength={60}
                      placeholder="Batch no. (optional)"
                      className="col-span-2 h-8 w-full sm:col-span-1 sm:w-36"
                      aria-label={`Opening batch number for ${it.name}`}
                    />
                    <Input
                      name={`expiry_${it.id}`}
                      type="date"
                      className="col-span-2 h-8 w-full sm:col-span-1 sm:w-36"
                      aria-label={`Opening expiry date for ${it.name}`}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <FormError error={state.error} />
        <SubmitButton pendingText="Posting opening balances...">Post opening balances</SubmitButton>
      </form>
    </QuickActionDialog>
  );
}

export function CsvImportForm({
  kind,
  title,
  description,
  columns,
  sample,
  open,
}: {
  kind: "customers" | "vendors" | "items";
  title: string;
  description: string;
  columns: string;
  sample: string;
  open: boolean;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(importCsvAction, {});

  if (!open) return null;

  return (
    <QuickActionDialog
      title="Import from CSV"
      description={`${title}: ${description}`}
      closeHref="/settings/setup"
    >
      <form action={formAction} className="space-y-4">
        <input type="hidden" name="kind" value={kind} />
        <p className="rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
          Columns: <code>{columns}</code>
          <span className="mt-1 block">
            Example: <code>{sample}</code>
          </span>
        </p>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">CSV file</span>
          <Input type="file" name="file" accept=".csv,text/csv" className="h-9 py-1 text-xs" />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">Or paste CSV rows</span>
          <textarea
            name="csv"
            rows={4}
            placeholder={columns}
            className="w-full rounded-md border bg-background px-3 py-2 font-mono text-xs"
          />
        </label>
        <FormError error={state.error} />
        <SubmitButton variant="outline" pendingText="Importing...">
          <Upload className="h-4 w-4" /> Import {kind}
        </SubmitButton>
        <p className="text-xs text-muted-foreground">
          Rows already in the system (same name and phone; same SKU or barcode for items) are
          skipped. A bad row stops the import and shows the row number.
        </p>
      </form>
    </QuickActionDialog>
  );
}
