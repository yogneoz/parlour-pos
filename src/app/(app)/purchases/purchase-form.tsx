"use client";

import { useActionState, useRef, useState } from "react";
import { Search, Trash2 } from "lucide-react";
import { createPurchaseAction } from "./actions";
import { Field, FormError } from "@/components/form-field";
import { BsDateHint, DateInputWithBs } from "@/components/bs-date-hint";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SearchableSelect, type SearchableOption } from "@/components/ui/searchable-select";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { Textarea } from "@/components/ui/textarea";
import type { ActionState } from "@/lib/forms";
import { formatNPR, paisaToInput, parseRupeesToPaisa, percentBpOfPaisa } from "@/lib/money";
import { formatQtyFromMilli, parseQtyToMilli } from "@/lib/quantity";
import { qtyValuePaisa } from "@/lib/accounting/inventory";

type VendorOption = { id: string; name: string; phone?: string; creditDays: number };
type BankOption = { id: string; name: string };
type ItemOption = {
  id: string;
  name: string;
  sku: string | null;
  barcode?: string | null;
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
  const [scanQuery, setScanQuery] = useState("");
  const [scanOpen, setScanOpen] = useState(false);
  const scanInputRef = useRef<HTMLInputElement>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const keyRef = useRef(1);

  const itemById = new Map(items.map((i) => [i.id, i]));
  const selectedVendor = vendors.find((v) => v.id === vendorId) ?? null;

  const vendorOptions: SearchableOption[] = vendors.map((v) => ({
    value: v.id,
    label: `${v.name}${v.phone ? ` · ${v.phone}` : ""}${v.creditDays > 0 ? ` · ${v.creditDays}d credit` : ""}`,
    keywords: `${v.name} ${v.phone ?? ""}`,
  }));
  const bankOptions: SearchableOption[] = banks.map((b) => ({
    value: b.id,
    label: b.name,
    keywords: b.name,
  }));
  const updateLine = (key: number, patch: Partial<Line>) =>
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const changeDate = (nextDate: string) => {
    setDate(nextDate);
    const purchaseDate = nextDate.trim();
    if (!purchaseDate) return;
    setLines((prev) =>
      prev.map((l) => {
        const item = itemById.get(l.itemId);
        if (!item?.shelfLifeDays) return l;
        const suggestion = addDaysToIsoDate(purchaseDate, item.shelfLifeDays);
        return suggestion ? { ...l, expiry: suggestion } : l;
      }),
    );
  };

  const mountLine = (item: ItemOption): Line => ({
    key: keyRef.current++,
    itemId: item.id,
    qty: "1",
    unitCost: item.purchasePricePaisa > 0 ? paisaToInput(item.purchasePricePaisa) : "",
    batchNo: "",
    expiry:
      item.shelfLifeDays && date.trim()
        ? (addDaysToIsoDate(date, item.shelfLifeDays) ?? "")
        : "",
  });

  const removeLine = (key: number) =>
    setLines((prev) => prev.filter((l) => l.key !== key));

  const scanTerm = scanQuery.trim().toLowerCase();
  const scanMatches = scanTerm
    ? items.filter((i) =>
        [
          i.name,
          i.sku ?? "",
          i.barcode ?? "",
          i.supplierItemCode ?? "",
          ...i.skuHistory.map((h) => h.sku),
        ].some((t) => t.toLowerCase().includes(scanTerm)),
      )
    : [];

  const addScannedItem = (item: ItemOption) => {
    setLines((prev) => {
      const existing = prev.find((l) => l.itemId === item.id);
      if (existing) {
        const current = parseQty(existing.qty) ?? 0;
        return prev.map((l) =>
          l.key === existing.key
            ? { ...l, qty: formatQtyFromMilli(Math.max(1000, current + 1000)) }
            : l,
        );
      }
      return [...prev, mountLine(item)];
    });
    setScanQuery("");
    setScanOpen(false);
    scanInputRef.current?.focus();
  };

  const submitScan = () => {
    if (!scanTerm) return;
    const exact = items.find((i) =>
      [i.barcode, i.sku, i.supplierItemCode, ...i.skuHistory.map((h) => h.sku)]
        .filter(Boolean)
        .some((code) => String(code).toLowerCase() === scanTerm),
    );
    const pick = exact ?? scanMatches[0];
    if (pick) addScannedItem(pick);
  };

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
    lines.length > 0 &&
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
        <Field label="Supplier / vendor" className="lg:col-span-2">
          <SearchableSelect
            name="vendorId"
            value={vendorId}
            onChange={setVendorId}
            options={vendorOptions}
            placeholder="Select supplier — search name or phone"
            searchPlaceholder="Search supplier name or phone..."
            required
          />
        </Field>
        <Field label="Supplier bill / invoice no.">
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
            onChange={(e) => changeDate(e.target.value)}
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
            <SearchableSelect
              name="bankAccountId"
              value={bankAccountId}
              onChange={setBankAccountId}
              options={bankOptions}
              placeholder="Choose bank account..."
              searchPlaceholder="Search bank account..."
              required
            />
          </Field>
        )}
        {paymentMode === "CREDIT" && selectedVendor && (
          <p className="self-end text-xs text-muted-foreground sm:col-span-2">
            Credit terms for {selectedVendor.name}:{" "}
            {selectedVendor.creditDays > 0
              ? `due ${selectedVendor.creditDays} day${selectedVendor.creditDays === 1 ? "" : "s"} after the purchase date`
              : "due on the purchase date"}
            . The due date is saved on the bill.
          </p>
        )}
      </div>

      <div className="rounded-xl border border-primary/20 bg-primary/5 p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-medium">Scan barcode or search item</p>
            <p className="text-xs text-muted-foreground">
              Scan a barcode or type name, SKU, old SKU or supplier code. Press Enter to add the
              item row.
            </p>
          </div>
        </div>
        <div
          className="relative"
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setScanOpen(false);
          }}
        >
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={scanInputRef}
            value={scanQuery}
            onChange={(e) => {
              setScanQuery(e.target.value);
              setScanOpen(true);
            }}
            onFocus={() => setScanOpen(true)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submitScan();
              } else if (e.key === "Escape") {
                setScanQuery("");
                setScanOpen(false);
              }
            }}
            placeholder="Scan barcode or type product name / SKU..."
            className="h-10 bg-card pl-9 pr-20"
            aria-label="Scan barcode or search product"
            autoComplete="off"
          />
          <span className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 text-[11px] text-muted-foreground sm:inline">
            Enter to add
          </span>
          {scanOpen && scanQuery.trim() && (
            <div className="absolute left-0 right-0 z-40 mt-1 overflow-hidden rounded-lg border bg-card shadow-lg">
              {scanMatches.length === 0 ? (
                <p className="px-3 py-3 text-xs text-muted-foreground">
                  No items match &ldquo;{scanQuery.trim()}&rdquo;.
                </p>
              ) : (
                <ul className="max-h-56 divide-y overflow-y-auto">
                  {scanMatches.slice(0, 8).map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => addScannedItem(item)}
                        className="flex w-full cursor-pointer items-center justify-between gap-3 px-3 py-2 text-left hover:bg-accent/60"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-medium">{item.name}</span>
                          <span className="block truncate text-[11px] text-muted-foreground">
                            {[item.sku, item.barcode, item.supplierItemCode]
                              .filter(Boolean)
                              .join(" · ") || "No code"}
                            {item.skuHistory.length > 0
                              ? ` · old ${item.skuHistory.map((h) => h.sku).join(", ")}`
                              : ""}
                          </span>
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                          {formatQtyFromMilli(item.stockQtyMilli)} {item.unit}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-sm font-medium">Bill items ({lines.length})</p>
            <p className="text-xs text-muted-foreground">
              Remove a wrong item and scan or type it again. Batch, expiry, shelf-life
              suggestion and supplier item code stay active on every line.
            </p>
          </div>
        </div>

        {lines.length === 0 ? (
          <div className="rounded-lg border border-dashed px-4 py-8 text-center">
            <p className="text-sm font-medium">No items in this bill yet.</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Scan a barcode or type a product name above to add an item.
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-lg border">
            <div className="hidden items-center gap-1.5 border-b bg-muted/50 px-2 py-2 text-left text-[11px] font-medium uppercase tracking-wide text-muted-foreground xl:grid xl:grid-cols-[minmax(0,1.7fr)_4.5rem_4.25rem_5.25rem_6.5rem_8.5rem_5.5rem_2.5rem]">
              <span>Product name</span>
              <span>SKU</span>
              <span>Qty</span>
              <span>Cost (Rs.)</span>
              <span>Batch no.</span>
              <span>Expiry</span>
              <span className="text-right">Subtotal</span>
              <span />
            </div>
            <div className="divide-y">
              {lines.map((l, index) => {
                const item = itemById.get(l.itemId);
                const prepared = preparedLines[index];
                return (
                  <div
                    key={l.key}
                    className="grid grid-cols-2 gap-3 p-3 sm:grid-cols-3 xl:grid-cols-[minmax(0,1.7fr)_4.5rem_4.25rem_5.25rem_6.5rem_8.5rem_5.5rem_2.5rem] xl:items-start xl:gap-1.5 xl:px-2 xl:py-2"
                  >
                    <div className="col-span-2 flex min-w-0 items-center justify-between gap-2 sm:col-span-3 xl:contents">
                      <div className="flex min-w-0 items-center gap-2 xl:pt-1.5">
                        <span className="w-4 shrink-0 text-xs text-muted-foreground">
                          {index + 1}
                        </span>
                        <span className="min-w-0 break-words text-sm font-medium">
                          {item?.name ?? "—"}
                        </span>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="shrink-0 xl:order-last xl:justify-self-end"
                        onClick={() => removeLine(l.key)}
                        aria-label={`Remove line ${index + 1}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>

                    <div className="min-w-0">
                      <p className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground xl:hidden">
                        SKU
                      </p>
                      <p className="break-words font-mono text-[11px] text-muted-foreground xl:pt-1.5">
                        {item?.sku ?? "—"}
                      </p>
                    </div>

                    <div className="min-w-0">
                      <p className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground xl:hidden">
                        Qty
                      </p>
                      <Input
                        value={l.qty}
                        onChange={(e) =>
                          updateLine(l.key, { qty: e.target.value.replace(/[^\d.]/g, "") })
                        }
                        inputMode="decimal"
                        className="h-8 w-full text-right text-xs"
                        aria-label={`Quantity for line ${index + 1}`}
                      />
                    </div>

                    <div className="min-w-0">
                      <p className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground xl:hidden">
                        Cost rate (Rs.)
                      </p>
                      <Input
                        value={l.unitCost}
                        onChange={(e) => updateLine(l.key, { unitCost: e.target.value })}
                        inputMode="decimal"
                        placeholder="0.00"
                        className="h-8 w-full text-right text-xs"
                        aria-label={`Unit cost in rupees for line ${index + 1}`}
                      />
                    </div>

                    <div className="min-w-0">
                      <p className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground xl:hidden">
                        Batch no.
                      </p>
                      <Input
                        value={l.batchNo}
                        onChange={(e) => updateLine(l.key, { batchNo: e.target.value })}
                        maxLength={60}
                        placeholder={item?.requireBatchExpiry ? "Required" : "Optional"}
                        className="h-8 w-full text-xs"
                        aria-label={`Batch number for line ${index + 1}`}
                      />
                    </div>

                    <div className="col-span-2 min-w-0 sm:col-span-1">
                      <p className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground xl:hidden">
                        Expiry
                      </p>
                      <DateInputWithBs
                        type="date"
                        value={l.expiry}
                        onChange={(e) => updateLine(l.key, { expiry: e.target.value })}
                        aria-label={`Expiry date for line ${index + 1}`}
                        className="h-8 w-full text-xs"
                        hintClassName="text-[10px] leading-tight"
                      />
                    </div>

                    <div className="col-span-2 flex items-center justify-between border-t pt-2 sm:col-span-1 sm:block sm:border-0 sm:pt-0 xl:pt-1.5 xl:text-right">
                      <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground xl:hidden">
                        Line subtotal
                      </p>
                      <p className="font-mono text-xs font-semibold">
                        {formatNPR(prepared.lineTotalPaisa)}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
        {lineError && <p className="text-sm text-destructive">{lineError}</p>}
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardContent className="space-y-2 p-4">
            <p className="text-sm font-medium">Bill remarks / vendor terms</p>
            <Textarea
              name="notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={4}
              maxLength={1000}
              placeholder="Enter vendor invoice terms, delivery challan reference, or ledger notes..."
            />
            <p className="text-[11px] text-muted-foreground">
              Optional. Up to 1000 characters.
            </p>
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardContent className="space-y-3 p-4">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Gross amount</span>
              <span className="font-mono font-semibold">{formatNPR(totalPaisa)}</span>
            </div>
            {vat.enabled ? (
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">Input VAT ({vat.ratePercent}%)</span>
                <span className="font-mono font-semibold">{formatNPR(vatPaisa)}</span>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                PAN billing: no input VAT is added.
              </p>
            )}
            <div className="flex items-baseline justify-between border-t pt-2">
              <span className="text-base font-bold">Grand total</span>
              <span className="font-mono text-xl font-bold text-primary">
                {formatNPR(grandTotalPaisa)}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              Stock and weighted average cost update when you post. A balanced PURCHASE voucher is
              created. Batch and expiry are saved on the line when entered.
            </p>
            <SubmitButton
              className="h-11 w-full"
              disabled={!canSubmit}
              pendingText="Posting purchase..."
            >
              Post purchase
            </SubmitButton>
          </CardContent>
        </Card>
      </div>
      <FormError error={state.error} />
    </form>
  );
}
