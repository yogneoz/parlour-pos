"use client";

import { useActionState, useState } from "react";
import { Search } from "lucide-react";
import { createStocktakeAction } from "./actions";
import { FormError } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { formatNPR } from "@/lib/money";
import { formatQtyFromMilli } from "@/lib/quantity";

export type StocktakeBatchView = {
  id: string;
  batchNo: string;
  expiryLabel: string;
  remainingQtyMilli: number;
};

export type StocktakeItemView = {
  id: string;
  name: string;
  sku: string | null;
  kind: string;
  unit: string;
  stockQtyMilli: number;
  avgCostPaisa: number;
  batches: StocktakeBatchView[];
  unbatchedQtyMilli: number;
};

export function StocktakeForm({ items }: { items: StocktakeItemView[] }) {
  const [state, formAction] = useActionState<ActionState, FormData>(createStocktakeAction, {});
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const visible = items.filter(
    (i) =>
      !query ||
      i.name.toLowerCase().includes(query) ||
      (i.sku ?? "").toLowerCase().includes(query) ||
      i.batches.some((b) => b.batchNo.toLowerCase().includes(query)),
  );

  return (
    <form action={formAction} className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search items or batches..."
            className="h-9 pl-9"
            aria-label="Search stocktake items"
          />
        </div>
        <p className="text-xs text-muted-foreground">
          Leave a row blank to skip it. Batched items are counted batch by batch; unbatched
          stock has its own row.
        </p>
      </div>

      {visible.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
          No stock items match your search.
        </p>
      ) : (
        <div className="max-h-[30rem] overflow-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted/80 text-left text-xs uppercase tracking-wide text-muted-foreground backdrop-blur">
              <tr>
                <th className="px-3 py-1.5 font-medium">Item / batch</th>
                <th className="px-3 py-1.5 text-right font-medium">System qty</th>
                <th className="px-3 py-1.5 text-right font-medium">Avg cost</th>
                <th className="px-3 py-1.5 text-right font-medium">Counted qty</th>
              </tr>
            </thead>
            <tbody>
              {visible.flatMap((it) => {
                const meta = (
                  <span className="block text-xs text-muted-foreground">
                    {it.sku ? `${it.sku} · ` : ""}
                    {it.kind === "RETAIL_PRODUCT" ? "Retail product" : "Salon consumable"} ·{" "}
                    {it.unit}
                  </span>
                );
                if (it.batches.length === 0) {
                  return [
                    <tr key={it.id} className="border-t last:border-b-0">
                      <td className="px-3 py-1.5">
                        <span className="font-medium">{it.name}</span>
                        {meta}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono text-xs">
                        {formatQtyFromMilli(it.stockQtyMilli)} {it.unit}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono text-xs">
                        {formatNPR(it.avgCostPaisa)}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <Input
                          name={`count_${it.id}`}
                          inputMode="decimal"
                          placeholder={formatQtyFromMilli(it.stockQtyMilli)}
                          className="ml-auto h-8 w-28 text-right"
                          aria-label={`Counted quantity for ${it.name}`}
                        />
                      </td>
                    </tr>,
                  ];
                }
                const rows = it.batches.map((b) => (
                  <tr key={b.id} className="border-t">
                    <td className="px-3 py-1.5 pl-6">
                      <span className="font-medium">{it.name}</span>
                      {meta}
                      <span className="block text-xs text-muted-foreground">
                        Batch {b.batchNo || "(no number)"} · expiry {b.expiryLabel}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono text-xs">
                      {formatQtyFromMilli(b.remainingQtyMilli)} {it.unit}
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono text-xs">
                      {formatNPR(it.avgCostPaisa)}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      <Input
                        name={`count_batch_${it.id}__${b.id}`}
                        inputMode="decimal"
                        placeholder={formatQtyFromMilli(b.remainingQtyMilli)}
                        className="ml-auto h-8 w-28 text-right"
                        aria-label={`Counted quantity for ${it.name} batch ${b.batchNo || "no number"}`}
                      />
                    </td>
                  </tr>
                ));
                if (it.unbatchedQtyMilli > 0) {
                  rows.push(
                    <tr key={`${it.id}-unbatched`} className="border-t">
                      <td className="px-3 py-1.5 pl-6">
                        <span className="font-medium">{it.name}</span>
                        {meta}
                        <span className="block text-xs text-muted-foreground">
                          Unbatched stock (no batch label)
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono text-xs">
                        {formatQtyFromMilli(it.unbatchedQtyMilli)} {it.unit}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono text-xs">
                        {formatNPR(it.avgCostPaisa)}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <Input
                          name={`count_unbatched_${it.id}`}
                          inputMode="decimal"
                          placeholder={formatQtyFromMilli(it.unbatchedQtyMilli)}
                          className="ml-auto h-8 w-28 text-right"
                          aria-label={`Counted unbatched quantity for ${it.name}`}
                        />
                      </td>
                    </tr>,
                  );
                }
                return rows;
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <label className="flex w-full flex-col gap-1.5 text-sm sm:max-w-md">
          <span className="font-medium">Note (optional)</span>
          <Input name="note" maxLength={300} placeholder="e.g. Month-end count, counter and store room" />
        </label>
        <div className="flex flex-col items-start gap-2 sm:items-end">
          <FormError error={state.error} />
          <SubmitButton pendingText="Posting stocktake...">Post stocktake</SubmitButton>
        </div>
      </div>
    </form>
  );
}
