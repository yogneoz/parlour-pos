"use client";

import { useActionState } from "react";
import { Upload } from "lucide-react";
import { importCsvAction, postOpeningBalancesAction } from "./actions";
import { FormError } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { formatNPR } from "@/lib/money";
import { formatQtyFromMilli } from "@/lib/quantity";

export function OpeningBalancesForm({
  customers,
  vendors,
  items,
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
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(postOpeningBalancesAction, {});

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Opening balances</CardTitle>
        <CardDescription>
          Load what the shop already had on day one: customer dues, vendor payables and stock on
          hand. One balanced Opening Balance voucher (OPN) is posted; the net other side goes to
          Owner&apos;s Capital (3000). Leave fields blank for zero. Batch number and expiry are
          optional for each item with opening stock.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={formAction} className="space-y-6">
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">Customer dues (receivable)</h3>
            {customers.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No active customers yet. Import customers below first.
              </p>
            ) : (
              <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border p-2">
                {customers.map((c) => (
                  <label key={c.id} className="flex items-center justify-between gap-3 rounded px-1 py-1 text-sm hover:bg-accent/40">
                    <span className="min-w-0 truncate">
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
                No active vendors yet. Import vendors below first.
              </p>
            ) : (
              <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border p-2">
                {vendors.map((v) => (
                  <label key={v.id} className="flex items-center justify-between gap-3 rounded px-1 py-1 text-sm hover:bg-accent/40">
                    <span className="min-w-0 truncate">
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
                No stock items yet. Import items below first.
              </p>
            ) : (
              <div className="max-h-72 space-y-1 overflow-y-auto rounded-lg border p-2">
                {items.map((it) => (
                  <div key={it.id} className="flex flex-wrap items-center justify-between gap-2 rounded px-1 py-1 text-sm">
                    <span className="min-w-0 flex-1 truncate">
                      {it.name}
                      <span className="block text-xs text-muted-foreground">
                        {it.sku ? `${it.sku} · ` : ""}In stock {formatQtyFromMilli(it.stockQtyMilli)}{" "}
                        {it.unit} · avg cost {formatNPR(it.avgCostPaisa)}
                      </span>
                    </span>
                    <Input
                      name={`qty_${it.id}`}
                      inputMode="decimal"
                      placeholder={`Qty (${it.unit})`}
                      className="h-8 w-28 text-right"
                      aria-label={`Opening quantity for ${it.name}`}
                    />
                    <Input
                      name={`cost_${it.id}`}
                      inputMode="decimal"
                      placeholder="Unit cost Rs."
                      className="h-8 w-32 text-right"
                      aria-label={`Opening unit cost for ${it.name}`}
                    />
                    <Input
                      name={`batch_${it.id}`}
                      maxLength={60}
                      placeholder="Batch no. (optional)"
                      className="h-8 w-36"
                      aria-label={`Opening batch number for ${it.name}`}
                    />
                    <Input
                      name={`expiry_${it.id}`}
                      type="date"
                      className="h-8 w-36"
                      aria-label={`Opening expiry date for ${it.name}`}
                    />
                  </div>
                ))}
              </div>
            )}
          </section>

          <FormError error={state.error} />
          <SubmitButton pendingText="Posting opening balances...">
            Post opening balances
          </SubmitButton>
        </form>
      </CardContent>
    </Card>
  );
}

export function CsvImportForm({
  kind,
  title,
  description,
  columns,
  sample,
}: {
  kind: "customers" | "vendors" | "items";
  title: string;
  description: string;
  columns: string;
  sample: string;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(importCsvAction, {});
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <form action={formAction} className="space-y-3">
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
          <div className="flex flex-wrap items-center gap-2">
            <SubmitButton variant="outline" pendingText="Importing...">
              <Upload className="h-4 w-4" /> Import {kind}
            </SubmitButton>
            <Button asChild variant="ghost" size="sm">
              <a href="/settings/setup">Reset</a>
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Rows already in the system (same name and phone; same SKU or barcode for items) are
            skipped. A bad row stops the import and shows the row number.
          </p>
        </form>
      </CardContent>
    </Card>
  );
}
