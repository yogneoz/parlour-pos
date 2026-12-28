"use client";

import { useActionState, useMemo, useRef, useState } from "react";
import { Minus, Plus, Search, ShoppingCart, Trash2, X } from "lucide-react";
import { checkoutAction } from "./actions";
import { Field, FormError } from "@/components/form-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import type {
  PosBank,
  PosCheckoutPayload,
  PosConsumable,
  PosCustomer,
  PosItem,
  PosStaff,
} from "@/lib/pos-types";
import { formatNPR, paisaToInput, parseRupeesToPaisa, percentBpOfPaisa } from "@/lib/money";
import { formatQtyFromMilli, parseQtyToMilli } from "@/lib/quantity";
import { qtyValuePaisa } from "@/lib/accounting/inventory";
import { cn } from "@/lib/utils";

type CartConsumable = { itemId: string; qty: string };
type CartLine = {
  itemId: string;
  qty: string;
  lineDiscount: string;
  staffId: string;
  consumables: CartConsumable[];
};
type PaymentMode = "CASH" | "BANK" | "CREDIT" | "WALLET";
type PaymentLine = { key: number; mode: PaymentMode; amount: string; bankAccountId: string };

function qtyOf(text: string): number | null {
  try {
    return parseQtyToMilli(text);
  } catch {
    return null;
  }
}

function paisaOf(text: string): number | null {
  try {
    return parseRupeesToPaisa(text);
  } catch {
    return null;
  }
}

type ParsedConsumable = { itemId: string; consumable: PosConsumable; qtyMilli: number };
type ParsedLine = {
  item: PosItem;
  qtyMilli: number;
  lineTotalPaisa: number;
  lineDiscountPaisa: number;
  netPaisa: number;
  consumables: ParsedConsumable[];
};
type ParsedPayment = PaymentLine & { amountPaisa: number };

function computeCart(
  cart: CartLine[],
  itemById: Map<string, PosItem>,
  consumableById: Map<string, PosConsumable>,
) {
  let error: string | null = null;
  const usedTotals = new Map<string, number>();
  const lines: ParsedLine[] = cart.map((line) => {
    const item = itemById.get(line.itemId)!;
    let qtyMilli = qtyOf(line.qty) ?? 0;
    if (qtyMilli <= 0) {
      error = error ?? `Enter a valid quantity for ${item.name}.`;
      qtyMilli = 0;
    }
    if (item.kind === "SERVICE" && qtyMilli > 0 && qtyMilli % 1000 !== 0) {
      error = error ?? `${item.name} is a service. Quantity must be a whole number.`;
    }
    if (item.kind === "RETAIL_PRODUCT" && qtyMilli > item.stockQtyMilli) {
      error =
        error ??
        `Not enough stock for ${item.name} (in stock ${formatQtyFromMilli(item.stockQtyMilli)} ${item.unit}).`;
    }
    let lineTotalPaisa = 0;
    try {
      lineTotalPaisa = qtyMilli > 0 ? qtyValuePaisa(qtyMilli, item.salePricePaisa) : 0;
    } catch {
      error = error ?? `Quantity is too large for ${item.name}.`;
    }
    let lineDiscountPaisa = 0;
    if (line.lineDiscount.trim()) {
      const d = paisaOf(line.lineDiscount);
      if (d === null || d < 0 || d > lineTotalPaisa) {
        error = error ?? `Line discount for ${item.name} must be between zero and its price.`;
      } else {
        lineDiscountPaisa = d;
      }
    }
    const consumables: ParsedConsumable[] = [];
    if (item.kind === "SERVICE") {
      for (const entry of line.consumables) {
        const consumable = consumableById.get(entry.itemId);
        if (!consumable) {
          error = error ?? "A consumable on this bill is no longer available.";
          continue;
        }
        let usedMilli = 0;
        const text = entry.qty.trim();
        if (text) {
          const parsed = qtyOf(text);
          if (parsed === null || parsed < 0) {
            error = error ?? `Enter a valid used quantity for ${consumable.name}.`;
          } else {
            usedMilli = parsed;
          }
        }
        if (usedMilli > 0) {
          consumables.push({ itemId: consumable.id, consumable, qtyMilli: usedMilli });
          usedTotals.set(consumable.id, (usedTotals.get(consumable.id) ?? 0) + usedMilli);
        }
      }
    }
    return {
      item,
      qtyMilli,
      lineTotalPaisa,
      lineDiscountPaisa,
      netPaisa: Math.max(0, lineTotalPaisa - lineDiscountPaisa),
      consumables,
    };
  });
  for (const [consumableId, totalMilli] of usedTotals) {
    const consumable = consumableById.get(consumableId);
    if (consumable && totalMilli > consumable.stockQtyMilli) {
      error =
        error ??
        `Not enough stock for ${consumable.name}. Needed ${formatQtyFromMilli(totalMilli)} ${consumable.unit}, in stock ${formatQtyFromMilli(consumable.stockQtyMilli)} ${consumable.unit}.`;
    }
  }
  const subtotalPaisa = lines.reduce((s, l) => s + l.lineTotalPaisa, 0);
  const lineDiscountTotal = lines.reduce((s, l) => s + l.lineDiscountPaisa, 0);
  return { lines, subtotalPaisa, lineDiscountTotal, error };
}

