"use client";

import { useActionState } from "react";
import { createPurchaseReturnAction, createSalesReturnAction } from "./actions";
import { FormError } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { formatNPR } from "@/lib/money";
import { formatQtyFromMilli } from "@/lib/quantity";

export type SaleReturnLineView = {
  id: string;
  itemName: string;
  kind: string;
  unit: string;
  qtyMilli: number;
  returnableMilli: number;
  unitPricePaisa: number;
  lineTotalPaisa: number;
  discountPaisa: number;
  consumables: Array<{ itemName: string; unit: string; qtyMilli: number; costPaisa: number }>;
};

export function SalesReturnForm({
  sale,
  lines,
  banks,
  hasCustomer,
}: {
  sale: { id: string; invoiceNo: string; bsDate: string; totalPaisa: number; customerName: string | null };
  lines: SaleReturnLineView[];
  banks: Array<{ id: string; name: string }>;
  hasCustomer: boolean;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(createSalesReturnAction, {});
  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="saleId" value={sale.id} />
      <div className="overflow-x-auto">
        <table className="w-full text-xs sm:text-sm">
          <thead>
            <tr className="border-b text-left text-[11px] uppercase tracking-wide text-muted-foreground">
              <th className="py-1.5 pr-2 font-medium">Item</th>
              <th className="hidden px-2 py-1.5 text-right font-medium sm:table-cell">Sold</th>
              <th className="hidden px-2 py-1.5 text-right font-medium sm:table-cell">Returnable</th>
              <th className="hidden px-2 py-1.5 text-right font-medium sm:table-cell">Net price</th>
              <th className="py-1.5 pl-2 text-right font-medium">Return qty</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id} className="border-b align-top last:border-b-0">
                <td className="min-w-0 py-2 pr-2">
                  <span className="font-medium">{l.itemName}</span>
                  <span className="block text-[11px] text-muted-foreground">
                    {l.kind === "SERVICE" ? "Service" : "Product"}
                    {l.discountPaisa > 0 ? ` · line discount ${formatNPR(l.discountPaisa)}` : ""}
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground sm:hidden">
                    Sold {formatQtyFromMilli(l.qtyMilli)} {l.unit} · Returnable{" "}
                    {formatQtyFromMilli(l.returnableMilli)} {l.unit} · Net{" "}
                    {formatNPR(l.lineTotalPaisa - l.discountPaisa)}
                  </span>
                  {l.consumables.length > 0 && (
                    <span className="block text-[11px] leading-snug text-muted-foreground">
                      Consumables recorded:{" "}
                      {l.consumables
                        .map((c) => `${formatQtyFromMilli(c.qtyMilli)} ${c.unit} ${c.itemName}`)
                        .join(", ")}
                    </span>
                  )}
                </td>
                <td className="hidden px-2 py-2 text-right text-xs whitespace-nowrap sm:table-cell">
                  {formatQtyFromMilli(l.qtyMilli)} {l.unit}
                </td>
                <td className="hidden px-2 py-2 text-right text-xs whitespace-nowrap sm:table-cell">
                  {formatQtyFromMilli(l.returnableMilli)} {l.unit}
                </td>
                <td className="hidden px-2 py-2 text-right font-mono text-xs whitespace-nowrap sm:table-cell">
                  {formatNPR(l.lineTotalPaisa - l.discountPaisa)}
                </td>
                <td className="py-2 pl-2 text-right">
                  {l.returnableMilli > 0 ? (
                    <Input
                      name={`qty_${l.id}`}
                      inputMode="decimal"
                      placeholder="0"
                      className="ml-auto h-8 w-20 text-right sm:w-24"
                      aria-label={`Return quantity for ${l.itemName}`}
                    />
                  ) : (
                    <span className="text-[11px] whitespace-nowrap text-muted-foreground">
                      Already returned
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-3">
        <label className="flex min-w-0 flex-col gap-1 text-xs">
          <span className="font-medium">Returned stock condition</span>
          <Select name="condition" defaultValue="RESTOCK" className="w-full">
            <option value="RESTOCK">Restock — good, unopened stock</option>
            <option value="HOLD">Hold aside — opened or damaged, not for sale</option>
            <option value="WRITE_OFF">Write off — destroy or discard</option>
          </Select>
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-xs">
          <span className="font-medium">Refund by</span>
          <Select name="refundMode" defaultValue="CASH" className="w-full">
            <option value="CASH">Cash refund</option>
            <option value="BANK">Bank refund</option>
            {hasCustomer && <option value="DUE">Reduce customer due</option>}
          </Select>
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-xs">
          <span className="font-medium">Bank account (for bank refund)</span>
          <SearchableSelect
            name="bankAccountId"
            options={banks.map((b) => ({ value: b.id, label: b.name, keywords: b.name }))}
            placeholder="Choose bank account..."
            searchPlaceholder="Search bank account..."
            className="w-full"
          />
        </label>
      </div>
      <label className="flex flex-col gap-1 text-xs">
        <span className="font-medium">Note (optional)</span>
        <Input name="note" maxLength={300} placeholder="Reason for return" />
      </label>
      <FormError error={state.error} />
      <SubmitButton className="w-full sm:w-auto" pendingText="Posting return...">
        Post sales return
      </SubmitButton>
    </form>
  );
}

export type PurchaseReturnLineView = {
  id: string;
  itemName: string;
  unit: string;
  qtyMilli: number;
  returnableMilli: number;
  unitCostPaisa: number;
  lineTotalPaisa: number;
  stockQtyMilli: number;
  batchId: string | null;
  batchNo: string | null;
  batchExpiryLabel: string | null;
  batchRemainingMilli: number | null;
};

export function PurchaseReturnForm({
  purchase,
  lines,
}: {
  purchase: {
    id: string;
    purchaseNo: string;
    bsDate: string;
    vendorName: string;
    totalPaisa: number;
    vatPaisa: number;
  };
  lines: PurchaseReturnLineView[];
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(
    createPurchaseReturnAction,
    {},
  );
  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="purchaseId" value={purchase.id} />
      <div className="overflow-x-auto">
        <table className="w-full text-xs sm:text-sm">
          <thead>
            <tr className="border-b text-left text-[11px] uppercase tracking-wide text-muted-foreground">
              <th className="py-1.5 pr-2 font-medium">Item / batch</th>
              <th className="hidden px-2 py-1.5 text-right font-medium sm:table-cell">Bought</th>
              <th className="hidden px-2 py-1.5 text-right font-medium sm:table-cell">Returnable</th>
              <th className="hidden px-2 py-1.5 text-right font-medium sm:table-cell">Unit cost</th>
              <th className="hidden px-2 py-1.5 text-right font-medium sm:table-cell">In stock</th>
              <th className="py-1.5 pl-2 text-right font-medium">Return qty</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id} className="border-b align-top last:border-b-0">
                <td className="min-w-0 py-2 pr-2 font-medium">
                  {l.itemName}
                  {l.batchId ? (
                    <span className="block text-[11px] leading-snug font-normal text-muted-foreground">
                      Batch {l.batchNo || "(no number)"}
                      {l.batchExpiryLabel ? ` · expiry ${l.batchExpiryLabel}` : ""} · remaining{" "}
                      {formatQtyFromMilli(l.batchRemainingMilli ?? 0)} {l.unit}
                    </span>
                  ) : (
                    <span className="block text-[11px] font-normal text-muted-foreground">
                      Legacy line — no batch link, uses FIFO
                    </span>
                  )}
                  <span className="mt-0.5 block text-[11px] leading-snug font-normal text-muted-foreground sm:hidden">
                    Bought {formatQtyFromMilli(l.qtyMilli)} {l.unit} · Returnable{" "}
                    {formatQtyFromMilli(l.returnableMilli)} {l.unit} · Cost{" "}
                    {formatNPR(l.unitCostPaisa)} · In stock {formatQtyFromMilli(l.stockQtyMilli)}{" "}
                    {l.unit}
                  </span>
                </td>
                <td className="hidden px-2 py-2 text-right text-xs whitespace-nowrap sm:table-cell">
                  {formatQtyFromMilli(l.qtyMilli)} {l.unit}
                </td>
                <td className="hidden px-2 py-2 text-right text-xs whitespace-nowrap sm:table-cell">
                  {formatQtyFromMilli(l.returnableMilli)} {l.unit}
                </td>
                <td className="hidden px-2 py-2 text-right font-mono text-xs whitespace-nowrap sm:table-cell">
                  {formatNPR(l.unitCostPaisa)}
                </td>
                <td className="hidden px-2 py-2 text-right text-xs whitespace-nowrap sm:table-cell">
                  {formatQtyFromMilli(l.stockQtyMilli)} {l.unit}
                </td>
                <td className="py-2 pl-2 text-right">
                  {l.returnableMilli > 0 ? (
                    <Input
                      name={`qty_${l.id}`}
                      inputMode="decimal"
                      placeholder="0"
                      className="ml-auto h-8 w-20 text-right sm:w-24"
                      aria-label={`Return quantity for ${l.itemName}`}
                    />
                  ) : (
                    <span className="text-[11px] whitespace-nowrap text-muted-foreground">
                      Already returned
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2">
        <label className="flex min-w-0 flex-col gap-1 text-xs">
          <span className="font-medium">Supplier claim reason</span>
          <Input
            name="claimReason"
            maxLength={200}
            placeholder="e.g. Damaged in transit, short expiry, wrong batch"
          />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-xs">
          <span className="font-medium">Note (optional)</span>
          <Input name="note" maxLength={300} placeholder="Internal note" />
        </label>
      </div>
      <FormError error={state.error} />
      <SubmitButton className="w-full sm:w-auto" pendingText="Posting return...">
        Post purchase return
      </SubmitButton>
    </form>
  );
}
