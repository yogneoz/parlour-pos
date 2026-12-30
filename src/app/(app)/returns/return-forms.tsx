"use client";

import { useActionState } from "react";
import { createPurchaseReturnAction, createSalesReturnAction } from "./actions";
import { FormError } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Return items from {sale.invoiceNo}</CardTitle>
        <CardDescription>
          {sale.customerName ?? "Walk-in customer"} · {sale.bsDate} BS · bill total{" "}
          {formatNPR(sale.totalPaisa)}. Choose the condition of the returned goods. Only Restock
          puts products back into batches and restores service consumables. Hold aside and Write
          off still refund the customer but do not add stock. The refund is posted as a Sales
          Return voucher.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={formAction} className="space-y-4">
          <input type="hidden" name="saleId" value={sale.id} />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Item</th>
                  <th className="px-3 py-2 text-right font-medium">Sold</th>
                  <th className="px-3 py-2 text-right font-medium">Returnable</th>
                  <th className="px-3 py-2 text-right font-medium">Net price</th>
                  <th className="py-2 pl-3 text-right font-medium">Return qty</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.id} className="border-b last:border-b-0">
                    <td className="py-2 pr-3">
                      <span className="font-medium">{l.itemName}</span>
                      <span className="block text-xs text-muted-foreground">
                        {l.kind === "SERVICE" ? "Service" : "Product"}
                        {l.discountPaisa > 0 ? ` · line discount ${formatNPR(l.discountPaisa)}` : ""}
                      </span>
                      {l.consumables.length > 0 && (
                        <span className="block text-xs text-muted-foreground">
                          Consumables recorded:{" "}
                          {l.consumables
                            .map((c) => `${formatQtyFromMilli(c.qtyMilli)} ${c.unit} ${c.itemName}`)
                            .join(", ")}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right text-xs">
                      {formatQtyFromMilli(l.qtyMilli)} {l.unit}
                    </td>
                    <td className="px-3 py-2 text-right text-xs">
                      {formatQtyFromMilli(l.returnableMilli)} {l.unit}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-xs">
                      {formatNPR(l.lineTotalPaisa - l.discountPaisa)}
                    </td>
                    <td className="py-2 pl-3 text-right">
                      {l.returnableMilli > 0 ? (
                        <Input
                          name={`qty_${l.id}`}
                          inputMode="decimal"
                          placeholder="0"
                          className="ml-auto h-8 w-24 text-right"
                          aria-label={`Return quantity for ${l.itemName}`}
                        />
                      ) : (
                        <span className="text-xs text-muted-foreground">Already returned</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">Returned stock condition</span>
              <Select name="condition" defaultValue="RESTOCK">
                <option value="RESTOCK">Restock — good, unopened stock</option>
                <option value="HOLD">Hold aside — opened or damaged, not for sale</option>
                <option value="WRITE_OFF">Write off — destroy or discard</option>
              </Select>
            </label>
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">Refund by</span>
              <Select name="refundMode" defaultValue="CASH">
                <option value="CASH">Cash refund</option>
                <option value="BANK">Bank refund</option>
                {hasCustomer && <option value="DUE">Reduce customer due</option>}
              </Select>
            </label>
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">Bank account (for bank refund)</span>
              <SearchableSelect
                name="bankAccountId"
                options={banks.map((b) => ({ value: b.id, label: b.name, keywords: b.name }))}
                placeholder="Choose bank account..."
                searchPlaceholder="Search bank account..."
              />
            </label>
          </div>
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-medium">Note (optional)</span>
            <Input name="note" maxLength={300} placeholder="Reason for return" />
          </label>
          <FormError error={state.error} />
          <div className="flex flex-wrap gap-2">
            <SubmitButton pendingText="Posting return...">Post sales return</SubmitButton>
            <Button asChild variant="outline">
              <a href="/returns">Cancel</a>
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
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
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Return items from {purchase.purchaseNo}</CardTitle>
        <CardDescription>
          {purchase.vendorName} · {purchase.bsDate} BS · purchase total{" "}
          {formatNPR(purchase.totalPaisa)}
          {purchase.vatPaisa > 0 ? ` (includes VAT ${formatNPR(purchase.vatPaisa)})` : ""}. Stock goes
          out at purchase cost from the batch that the purchase line brought in (legacy unbatch
          lines use FIFO), weighted average cost is restated, input VAT is reversed and the vendor
          payable is reduced. Add the supplier claim reason so the credit note matches the bill.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={formAction} className="space-y-4">
          <input type="hidden" name="purchaseId" value={purchase.id} />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Item / batch</th>
                  <th className="px-3 py-2 text-right font-medium">Bought</th>
                  <th className="px-3 py-2 text-right font-medium">Returnable</th>
                  <th className="px-3 py-2 text-right font-medium">Unit cost</th>
                  <th className="px-3 py-2 text-right font-medium">In stock</th>
                  <th className="py-2 pl-3 text-right font-medium">Return qty</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.id} className="border-b last:border-b-0">
                    <td className="py-2 pr-3 font-medium">
                      {l.itemName}
                      {l.batchId ? (
                        <span className="block text-xs font-normal text-muted-foreground">
                          Batch {l.batchNo || "(no number)"}
                          {l.batchExpiryLabel ? ` · expiry ${l.batchExpiryLabel}` : ""} · remaining{" "}
                          {formatQtyFromMilli(l.batchRemainingMilli ?? 0)} {l.unit}
                        </span>
                      ) : (
                        <span className="block text-xs font-normal text-muted-foreground">
                          Legacy line — no batch link, uses FIFO
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right text-xs">
                      {formatQtyFromMilli(l.qtyMilli)} {l.unit}
                    </td>
                    <td className="px-3 py-2 text-right text-xs">
                      {formatQtyFromMilli(l.returnableMilli)} {l.unit}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-xs">
                      {formatNPR(l.unitCostPaisa)}
                    </td>
                    <td className="px-3 py-2 text-right text-xs">
                      {formatQtyFromMilli(l.stockQtyMilli)} {l.unit}
                    </td>
                    <td className="py-2 pl-3 text-right">
                      {l.returnableMilli > 0 ? (
                        <Input
                          name={`qty_${l.id}`}
                          inputMode="decimal"
                          placeholder="0"
                          className="ml-auto h-8 w-24 text-right"
                          aria-label={`Return quantity for ${l.itemName}`}
                        />
                      ) : (
                        <span className="text-xs text-muted-foreground">Already returned</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">Supplier claim reason</span>
              <Input
                name="claimReason"
                maxLength={200}
                placeholder="e.g. Damaged in transit, short expiry, wrong batch"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">Note (optional)</span>
              <Input name="note" maxLength={300} placeholder="Internal note" />
            </label>
          </div>
          <FormError error={state.error} />
          <div className="flex flex-wrap gap-2">
            <SubmitButton pendingText="Posting return...">Post purchase return</SubmitButton>
            <Button asChild variant="outline">
              <a href="/returns">Cancel</a>
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