function computeBillDiscount(text: string, maxDiscount: number) {
  if (!text.trim()) return { discountPaisa: 0, invalid: false };
  const d = paisaOf(text);
  if (d === null || d < 0 || d > maxDiscount) return { discountPaisa: 0, invalid: true };
  return { discountPaisa: d, invalid: false };
}

function computePayments(payments: PaymentLine[], singleAmountText: string) {
  let error: string | null = null;
  const single = payments.length === 1;
  const lines: ParsedPayment[] = payments.map((p) => {
    const amountText = single ? singleAmountText : p.amount;
    let amountPaisa = 0;
    if (!amountText.trim()) {
      error = error ?? "Enter an amount for each payment.";
    } else {
      const amount = paisaOf(amountText);
      if (amount === null || amount <= 0) {
        error = error ?? "Enter valid payment amounts greater than zero.";
      } else {
        amountPaisa = amount;
      }
    }
    if (p.mode === "BANK" && !p.bankAccountId) {
      error = error ?? "Choose a bank account for the bank/QR payment.";
    }
    return { ...p, amountPaisa };
  });
  const paidPaisa = lines.reduce((s, p) => s + p.amountPaisa, 0);
  return { lines, error, paidPaisa };
}

export function PosTerminal({
  tillSessionNo,
  items,
  consumables,
  customers,
  banks,
  staff,
  vat,
  isAdmin,
}: {
  tillSessionNo: string;
  items: PosItem[];
  consumables: PosConsumable[];
  customers: PosCustomer[];
  banks: PosBank[];
  staff: PosStaff[];
  vat: { enabled: boolean; ratePercent: number };
  isAdmin: boolean;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(checkoutAction, {});
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<"ALL" | "SERVICE" | "RETAIL_PRODUCT">("ALL");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [discount, setDiscount] = useState("");
  const [managerUsername, setManagerUsername] = useState("");
  const [managerPin, setManagerPin] = useState("");
  const [payments, setPayments] = useState<PaymentLine[]>([
    { key: 1, mode: "CASH", amount: "", bankAccountId: "" },
  ]);
  const keyRef = useRef(2);

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const consumableById = useMemo(
    () => new Map(consumables.map((c) => [c.id, c])),
    [consumables],
  );
  const staffById = useMemo(() => new Map(staff.map((s) => [s.id, s])), [staff]);

  const query = search.trim().toLowerCase();
  const visibleItems = items.filter((i) => {
    if (tab !== "ALL" && i.kind !== tab) return false;
    if (!query) return true;
    return [i.name, i.sku ?? "", i.barcode ?? ""].some((t) => t.toLowerCase().includes(query));
  });
  const serviceCount = items.filter((i) => i.kind === "SERVICE").length;
  const productCount = items.length - serviceCount;

  // ---- Cart maths ----
  const {
    lines: parsedLines,
    subtotalPaisa,
    lineDiscountTotal,
    error: cartError,
  } = computeCart(cart, itemById, consumableById);
  const maxBillDiscount = Math.max(0, subtotalPaisa - lineDiscountTotal);
  const { discountPaisa, invalid: discountInvalid } = computeBillDiscount(discount, maxBillDiscount);
  const taxablePaisa = Math.max(0, subtotalPaisa - lineDiscountTotal - discountPaisa);
  let vatPaisa = 0;
  if (vat.enabled && vat.ratePercent > 0 && taxablePaisa > 0) {
    try {
      vatPaisa = percentBpOfPaisa(taxablePaisa, vat.ratePercent * 100);
    } catch {
      vatPaisa = 0;
    }
  }
  const totalPaisa = Math.max(0, taxablePaisa + vatPaisa);
  const commissionTotal = parsedLines.reduce((s, l) => {
    const cartLine = cart.find((c) => c.itemId === l.item.id);
    const st = cartLine?.staffId ? staffById.get(cartLine.staffId) : null;
    if (!st || l.netPaisa <= 0) return s;
    try {
      return s + percentBpOfPaisa(l.netPaisa, st.commissionRateBp);
    } catch {
      return s;
    }
  }, 0);

  // ---- Payment maths ----
  // One payment line always settles the full bill total. Add a split line to type amounts.
  const singleAmountText = totalPaisa > 0 ? paisaToInput(totalPaisa) : "";
  const {
    lines: parsedPayments,
    error: paymentError,
    paidPaisa,
  } = computePayments(payments, singleAmountText);
  const remainingPaisa = totalPaisa - paidPaisa;
  const hasCredit = payments.some((p) => p.mode === "CREDIT");
  const selectedCustomer = customers.find((c) => c.id === customerId) ?? null;
  const walletPaidPaisa = parsedPayments
    .filter((p) => p.mode === "WALLET")
    .reduce((s, p) => s + p.amountPaisa, 0);
  const hasWallet = payments.some((p) => p.mode === "WALLET");
  let walletError: string | null = null;
  if (hasWallet) {
    if (!selectedCustomer) {
      walletError = "Choose a customer to pay from wallet.";
    } else if (walletPaidPaisa > selectedCustomer.walletBalancePaisa) {
      walletError = `${selectedCustomer.name} has only ${formatNPR(selectedCustomer.walletBalancePaisa)} in wallet balance.`;
    }
  }
  const needsApproval = !isAdmin && (lineDiscountTotal > 0 || discountPaisa > 0);
  const approvalMissing = needsApproval && (!managerUsername.trim() || !managerPin.trim());

  const canSubmit =
    cart.length > 0 &&
    !cartError &&
    !discountInvalid &&
    totalPaisa > 0 &&
    !paymentError &&
    !walletError &&
    remainingPaisa === 0 &&
    payments.length > 0 &&
    (!hasCredit || customerId !== "") &&
    !approvalMissing;

  // ---- Handlers ----
  const addItem = (item: PosItem) => {
    if (item.kind === "RETAIL_PRODUCT" && item.stockQtyMilli <= 0) return;
    setCart((prev) => {
      const existing = prev.find((l) => l.itemId === item.id);
      if (existing) {
        const cur = qtyOf(existing.qty) ?? 0;
        const next = item.kind === "SERVICE" ? Math.floor(cur / 1000) * 1000 + 1000 : cur + 1000;
        return prev.map((l) => (l.itemId === item.id ? { ...l, qty: formatQtyFromMilli(next) } : l));
      }
      const defaultConsumables: CartConsumable[] =
        item.kind === "SERVICE"
          ? item.consumables
              .filter((link) => consumableById.has(link.consumableItemId))
              .map((link) => ({
                itemId: link.consumableItemId,
                qty: link.defaultQtyMilli > 0 ? formatQtyFromMilli(link.defaultQtyMilli) : "",
              }))
          : [];
      return [
        ...prev,
        {
          itemId: item.id,
          qty: "1",
          lineDiscount: "",
          staffId: "",
          consumables: defaultConsumables,
        },
      ];
    });
  };

  const stepQty = (itemId: string, deltaMilli: number) => {
    setCart((prev) =>
      prev
        .map((l) => {
          if (l.itemId !== itemId) return l;
          const cur = qtyOf(l.qty) ?? 0;
          const next = cur + deltaMilli;
          return { ...l, qty: formatQtyFromMilli(Math.max(0, next)) };
        })
        .filter((l) => (qtyOf(l.qty) ?? 0) > 0),
    );
  };

  const setQtyText = (itemId: string, raw: string) => {
    const clean = raw.replace(/[^\d.]/g, "");
    if (!/^\d*\.?\d{0,3}$/.test(clean) || clean.length > 9) return;
    setCart((prev) => prev.map((l) => (l.itemId === itemId ? { ...l, qty: clean } : l)));
  };

  const updateLine = (itemId: string, patch: Partial<CartLine>) =>
    setCart((prev) => prev.map((l) => (l.itemId === itemId ? { ...l, ...patch } : l)));

  const removeLine = (itemId: string) =>
    setCart((prev) => prev.filter((l) => l.itemId !== itemId));

  const addConsumable = (serviceItemId: string, consumableItemId: string) =>
    setCart((prev) =>
      prev.map((l) =>
        l.itemId === serviceItemId && !l.consumables.some((c) => c.itemId === consumableItemId)
          ? { ...l, consumables: [...l.consumables, { itemId: consumableItemId, qty: "" }] }
          : l,
      ),
    );

  const updateConsumableQty = (serviceItemId: string, consumableItemId: string, raw: string) => {
    const clean = raw.replace(/[^\d.]/g, "");
    if (!/^\d*\.?\d{0,3}$/.test(clean) || clean.length > 9) return;
    setCart((prev) =>
      prev.map((l) =>
        l.itemId === serviceItemId
          ? {
              ...l,
              consumables: l.consumables.map((c) =>
                c.itemId === consumableItemId ? { ...c, qty: clean } : c,
              ),
            }
          : l,
      ),
    );
  };

  const removeConsumable = (serviceItemId: string, consumableItemId: string) =>
    setCart((prev) =>
      prev.map((l) =>
        l.itemId === serviceItemId
          ? { ...l, consumables: l.consumables.filter((c) => c.itemId !== consumableItemId) }
          : l,
      ),
    );

  const updatePayment = (key: number, patch: Partial<PaymentLine>) =>
    setPayments((prev) => prev.map((p) => (p.key === key ? { ...p, ...patch } : p)));

  const addPayment = () => {
    if (payments.length >= 4) return;
    setPayments((prev) => {
      // When splitting, keep the single line's auto amount so it stays editable.
      const base = prev.length === 1 ? [{ ...prev[0], amount: singleAmountText }] : prev;
      const paid = base.reduce((s, p) => s + (paisaOf(p.amount) ?? 0), 0);
      const remaining = Math.max(0, totalPaisa - paid);
      return [
        ...base,
        {
          key: keyRef.current++,
          mode: "CASH",
          amount: remaining > 0 ? paisaToInput(remaining) : "",
          bankAccountId: "",
        },
      ];
    });
  };

  const removePayment = (key: number) =>
    setPayments((prev) => (prev.length > 1 ? prev.filter((p) => p.key !== key) : prev));

  const payload: PosCheckoutPayload = {
    items: parsedLines
      .filter((l) => l.qtyMilli > 0)
      .map((l) => ({
        itemId: l.item.id,
        qtyMilli: l.qtyMilli,
        lineDiscountPaisa: l.lineDiscountPaisa,
        staffId: cart.find((c) => c.itemId === l.item.id)?.staffId || null,
        consumables: l.consumables.map((c) => ({ itemId: c.itemId, qtyMilli: c.qtyMilli })),
      })),
    customerId: customerId || null,
    discountPaisa,
    payments: parsedPayments.map((p) => ({
      mode: p.mode,
      amountPaisa: p.amountPaisa,
      bankAccountId: p.mode === "BANK" ? p.bankAccountId : null,
    })),
    notes: null,
    managerUsername: needsApproval ? managerUsername.trim() || null : null,
    managerPin: needsApproval ? managerPin.trim() || null : null,
  };

  return (
    <div className="grid gap-5 lg:grid-cols-5">
      {/* ---------------- Item picker ---------------- */}
      <div className="space-y-4 lg:col-span-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search item, SKU or scan barcode..."
            className="h-11 pl-9"
            aria-label="Search items"
          />
        </div>

        <div className="flex flex-wrap gap-2">
          {(
            [
              ["ALL", `All (${items.length})`],
              ["SERVICE", `Services (${serviceCount})`],
              ["RETAIL_PRODUCT", `Products (${productCount})`],
            ] as const
          ).map(([key, label]) => (
            <Button
              key={key}
              type="button"
              size="sm"
              variant={tab === key ? "default" : "outline"}
              onClick={() => setTab(key)}
            >
              {label}
            </Button>
          ))}
        </div>

        {visibleItems.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              No items match your search.
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {visibleItems.map((item) => {
              const outOfStock = item.kind === "RETAIL_PRODUCT" && item.stockQtyMilli <= 0;
              const inCart = cart.find((l) => l.itemId === item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => addItem(item)}
                  disabled={outOfStock}
                  className={cn(
                    "flex flex-col items-start gap-1.5 rounded-xl border bg-card p-3 text-left shadow-sm transition-all hover:border-primary/50 hover:shadow-md active:scale-[0.99] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50",
                    inCart && "border-primary ring-1 ring-primary/30",
                  )}
                >
                  <div className="flex w-full items-start justify-between gap-2">
                    <span className="text-sm font-semibold leading-snug">{item.name}</span>
                    {inCart && (
                      <Badge variant="default" className="shrink-0">
                        {qtyOf(inCart.qty) !== null ? formatQtyFromMilli(qtyOf(inCart.qty) ?? 0) : "?"} {item.unit}
                      </Badge>
                    )}
                  </div>
                  <div className="flex w-full items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-semibold text-primary">
                      {formatNPR(item.salePricePaisa)}
                    </span>
                    {item.kind === "SERVICE" ? (
                      <Badge variant="secondary">Service</Badge>
                    ) : outOfStock ? (
                      <Badge variant="muted">Out of stock</Badge>
                    ) : (
                      <span className="text-muted-foreground">
                        Stock: {formatQtyFromMilli(item.stockQtyMilli)} {item.unit}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* ---------------- Cart & payment ---------------- */}
      <div className="lg:col-span-2">
        <Card className="lg:sticky lg:top-20">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <ShoppingCart className="h-4 w-4" />
              Current bill
            </CardTitle>
            <Badge variant="secondary">{tillSessionNo}</Badge>
          </CardHeader>
          <CardContent className="space-y-4">
            {cart.length === 0 ? (
              <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                Tap a service or product to add it to the bill.
              </p>
            ) : (
              <div className="space-y-2">
                {parsedLines.map(({ item, lineTotalPaisa, lineDiscountPaisa, netPaisa }) => {
                  const line = cart.find((l) => l.itemId === item.id)!;
                  const st = line.staffId ? staffById.get(line.staffId) : null;
                  const availableConsumables = consumables.filter(
                    (c) => !line.consumables.some((used) => used.itemId === c.id),
                  );
                  let commission = 0;
                  if (st && netPaisa > 0) {
                    try {
                      commission = percentBpOfPaisa(netPaisa, st.commissionRateBp);
                    } catch {
                      commission = 0;
                    }
                  }
                  return (
                    <div key={item.id} className="rounded-lg border bg-background/60 p-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{item.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {formatNPR(item.salePricePaisa)} / {item.unit}
                            {item.kind === "RETAIL_PRODUCT" && (
                              <> · stock {formatQtyFromMilli(item.stockQtyMilli)}</>
                            )}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeLine(item.id)}
                          className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-destructive cursor-pointer"
                          aria-label={`Remove ${item.name}`}
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="h-8 w-8"
                            onClick={() => stepQty(item.id, -1000)}
                            aria-label="Decrease quantity"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </Button>
                          <Input
                            value={line.qty}
                            onChange={(e) => setQtyText(item.id, e.target.value)}
                            inputMode="decimal"
                            className="h-8 w-16 px-2 text-center text-sm"
                            aria-label={`Quantity for ${item.name}`}
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="h-8 w-8"
                            onClick={() => stepQty(item.id, 1000)}
                            aria-label="Increase quantity"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                        <span className="font-mono text-sm font-semibold">
                          {formatNPR(lineTotalPaisa - lineDiscountPaisa)}
                        </span>
                      </div>
                      <div className="mt-2 grid grid-cols-2 gap-2">
                        <Select
                          value={line.staffId}
                          onChange={(e) => updateLine(item.id, { staffId: e.target.value })}
                          className="h-8 text-xs"
                          aria-label={`Staff for ${item.name}`}
                        >
                          <option value="">No staff</option>
                          {staff.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name} ({(s.commissionRateBp / 100).toFixed(1)}%)
                            </option>
                          ))}
                        </Select>
                        <Input
                          value={line.lineDiscount}
                          onChange={(e) => updateLine(item.id, { lineDiscount: e.target.value })}
                          inputMode="decimal"
                          placeholder="Line discount Rs."
                          className="h-8 text-right text-xs"
                          aria-label={`Line discount for ${item.name}`}
                        />
                      </div>
                      {st && (
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          Commission for {st.name}: {formatNPR(commission)}
                        </p>
                      )}
                      {item.kind === "SERVICE" && (
                        <div className="mt-2 rounded-md border border-dashed bg-muted/20 p-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                              Consumables used
                            </span>
                            {availableConsumables.length > 0 && (
                              <Select
                                value=""
                                onChange={(e) => {
                                  if (e.target.value) addConsumable(item.id, e.target.value);
                                }}
                                className="h-7 w-auto max-w-44 text-xs"
                                aria-label={`Add consumable to ${item.name}`}
                              >
                                <option value="">+ Add consumable</option>
                                {availableConsumables.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name} ({formatQtyFromMilli(c.stockQtyMilli)} {c.unit})
                                  </option>
                                ))}
                              </Select>
                            )}
                          </div>
                          {line.consumables.length === 0 ? (
                            <p className="mt-1 text-[11px] text-muted-foreground">
                              None recorded. Add a consumable if this service used one.
                            </p>
                          ) : (
                            <div className="mt-1.5 space-y-1.5">
                              {line.consumables.map((used) => {
                                const cons = consumableById.get(used.itemId);
                                if (!cons) return null;
                                return (
                                  <div key={used.itemId} className="flex items-center gap-2">
                                    <div className="min-w-0 flex-1">
                                      <p className="truncate text-xs font-medium">{cons.name}</p>
                                      <p className="text-[10px] text-muted-foreground">
                                        In stock {formatQtyFromMilli(cons.stockQtyMilli)} {cons.unit}
                                      </p>
                                    </div>
                                    <Input
                                      value={used.qty}
                                      onChange={(e) =>
                                        updateConsumableQty(item.id, cons.id, e.target.value)
                                      }
                                      inputMode="decimal"
                                      placeholder="0"
                                      className="h-7 w-16 px-2 text-right text-xs"
                                      aria-label={`${cons.name} used for ${item.name}`}
                                    />
                                    <span className="w-7 text-[11px] text-muted-foreground">
                                      {cons.unit}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => removeConsumable(item.id, cons.id)}
                                      className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-destructive cursor-pointer"
                                      aria-label={`Remove ${cons.name} from ${item.name}`}
                                    >
                                      <X className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                          <p className="mt-1 text-[10px] text-muted-foreground">
                            Enter the total used for this service line. Blank or zero means not used.
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="space-y-2 border-t pt-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Subtotal</span>
                <span className="font-mono font-medium">{formatNPR(subtotalPaisa)}</span>
              </div>
              {lineDiscountTotal > 0 && (
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Line discounts</span>
                  <span className="font-mono font-medium">-{formatNPR(lineDiscountTotal)}</span>
                </div>
              )}
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Bill discount (Rs.)</span>
                <Input
                  value={discount}
                  onChange={(e) => setDiscount(e.target.value)}
                  inputMode="decimal"
                  placeholder="0.00"
                  className="h-8 w-28 text-right"
                  aria-label="Discount in rupees"
                />
              </div>
              {discountInvalid && (
                <p className="text-xs text-destructive">
                  Discount must be a valid amount up to {formatNPR(maxBillDiscount)}.
                </p>
              )}
              {vat.enabled && (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Taxable value</span>
                    <span className="font-mono font-medium">{formatNPR(taxablePaisa)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">VAT ({vat.ratePercent}%)</span>
                    <span className="font-mono font-medium">{formatNPR(vatPaisa)}</span>
                  </div>
                </>
              )}
              <div className="flex items-center justify-between border-t pt-2 text-base">
                <span className="font-semibold">Total</span>
                <span className="font-mono font-bold text-primary">{formatNPR(totalPaisa)}</span>
              </div>
              {commissionTotal > 0 && (
                <p className="text-xs text-muted-foreground">
                  Staff commission on this bill: {formatNPR(commissionTotal)}
                </p>
              )}
            </div>

            <Field
              label="Customer"
              hint={
                selectedCustomer
                  ? [
                      selectedCustomer.creditLimitPaisa
                        ? `Credit limit ${formatNPR(selectedCustomer.creditLimitPaisa)}`
                        : null,
                      `Wallet ${formatNPR(selectedCustomer.walletBalancePaisa)}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : "Optional for cash sales. Required for credit or wallet."
              }
            >
              <Select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                <option value="">Walk-in customer</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.phone ? ` · ${c.phone}` : ""}
                  </option>
                ))}
              </Select>
            </Field>

            <form action={formAction} className="space-y-4">
              <input type="hidden" name="payload" value={JSON.stringify(payload)} />

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium">Payment</p>
                  {payments.length < 4 && (
                    <Button type="button" variant="ghost" size="sm" onClick={addPayment}>
                      <Plus className="h-3.5 w-3.5" />
                      Add split payment
                    </Button>
                  )}
                </div>

                {parsedPayments.map((p) => (
                  <div key={p.key} className="space-y-2 rounded-lg border bg-background/60 p-2.5">
                    <div className="flex items-center gap-2">
                      <Select
                        value={p.mode}
                        onChange={(e) =>
                          updatePayment(p.key, { mode: e.target.value as PaymentLine["mode"] })
                        }
                        className="h-9"
                        aria-label="Payment mode"
                      >
                        <option value="CASH">Cash</option>
                        <option value="BANK">Bank / QR</option>
                        <option value="CREDIT">Credit (customer due)</option>
                        <option value="WALLET">Customer wallet</option>
                      </Select>
                      {payments.length === 1 ? (
                        <Input
                          value={singleAmountText}
                          readOnly
                          inputMode="decimal"
                          placeholder="0.00"
                          className="h-9 w-28 bg-muted text-right"
                          aria-label="Payment amount (bill total)"
                        />
                      ) : (
                        <Input
                          value={p.amount}
                          onChange={(e) => updatePayment(p.key, { amount: e.target.value })}
                          inputMode="decimal"
                          placeholder="0.00"
                          className="h-9 w-28 text-right"
                          aria-label="Payment amount in rupees"
                        />
                      )}
                      {payments.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removePayment(p.key)}
                          className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-destructive cursor-pointer"
                          aria-label="Remove payment"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                    {p.mode === "BANK" && (
                      <Select
                        value={p.bankAccountId}
                        onChange={(e) => updatePayment(p.key, { bankAccountId: e.target.value })}
                        className="h-9"
                        aria-label="Bank account"
                      >
                        <option value="">Choose bank / QR account...</option>
                        {banks.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </Select>
                    )}
                  </div>
                ))}

                {banks.length === 0 && payments.some((p) => p.mode === "BANK") && (
                  <p className="text-xs text-muted-foreground">
                    No bank accounts yet. Add one in Bank Accounts, or use Cash / Credit.
                  </p>
                )}

                {remainingPaisa === 0 && paidPaisa > 0 ? (
                  <p className="text-xs font-medium text-success">Payments match the bill total.</p>
                ) : remainingPaisa > 0 ? (
                  <p className="text-xs font-medium text-destructive">
                    Remaining to assign: {formatNPR(remainingPaisa)}
                  </p>
                ) : paidPaisa > totalPaisa ? (
                  <p className="text-xs font-medium text-destructive">
                    Payments are over the total by {formatNPR(paidPaisa - totalPaisa)}.
                  </p>
                ) : null}

                {hasCredit && !customerId && (
                  <p className="text-xs font-medium text-destructive">
                    Choose a customer above for a credit sale.
                  </p>
                )}
                {walletError && <p className="text-xs font-medium text-destructive">{walletError}</p>}
              </div>

              {needsApproval && (
                <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
                  <p className="text-xs font-medium text-amber-900">
                    A cashier discount needs admin approval. Ask an admin to enter their username and
                    PIN.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      value={managerUsername}
                      onChange={(e) => setManagerUsername(e.target.value)}
                      placeholder="Admin username"
                      autoComplete="off"
                      className="h-8 text-xs"
                      aria-label="Manager username"
                    />
                    <Input
                      value={managerPin}
                      onChange={(e) => setManagerPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
                      placeholder="Admin PIN"
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      className="h-8 text-xs"
                      aria-label="Manager PIN"
                    />
                  </div>
                </div>
              )}

              {cartError && <p className="text-xs font-medium text-destructive">{cartError}</p>}
              {paymentError && cart.length > 0 && (
                <p className="text-xs text-destructive">{paymentError}</p>
              )}
              <FormError error={state.error} />

              <SubmitButton
                className="h-12 w-full text-base"
                disabled={!canSubmit}
                pendingText="Saving sale..."
              >
                Complete Sale · {formatNPR(totalPaisa)}
              </SubmitButton>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
