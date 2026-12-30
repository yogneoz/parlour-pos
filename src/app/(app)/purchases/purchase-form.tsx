"use client";

import { useActionState, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { createPurchaseAction } from "./actions";
import { Field, FormError } from "@/components/form-field";
import { BsDateHint, DateInputWithBs } from "@/components/bs-date-hint";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { formatNPR, paisaToInput, parseRupeesToPaisa, percentBpOfPaisa } from "@/lib/money";
import { formatQtyFromMilli, parseQtyToMilli } from "@/lib/quantity";
import { qtyValuePaisa } from "@/lib/accounting/inventory";

type VendorOption = { id: string; name: string; creditDays: number };
type BankOption = { id: string; name: string };
type ItemOption = {
  id: string;
  name: string;
  sku: string | null;
  kind: string;
  unit: string;
  purchasePricePaisa: number;
  stockQtyMilli: number;
  avgCostPaisa: number;
  requireBatchExpiry: boolean;
  shelfLifeDays: number | null;
  supplierItemCode: string | null;
  skuHistory: Array<{ sku: string }>;
};

type Line = { key: number; itemId: string; qty: string; unitCost: string; batchNo: string; expiry: string };

function parsePaisa(text: string): number | null {
  try {
    const v = parseRupeesToPaisa(text);
    return v >= 0 ? v : null;
  } catch {
    return null;
  }
}

function parseQty(text: string): number | null {
  try {
    const v = parseQtyToMilli(text);
    return v > 0 ? v : null;
  } catch {
    return null;
  }
}

function addDaysToIsoDate(isoDate: string, days: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function buildLines(lines: Line[], itemById: Map<string, ItemOption>) {
  let lineError: string | null = null;
  let totalPaisa = 0;
  const preparedLines = lines.map((l) => {
    const item = itemById.get(l.itemId);
    const qtyMilli = parseQty(l.qty);
    const unitCostPaisa = l.unitCost.trim() === "" && item ? 0 : parsePaisa(l.unitCost);
    if (!item) lineError = lineError ?? "Choose an item on every line.";
    else if (qtyMilli === null) lineError = lineError ?? `Enter a valid quantity for ${item.name}.`;
    if (unitCostPaisa === null) lineError = lineError ?? "Enter a valid unit cost (0 or more).";
    if (l.expiry.trim() && !/^\d{4}-\d{2}-\d{2}$/.test(l.expiry.trim())) {
      lineError = lineError ?? "Expiry date must be in YYYY-MM-DD format.";
    }
    if (l.batchNo.trim().length > 60) lineError = lineError ?? "Batch number must be at most 60 characters.";
    if (item?.requireBatchExpiry && !l.batchNo.trim()) {
      lineError = lineError ?? `${item.name} requires a batch number on every purchase line.`;
    }
    if (item?.requireBatchExpiry && !l.expiry.trim()) {
      lineError = lineError ?? `${item.name} requires an expiry date on every purchase line.`;
    }
    let lineTotalPaisa = 0;
    if (item && qtyMilli && unitCostPaisa !== null) {
      try {
        lineTotalPaisa = qtyValuePaisa(qtyMilli, unitCostPaisa);
      } catch {
        lineError = lineError ?? "A line value is too large.";
      }
    }
    totalPaisa += lineTotalPaisa;
    return {
      itemId: l.itemId,
      qtyMilli: qtyMilli ?? 0,
      unitCostPaisa: unitCostPaisa ?? 0,
      lineTotalPaisa,
      batchNo: l.batchNo.trim(),
      expiryDate: l.expiry.trim(),
    };
  });
  return { lineError, totalPaisa, preparedLines };
}

export function PurchaseForm({
  vendors,
  items,
  banks,
  defaultDate,
  vat,
}: {
  vendors: VendorOption[];
  items: ItemOption[];
  banks: BankOption[];
  defaultDate: string;
  vat: { enabled: boolean; ratePercent: number };
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(createPurchaseAction, {});
  const [vendorId, setVendorId] = useState("");
  const [supplierBillNo, setSupplierBillNo] = useState("");
  const [date, setDate] = useState(defaultDate);
  const [paymentMode, setPaymentMode] = useState<"CREDIT" | "CASH" | "BANK">("CREDIT");
  const [bankAccountId, setBankAccountId] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Line[]>([
    { key: 1, itemId: "", qty: "1", unitCost: "", batchNo: "", expiry: "" },
  ]);
  const keyRef = useRef(2);

  const itemById = new Map(items.map((i) => [i.id, i]));
  const selectedVendor = vendors.find((v) => v.id === vendorId) ?? null;

  const updateLine = (key: number, patch: Partial<Line>) =>
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const onItemChange = (key: number, itemId: string) => {
    const item = itemById.get(itemId);
    setLines((prev) =>
      prev.map((l) =>
        l.key === key
          ? {
              ...l,
              itemId,
              unitCost:
                item && !l.unitCost && item.purchasePricePaisa > 0
                  ? paisaToInput(item.purchasePricePaisa)
                  : l.unitCost,
              expiry:
                item?.shelfLifeDays && date.trim()
                  ? (addDaysToIsoDate(date, item.shelfLifeDays) ?? l.expiry)
                  : l.expiry,
            }
          : l,
      ),
    );
  };

  const addLine = () => {
    setLines((prev) => [
      ...prev,
      { key: keyRef.current++, itemId: "", qty: "1", unitCost: "", batchNo: "", expiry: "" },
    ]);
  };
  const removeLine = (key: number) =>
    setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.key !== key) : prev));

  const { lineError, totalPaisa, preparedLines } = buildLines(lines, itemById);
  let vatPaisa = 0;
  if (vat.enabled && vat.ratePercent > 0 && totalPaisa > 0) {
    try {
      vatPaisa = percentBpOfPaisa(totalPaisa, vat.ratePercent * 100);
    } catch {
      vatPaisa = 0;
    }
  }
  const grandTotalPaisa = totalPaisa + vatPaisa;

  const canSubmit =
    vendorId !== "" &&
    date.trim() !== "" &&
    !lineError &&
    totalPaisa > 0 &&
    (paymentMode !== "BANK" || bankAccountId !== "");

  const payload = JSON.stringify(
    preparedLines.map((l) => ({
      itemId: l.itemId,
      qtyMilli: l.qtyMilli,
      unitCostPaisa: l.unitCostPaisa,
      batchNo: l.batchNo || null,
      expiryDate: l.expiryDate || null,
    })),
  );

  return (
    <form action={formAction} className="space-y-5">
      <input type="hidden" name="lines" value={payload} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Vendor" className="lg:col-span-2">
          <Select name="vendorId" value={vendorId} onChange={(e) => setVendorId(e.target.value)} required>
            <option value="">Choose vendor...</option>
            {vendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Supplier bill no.">
          <Input
            name="supplierBillNo"
            value={supplierBillNo}
            onChange={(e) => setSupplierBillNo(e.target.value)}
            maxLength={60}
            placeholder="Optional"
          />
        </Field>
        <Field label="Purchase date (AD)" hint="Format YYYY-MM-DD">
          <Input
            name="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            placeholder="2026-12-26"
            required
          />
          <BsDateHint value={date} />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Payment mode">
          <Select
            name="paymentMode"
            value={paymentMode}
            onChange={(e) => setPaymentMode(e.target.value as "CREDIT" | "CASH" | "BANK")}
          >
            <option value="CREDIT">Credit (vendor payable)</option>
            <option value="CASH">Cash (from open till)</option>
            <option value="BANK">Bank / QR account</option>
          </Select>
        </Field>
        {paymentMode === "BANK" && (
          <Field label="Bank account">
            <Select
              name="bankAccountId"
              value={bankAccountId}
              onChange={(e) => setBankAccountId(e.target.value)}
              required
            >
              <option value="">Choose bank account...</option>
              {banks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Notes" className={paymentMode === "BANK" ? undefined : "sm:col-span-2"}>
          <Input
            name="notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={300}
            placeholder="Optional"
          />
        </Field>
        {paymentMode === "CREDIT" && selectedVendor && (
          <p className="text-xs text-muted-foreground sm:col-span-3">
            Credit terms for {selectedVendor.name}:{" "}
            {selectedVendor.creditDays > 0
              ? `due ${selectedVendor.creditDays} day${selectedVendor.creditDays === 1 ? "" : "s"} after the purchase date`
              : "due on the purchase date"}
            . The due date is saved on the bill.
          </p>
        )}
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium">Purchase lines</p>
          <Button type="button" variant="outline" size="sm" onClick={addLine}>
            <Plus className="h-3.5 w-3.5" />
            Add line
          </Button>
        </div>

        {lines.map((l) => {
          const item = itemById.get(l.itemId);
          const prepared = preparedLines[lines.findIndex((x) => x.key === l.key)];
          return (
            <Card key={l.key}>
              <CardContent className="space-y-3 p-3">
                <div className="grid gap-3 sm:grid-cols-12 sm:items-end">
                  <Field
                    label="Item"
                    className="sm:col-span-4"
                    hint={
                      item
                        ? `In stock ${formatQtyFromMilli(item.stockQtyMilli)} ${item.unit} · avg cost ${formatNPR(item.avgCostPaisa)}`
                        : undefined
                    }
                  >
                    <Select value={l.itemId} onChange={(e) => onItemChange(l.key, e.target.value)}>
                      <option value="">Choose product / consumable...</option>
                      {items.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.name}
                          {i.sku ? ` · ${i.sku}` : ""}
                          {i.supplierItemCode ? ` · supplier ${i.supplierItemCode}` : ""} (
                          {i.unit})
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={`Qty (${item?.unit ?? "unit"})`} className="sm:col-span-2">
                    <Input
                      value={l.qty}
                      onChange={(e) => updateLine(l.key, { qty: e.target.value.replace(/[^\d.]/g, "") })}
                      inputMode="decimal"
                      aria-label="Quantity"
                    />
                  </Field>
                  <Field label="Unit cost (Rs.)" className="sm:col-span-2">
                    <Input
                      value={l.unitCost}
                      onChange={(e) => updateLine(l.key, { unitCost: e.target.value })}
                      inputMode="decimal"
                      placeholder="0.00"
                      aria-label="Unit cost in rupees"
                    />
                  </Field>
                  <Field
                    label={item?.requireBatchExpiry ? "Batch no. (required)" : "Batch no. (optional)"}
                    className="sm:col-span-2"
                  >
                    <Input
                      value={l.batchNo}
                      onChange={(e) => updateLine(l.key, { batchNo: e.target.value })}
                      maxLength={60}
                      placeholder="e.g. B-104"
                      aria-label="Batch number"
                    />
                  </Field>
                  <Field
                    label={
                      item?.requireBatchExpiry
                        ? "Expiry (required)"
                        : item?.shelfLifeDays
                          ? `Expiry (suggested +${item.shelfLifeDays}d)`
                          : "Expiry (optional)"
                    }
                    className="sm:col-span-2"
                  >
                    <DateInputWithBs
                      type="date"
                      value={l.expiry}
                      onChange={(e) => updateLine(l.key, { expiry: e.target.value })}
                      aria-label="Expiry date"
                    />
                  </Field>
                </div>
                <div className="flex items-center justify-between gap-2 border-t pt-2">
                  <p className="text-xs text-muted-foreground">
                    Line total (before VAT):{" "}
                    <span className="font-mono text-sm font-semibold text-foreground">
                      {formatNPR(prepared.lineTotalPaisa)}
                    </span>
                  </p>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => removeLine(l.key)}
                    disabled={lines.length === 1}
                    aria-label="Remove line"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          );
        })}
        {lineError && <p className="text-sm text-destructive">{lineError}</p>}
      </div>

      <div className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Purchase total</p>
          {vat.enabled && (
            <p className="text-xs text-muted-foreground">
              Net {formatNPR(totalPaisa)} + VAT ({vat.ratePercent}%) {formatNPR(vatPaisa)}
            </p>
          )}
          <p className="font-mono text-xl font-bold text-primary">{formatNPR(grandTotalPaisa)}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Stock and weighted average cost update when you post. A balanced PURCHASE voucher is created.
            Batch and expiry are saved on the line when entered.
          </p>
        </div>
        <SubmitButton
          className="h-11 sm:min-w-44"
          disabled={!canSubmit}
          pendingText="Posting purchase..."
        >
          Post purchase
        </SubmitButton>
      </div>
      <FormError error={state.error} />
    </form>
  );
}
