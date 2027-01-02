"use client";

import { useActionState, useMemo, useRef, useState } from "react";
import { AlertTriangle, Minus, Plus, Search, ShoppingCart, Trash2, X, Zap } from "lucide-react";
import { checkoutAction } from "./actions";
import { Field, FormError } from "@/components/form-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import type {
  PosApprover,
  PosBank,
  PosCheckoutPayload,
  PosConsumable,
  PosConsumableDefault,
  PosCustomer,
  PosItem,
  PosStaff,
} from "@/lib/pos-types";
import { formatNPR, paisaToInput, parseRupeesToPaisa, percentBpOfPaisa } from "@/lib/money";
import { formatQtyFromMilli, parseQtyToMilli } from "@/lib/quantity";
import { qtyValuePaisa } from "@/lib/accounting/inventory";
import { PAYMENT_PROVIDERS } from "@/lib/payments";
import { roleLabel } from "@/lib/permissions";
import {
  previewBatchAllocations,
  type BatchPreviewAllocation,
} from "@/lib/batch-preview";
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
type PaymentLine = {
  key: number;
  mode: PaymentMode;
  amount: string;
  bankAccountId: string;
  provider: string;
  providerTxnId: string;
  fee: string;
};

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

function defaultQtyText(defaultQtyMilli: number): string {
  return defaultQtyMilli > 0 ? formatQtyFromMilli(defaultQtyMilli) : "";
}

type ParsedConsumable = { itemId: string; consumable: PosConsumable; qtyMilli: number };
type ParsedLine = {
  item: PosItem;
  qtyMilli: number;
  lineTotalPaisa: number;
  lineDiscountPaisa: number;
  netPaisa: number;
  consumables: ParsedConsumable[];
  batchAllocations: BatchPreviewAllocation[];
  consumableAllocations: Array<{ itemId: string; allocations: BatchPreviewAllocation[] }>;
};

function batchExpiryText(a: { expiryDate: string | Date | null; expiryBsDate?: string | null }): string {
  if (!a.expiryDate) return "No expiry";
  const iso = typeof a.expiryDate === "string" ? a.expiryDate : a.expiryDate.toISOString();
  const day = iso.slice(0, 10);
  return a.expiryBsDate ? `${day} (${a.expiryBsDate} BS)` : day;
}
type ParsedPayment = PaymentLine & { amountPaisa: number; feePaisa: number };

function computeCart(
  cart: CartLine[],
  itemById: Map<string, PosItem>,
  consumableById: Map<string, PosConsumable>,
) {
  let error: string | null = null;
  let batchError: string | null = null;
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
    let batchAllocations: BatchPreviewAllocation[] = [];
    if (item.kind === "RETAIL_PRODUCT" && qtyMilli > 0) {
      const preview = previewBatchAllocations(item.batches, qtyMilli);
      batchAllocations = preview.allocations;
      if (preview.expiredQtyMilli > 0) {
        const bad = preview.allocations.find((a) => a.expired);
        batchError =
          batchError ??
          `Expired batch blocked: FIFO takes ${item.name} from batch ${bad?.batchNo || "(no number)"} (expiry ${bad ? batchExpiryText(bad) : "?"}). Write it off or hold it before selling.`;
        error = error ?? batchError;
      }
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
      batchAllocations,
      consumableAllocations: [],
    };
  });
  const consumableAllocByItem = new Map<string, BatchPreviewAllocation[]>();
  for (const [consumableId, totalMilli] of usedTotals) {
    const consumable = consumableById.get(consumableId);
    if (!consumable) continue;
    if (totalMilli > consumable.stockQtyMilli) {
      error =
        error ??
        `Not enough stock for ${consumable.name}. Needed ${formatQtyFromMilli(totalMilli)} ${consumable.unit}, in stock ${formatQtyFromMilli(consumable.stockQtyMilli)} ${consumable.unit}.`;
    }
    const preview = previewBatchAllocations(consumable.batches, totalMilli);
    consumableAllocByItem.set(consumableId, preview.allocations);
    if (preview.expiredQtyMilli > 0) {
      const bad = preview.allocations.find((a) => a.expired);
      batchError =
        batchError ??
        `Expired batch blocked: FIFO takes ${consumable.name} from batch ${bad?.batchNo || "(no number)"} (expiry ${bad ? batchExpiryText(bad) : "?"}). Write it off or hold it before selling.`;
      error = error ?? batchError;
    }
  }
  const linesWithAllocations = lines.map((l) => ({
    ...l,
    consumableAllocations: l.consumables
      .filter((c, idx, arr) => arr.findIndex((x) => x.itemId === c.itemId) === idx)
      .map((c) => ({
        itemId: c.itemId,
        allocations: consumableAllocByItem.get(c.itemId) ?? [],
      })),
  }));
  const subtotalPaisa = lines.reduce((s, l) => s + l.lineTotalPaisa, 0);
  const lineDiscountTotal = lines.reduce((s, l) => s + l.lineDiscountPaisa, 0);
  return { lines: linesWithAllocations, subtotalPaisa, lineDiscountTotal, error, batchError };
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
    let feePaisa = 0;
    if (p.mode === "BANK" && p.fee.trim()) {
      const fee = paisaOf(p.fee);
      if (fee === null || fee < 0) {
        error = error ?? "Enter a valid provider fee (zero or more).";
      } else if (amountPaisa > 0 && fee >= amountPaisa) {
        error = error ?? "Provider fee must be less than the payment amount.";
      } else {
        feePaisa = fee;
      }
    }
    if (p.mode === "BANK" && p.providerTxnId.trim() && !p.provider) {
      error = error ?? "Choose the QR / wallet provider for the transaction id.";
    }
    return { ...p, amountPaisa, feePaisa };
  });
  const paidPaisa = lines.reduce((s, p) => s + p.amountPaisa, 0);
  return { lines, error, paidPaisa };
}

const softCheckButtonClass =
  "h-7 gap-1 border-amber-300 bg-card px-2 text-[11px] font-medium text-amber-900 hover:bg-amber-100 hover:text-amber-900";

type UsualConsumableReminder = {
  serviceItemId: string;
  serviceName: string;
  consumables: { consumable: PosConsumable; defaultText: string }[];
};

type BlankConsumableReminder = {
  serviceItemId: string;
  serviceName: string;
  consumable: PosConsumable;
  fillQty: string | null;
};

// Soft checks shown before checkout. They never block the sale.
function buildConsumableReminders(
  parsedLines: ParsedLine[],
  cart: CartLine[],
  consumableById: Map<string, PosConsumable>,
) {
  const usualReminders: UsualConsumableReminder[] = [];
  const blankQuantityReminders: BlankConsumableReminder[] = [];
  for (const line of parsedLines) {
    if (line.item.kind !== "SERVICE" || line.qtyMilli <= 0) continue;
    const cartLine = cart.find((c) => c.itemId === line.item.id);
    if (!cartLine) continue;
    const usualItems: UsualConsumableReminder["consumables"] = [];
    for (const link of line.item.consumables) {
      const consumable = consumableById.get(link.consumableItemId);
      if (consumable) {
        usualItems.push({ consumable, defaultText: defaultQtyText(link.defaultQtyMilli) });
      }
    }
    if (usualItems.length > 0 && cartLine.consumables.length === 0) {
      usualReminders.push({
        serviceItemId: line.item.id,
        serviceName: line.item.name,
        consumables: usualItems,
      });
    }
    for (const entry of cartLine.consumables) {
      if (entry.qty.trim() !== "") continue;
      const consumable = consumableById.get(entry.itemId);
      if (!consumable) continue;
      const usualLink = line.item.consumables.find((l) => l.consumableItemId === entry.itemId);
      blankQuantityReminders.push({
        serviceItemId: line.item.id,
        serviceName: line.item.name,
        consumable,
        fillQty: usualLink ? defaultQtyText(usualLink.defaultQtyMilli) || null : null,
      });
    }
  }
  return { usualReminders, blankQuantityReminders };
}

// Search and pick the consumables used by one service line. Linked (usual) consumables show
// first with their default quantity as a hint, but nothing is added until staff pick it.
function ConsumablePicker({
  serviceName,
  available,
  usualLinks,
  onAdd,
}: {
  serviceName: string;
  available: PosConsumable[];
  usualLinks: PosConsumableDefault[];
  onAdd: (consumableItemId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const usualById = new Map(
    usualLinks.map((link) => [link.consumableItemId, link.defaultQtyMilli]),
  );
  const q = query.trim().toLowerCase();
  const matches = available
    .filter(
      (c) =>
        !q ||
        [
          c.name,
          c.sku ?? "",
          c.barcode ?? "",
          c.supplierItemCode ?? "",
          ...(c.oldSkus ?? []),
        ].some((t) => t.toLowerCase().includes(q)),
    )
    .sort((a, b) => {
      const aUsual = usualById.has(a.id) ? 0 : 1;
      const bUsual = usualById.has(b.id) ? 0 : 1;
      return aUsual !== bUsual ? aUsual - bUsual : a.name.localeCompare(b.name);
    });
  const pick = (consumableItemId: string) => {
    onAdd(consumableItemId);
    setQuery("");
    setOpen(true);
  };
  return (
    <div
      className="relative mt-1.5"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setQuery("");
            setOpen(false);
            return;
          }
          if (e.key === "Enter") {
            e.preventDefault();
            if (q && matches.length > 0) pick(matches[0].id);
          }
        }}
        placeholder="Search by name, SKU or barcode..."
        className={cn("h-8 pl-8 text-xs", query && "pr-14")}
        aria-label={`Search consumables for ${serviceName}`}
        autoComplete="off"
      />
      {query && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setQuery("")}
          className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer rounded-md px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          aria-label="Clear consumable search"
        >
          Clear
        </button>
      )}
      {open && (
        <div className="absolute left-0 right-0 z-20 mt-1 overflow-hidden rounded-lg border bg-card shadow-md">
          {matches.length === 0 ? (
            <p className="px-3 py-2 text-[11px] text-muted-foreground">
              No consumables match &ldquo;{query.trim()}&rdquo;.
            </p>
          ) : (
            <ul className="max-h-48 divide-y overflow-y-auto">
              {matches.map((c) => {
                const usualQty = usualById.get(c.id);
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => pick(c.id)}
                      aria-label={`Add ${c.name} to ${serviceName}`}
                      className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-accent/60"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-medium">{c.name}</span>
                        <span className="block text-[10px] text-muted-foreground">
                          {c.sku ? `${c.sku} · ` : ""}In stock{" "}
                          {formatQtyFromMilli(c.stockQtyMilli)} {c.unit}
                          {usualQty !== undefined && usualQty > 0
                            ? ` · default ${formatQtyFromMilli(usualQty)} ${c.unit}`
                            : ""}
                        </span>
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-primary">
                        <Plus className="h-3 w-3" /> Add
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export function PosTerminal({
  tillSessionNo,
  items,
  consumables,
  customers,
  banks,
  staff,
  vat,
  canApproveDiscounts,
  discountThresholdPaisa,
  approvers,
}: {
  tillSessionNo: string;
  items: PosItem[];
  consumables: PosConsumable[];
  customers: PosCustomer[];
  banks: PosBank[];
  staff: PosStaff[];
  vat: { enabled: boolean; ratePercent: number };
  canApproveDiscounts: boolean;
  discountThresholdPaisa: number;
  approvers: PosApprover[];
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(checkoutAction, {});
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<"ALL" | "SERVICE" | "RETAIL_PRODUCT">("ALL");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [discount, setDiscount] = useState("");
  const [notes, setNotes] = useState("");
  const [managerUsername, setManagerUsername] = useState("");
  const [managerPin, setManagerPin] = useState("");
  const [payments, setPayments] = useState<PaymentLine[]>([
    {
      key: 1,
      mode: "CASH",
      amount: "",
      bankAccountId: "",
      provider: "",
      providerTxnId: "",
      fee: "",
    },
  ]);
  const [categoryFilter, setCategoryFilter] = useState("");
  const keyRef = useRef(2);

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const consumableById = useMemo(
    () => new Map(consumables.map((c) => [c.id, c])),
    [consumables],
  );
  const staffById = useMemo(() => new Map(staff.map((s) => [s.id, s])), [staff]);

  const query = search.trim().toLowerCase();
  const searchResults = query
    ? items.filter((i) =>
        [
          i.name,
          i.sku ?? "",
          i.barcode ?? "",
          i.supplierItemCode ?? "",
          ...(i.oldSkus ?? []),
        ].some((t) => t.toLowerCase().includes(query)),
      )
    : [];
  const categoryOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const i of items) {
      if (i.categoryId && i.categoryName) map.set(i.categoryId, i.categoryName);
    }
    return [...map.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [items]);
  const visibleItems = items.filter(
    (i) =>
      (tab === "ALL" || i.kind === tab) && (!categoryFilter || i.categoryId === categoryFilter),
  );
  const serviceCount = items.filter((i) => i.kind === "SERVICE").length;
  const productCount = items.length - serviceCount;

  // ---- Cart maths ----
  const {
    lines: parsedLines,
    subtotalPaisa,
    lineDiscountTotal,
    error: cartError,
    batchError,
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
  const totalDiscountPaisa = lineDiscountTotal + discountPaisa;
  const needsApproval = !canApproveDiscounts && totalDiscountPaisa > discountThresholdPaisa;
  const approvalMissing = needsApproval && (!managerUsername.trim() || !managerPin.trim());

  const canSubmit =
    cart.length > 0 &&
    !cartError &&
    !batchError &&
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
      // Consumables are never added automatically. Staff search and pick the ones used.
      return [
        ...prev,
        {
          itemId: item.id,
          qty: "1",
          lineDiscount: "",
          staffId: "",
          consumables: [],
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

  const addConsumable = (serviceItemId: string, consumableItemId: string, qty = "") =>
    setCart((prev) =>
      prev.map((l) =>
        l.itemId === serviceItemId && !l.consumables.some((c) => c.itemId === consumableItemId)
          ? { ...l, consumables: [...l.consumables, { itemId: consumableItemId, qty }] }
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
          provider: "",
          providerTxnId: "",
          fee: "",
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
      provider: p.mode === "BANK" && p.provider ? p.provider : null,
      providerTxnId:
        p.mode === "BANK" && p.provider ? p.providerTxnId.trim() || null : null,
      feePaisa: p.mode === "BANK" ? p.feePaisa : 0,
    })),
    notes: notes.trim() || null,
    managerUsername: needsApproval ? managerUsername.trim() || null : null,
    managerPin: needsApproval ? managerPin.trim() || null : null,
  };

  const { usualReminders, blankQuantityReminders } = buildConsumableReminders(
    parsedLines,
    cart,
    consumableById,
  );
  const hasConsumableReminders =
    usualReminders.length > 0 || blankQuantityReminders.length > 0;

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(280px,30%)]">
      {/* ---------------- Quick pick (right on desktop, sticky while the bill scrolls) ---------------- */}
      <div className="order-1 lg:sticky lg:top-20 lg:order-2 lg:self-start">
        <Card className="flex flex-col overflow-hidden lg:max-h-[calc(100vh-6rem)]">
          <CardHeader className="shrink-0 space-y-1 px-3 pb-2 pt-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Zap className="h-4 w-4 text-primary" /> Quick pick
            </CardTitle>
            <CardDescription className="text-xs">
              Search or tap a service or product to add it to the bill.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col gap-2 px-3 pb-3">
            <div className="relative shrink-0">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setSearch("");
                }}
                placeholder="Search or scan item..."
                className={cn("h-9 pl-8 text-sm", search && "pr-14")}
                aria-label="Search items"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer rounded-md px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  aria-label="Clear search"
                >
                  Clear
                </button>
              )}
            </div>

            {query ? (
              <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border bg-card">
                {searchResults.length === 0 ? (
                  <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                    No items match &ldquo;{search.trim()}&rdquo;.
                  </p>
                ) : (
                  <ul className="divide-y">
                    {searchResults.map((item) => {
                      const outOfStock =
                        item.kind === "RETAIL_PRODUCT" && item.stockQtyMilli <= 0;
                      const inCart = cart.find((l) => l.itemId === item.id);
                      const inCartQty = inCart ? qtyOf(inCart.qty) : null;
                      return (
                        <li key={item.id}>
                          <button
                            type="button"
                            onClick={() => {
                              addItem(item);
                              setSearch("");
                            }}
                            disabled={outOfStock}
                            aria-label={`Add ${item.name} to the bill`}
                            className="flex w-full cursor-pointer items-start justify-between gap-2 px-2.5 py-2 text-left transition-colors hover:bg-accent/50 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="rounded bg-accent px-1 py-0.5 font-mono text-[10px] font-semibold text-primary">
                                  {item.sku ?? "NO SKU"}
                                </span>
                                {inCart && (
                                  <Badge
                                    variant="default"
                                    className="h-4 px-1.5 py-0 text-[10px]"
                                  >
                                    In bill
                                    {inCartQty !== null
                                      ? ` × ${formatQtyFromMilli(inCartQty)}`
                                      : ""}
                                  </Badge>
                                )}
                              </div>
                              <p className="text-xs font-semibold leading-snug">{item.name}</p>
                              <p className="text-[10px] text-muted-foreground">
                                {item.kind === "SERVICE"
                                  ? "Service"
                                  : outOfStock
                                    ? "Out of stock"
                                    : `In stock ${formatQtyFromMilli(item.stockQtyMilli)} ${item.unit}`}
                              </p>
                            </div>
                            <div className="flex shrink-0 flex-col items-end gap-0.5">
                              <span className="font-mono text-xs font-semibold">
                                {formatNPR(item.salePricePaisa)}
                              </span>
                              <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-primary">
                                <Plus className="h-3 w-3" />
                                {outOfStock ? "Unavailable" : "Add"}
                              </span>
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ) : (
              <>
                <div className="flex shrink-0 flex-wrap gap-1.5">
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
                      className="h-7 px-2 text-xs"
                      onClick={() => setTab(key)}
                    >
                      {label}
                    </Button>
                  ))}
                </div>

                {categoryOptions.length > 0 && (
                  <SearchableSelect
                    value={categoryFilter}
                    onChange={setCategoryFilter}
                    options={categoryOptions.map((c) => ({
                      value: c.id,
                      label: c.name,
                      keywords: c.name,
                    }))}
                    placeholder="All categories"
                    searchPlaceholder="Search category..."
                    size="sm"
                    className="w-44 shrink-0"
                    aria-label="Filter Quick pick by category"
                  />
                )}

                {visibleItems.length === 0 ? (
                  <p className="rounded-lg border border-dashed px-3 py-6 text-center text-xs text-muted-foreground">
                    No items in this tab yet.
                  </p>
                ) : (
                  <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
                    <div className="grid grid-cols-2 gap-2">
                      {visibleItems.map((item) => {
                        const outOfStock =
                          item.kind === "RETAIL_PRODUCT" && item.stockQtyMilli <= 0;
                        const inCart = cart.find((l) => l.itemId === item.id);
                        const cartQty = inCart ? qtyOf(inCart.qty) : null;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => addItem(item)}
                            disabled={outOfStock}
                            className={cn(
                              "flex min-h-[76px] cursor-pointer flex-col items-stretch gap-1 rounded-lg border bg-card p-2 text-left shadow-sm transition-all hover:border-primary/50 hover:shadow-md active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50",
                              inCart && "border-primary ring-1 ring-primary/30",
                            )}
                          >
                            <div className="flex w-full items-start justify-between gap-1">
                              <span className="line-clamp-2 text-xs font-semibold leading-snug">
                                {item.name}
                              </span>
                              {inCart && (
                                <Badge
                                  variant="default"
                                  className="h-4 shrink-0 px-1 py-0 text-[10px]"
                                >
                                  ×{cartQty !== null ? formatQtyFromMilli(cartQty) : "?"}
                                </Badge>
                              )}
                            </div>
                            <div className="mt-auto space-y-0.5">
                              <div className="font-mono text-[11px] font-semibold text-primary">
                                {formatNPR(item.salePricePaisa)}
                              </div>
                              {item.kind === "SERVICE" ? (
                                <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                                  Service
                                </Badge>
                              ) : outOfStock ? (
                                <Badge variant="muted" className="px-1.5 py-0 text-[10px]">
                                  Out of stock
                                </Badge>
                              ) : (
                                <span className="block truncate text-[10px] text-muted-foreground">
                                  Stock {formatQtyFromMilli(item.stockQtyMilli)} {item.unit}
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ---------------- Current bill (left, wider on desktop) ---------------- */}
      <div className="order-2 min-w-0 lg:order-1">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <ShoppingCart className="h-4 w-4" />
              Current bill
            </CardTitle>
            <Badge variant="secondary">{tillSessionNo}</Badge>
          </CardHeader>
          <CardContent className="space-y-3">
            {cart.length === 0 ? (
              <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                Search or use Quick pick to add a service or product.
              </p>
            ) : (
              <div className="space-y-2">
                {parsedLines.map(
                  ({
                    item,
                    lineTotalPaisa,
                    lineDiscountPaisa,
                    netPaisa,
                    batchAllocations,
                    consumableAllocations,
                  }) => {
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
                          {batchAllocations.length > 0 && (
                            <div className="mt-1 space-y-0.5">
                              {batchAllocations.map((a) => (
                                <p
                                  key={a.batchId}
                                  className={cn(
                                    "text-[11px] leading-snug",
                                    a.expired
                                      ? "font-semibold text-destructive"
                                      : "text-muted-foreground",
                                  )}
                                >
                                  Batch {a.batchNo || "(no number)"} · exp {batchExpiryText(a)} ·{" "}
                                  {formatQtyFromMilli(a.qtyMilli)} {item.unit}
                                  {a.expired ? " · EXPIRED" : ""}
                                </p>
                              ))}
                            </div>
                          )}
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
                        <SearchableSelect
                          value={line.staffId}
                          onChange={(id) => updateLine(item.id, { staffId: id })}
                          options={staff.map((s) => ({
                            value: s.id,
                            label: `${s.name} (${(s.commissionRateBp / 100).toFixed(1)}%)`,
                            keywords: s.name,
                          }))}
                          placeholder="No staff"
                          searchPlaceholder="Search staff..."
                          size="sm"
                          aria-label={`Staff for ${item.name}`}
                        />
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
                            {line.consumables.length > 0 && (
                              <span className="text-[10px] font-medium text-muted-foreground">
                                {line.consumables.length} selected
                              </span>
                            )}
                          </div>
                          {availableConsumables.length > 0 && (
                            <ConsumablePicker
                              serviceName={item.name}
                              available={availableConsumables}
                              usualLinks={item.consumables}
                              onAdd={(consumableItemId) =>
                                addConsumable(item.id, consumableItemId)
                              }
                            />
                          )}
                          {consumables.length === 0 ? (
                            <p className="mt-1 text-[11px] text-muted-foreground">
                              No salon consumables exist yet. Add them in Items &amp; Services.
                            </p>
                          ) : line.consumables.length === 0 ? (
                            <p className="mt-1 text-[11px] text-muted-foreground">
                              None added yet. Search and select each consumable this service used.
                            </p>
                          ) : (
                            <div className="mt-1.5 space-y-1.5">
                              {line.consumables.map((used) => {
                                const cons = consumableById.get(used.itemId);
                                if (!cons) return null;
                                const allocs =
                                  consumableAllocations.find((x) => x.itemId === cons.id)
                                    ?.allocations ?? [];
                                return (
                                  <div key={used.itemId} className="flex items-center gap-2">
                                    <div className="min-w-0 flex-1">
                                      <p className="truncate text-xs font-medium">{cons.name}</p>
                                      <p className="text-[10px] text-muted-foreground">
                                        In stock {formatQtyFromMilli(cons.stockQtyMilli)} {cons.unit}
                                      </p>
                                      {allocs.map((a) => (
                                        <p
                                          key={a.batchId}
                                          className={cn(
                                            "text-[10px] leading-snug",
                                            a.expired
                                              ? "font-semibold text-destructive"
                                              : "text-muted-foreground",
                                          )}
                                        >
                                          Batch {a.batchNo || "(no number)"} · exp{" "}
                                          {batchExpiryText(a)} · {formatQtyFromMilli(a.qtyMilli)}{" "}
                                          {cons.unit}
                                          {a.expired ? " · EXPIRED" : ""}
                                        </p>
                                      ))}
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

            <div className="grid gap-4 border-t pt-3 md:grid-cols-5">
              <div className="space-y-3 md:col-span-3">
                <Field
                  label="Customer"
                  hint={
                    selectedCustomer
                      ? [
                          selectedCustomer.creditLimitPaisa
                            ? `Credit limit ${formatNPR(selectedCustomer.creditLimitPaisa)}`
                            : null,
                          `Credit days: ${selectedCustomer.creditDays}`,
                          `Wallet ${formatNPR(selectedCustomer.walletBalancePaisa)}`,
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : "Optional for cash sales. Required for credit or wallet."
                  }
                >
                  <SearchableSelect
                    value={customerId}
                    onChange={setCustomerId}
                    options={customers.map((c) => ({
                      value: c.id,
                      label: `${c.name}${c.phone ? ` · ${c.phone}` : ""}`,
                      keywords: `${c.name} ${c.phone}`,
                    }))}
                    placeholder="Walk-in customer"
                    searchPlaceholder="Search customer name or phone..."
                    aria-label="Customer"
                  />
                </Field>

                <Field label="Bill remarks (optional)">
                  <textarea
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    rows={3}
                    maxLength={300}
                    placeholder="Add a note for this bill, such as a service request or reference."
                    aria-label="Bill remarks"
                    className="min-h-[72px] w-full resize-y rounded-md border border-input bg-card px-3 py-2 text-sm shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </Field>
              </div>

              <div className="flex flex-col gap-2 rounded-lg border bg-muted/20 p-3 text-sm md:col-span-2">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">Subtotal:</span>
                  <span className="font-mono font-semibold">{formatNPR(subtotalPaisa)}</span>
                </div>
                {lineDiscountTotal > 0 && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-muted-foreground">Line discounts:</span>
                    <span className="font-mono font-semibold">-{formatNPR(lineDiscountTotal)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 py-1 pl-3 pr-1.5">
                  <span className="text-xs font-semibold text-amber-900">Bill discount (Rs.):</span>
                  <Input
                    value={discount}
                    onChange={(e) => setDiscount(e.target.value)}
                    inputMode="decimal"
                    placeholder="0.00"
                    className="h-8 w-24 bg-card px-2 text-right text-sm"
                    aria-label="Discount in rupees"
                  />
                </div>
                {discountInvalid && (
                  <p className="text-xs text-destructive">
                    Discount must be a valid amount up to {formatNPR(maxBillDiscount)}.
                  </p>
                )}
                {!canApproveDiscounts && discountThresholdPaisa > 0 && (
                  <p className="text-[11px] text-muted-foreground">
                    Discounts up to {formatNPR(discountThresholdPaisa)} need no approval. Larger
                    discounts need an approver.
                  </p>
                )}
                {vat.enabled && (
                  <>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-muted-foreground">Taxable value:</span>
                      <span className="font-mono font-semibold">{formatNPR(taxablePaisa)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-muted-foreground">VAT ({vat.ratePercent}%):</span>
                      <span className="font-mono font-semibold">{formatNPR(vatPaisa)}</span>
                    </div>
                  </>
                )}
                <div className="mt-auto flex items-baseline justify-between gap-3 border-t pt-2">
                  <span className="text-base font-bold">Total:</span>
                  <span className="font-mono text-base font-bold text-primary">
                    {formatNPR(totalPaisa)}
                  </span>
                </div>
                {commissionTotal > 0 && (
                  <p className="text-[11px] text-muted-foreground">
                    Staff commission: {formatNPR(commissionTotal)}
                  </p>
                )}
              </div>
            </div>

            <form
              action={formAction}
              className="space-y-3 rounded-lg border bg-background/40 p-3"
            >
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
                  <div key={p.key} className="space-y-2">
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
                      <div className="space-y-2">
                        <SearchableSelect
                          value={p.bankAccountId}
                          onChange={(id) => updatePayment(p.key, { bankAccountId: id })}
                          options={banks.map((b) => ({ value: b.id, label: b.name, keywords: b.name }))}
                          placeholder="Choose bank / QR account..."
                          searchPlaceholder="Search bank account..."
                          aria-label="Bank account"
                        />
                        <div className="grid gap-2 sm:grid-cols-3">
                          <Select
                            value={p.provider}
                            onChange={(e) => updatePayment(p.key, { provider: e.target.value })}
                            className="h-9 text-xs"
                            aria-label="QR / wallet provider"
                          >
                            <option value="">Provider (optional)</option>
                            {PAYMENT_PROVIDERS.map((pr) => (
                              <option key={pr.code} value={pr.code}>
                                {pr.label}
                              </option>
                            ))}
                          </Select>
                          <Input
                            value={p.providerTxnId}
                            onChange={(e) => updatePayment(p.key, { providerTxnId: e.target.value })}
                            maxLength={60}
                            placeholder="Txn / ref id"
                            className="h-9 text-xs"
                            aria-label="Provider transaction id"
                          />
                          <Input
                            value={p.fee}
                            onChange={(e) => updatePayment(p.key, { fee: e.target.value })}
                            inputMode="decimal"
                            placeholder="Fee Rs."
                            className="h-9 text-right text-xs"
                            aria-label="Provider fee in rupees"
                          />
                        </div>
                        {p.feePaisa > 0 && (
                          <p className="text-[11px] text-muted-foreground">
                            Provider fee {formatNPR(p.feePaisa)} (expense). Net to bank:{" "}
                            {formatNPR(Math.max(0, p.amountPaisa - p.feePaisa))}.
                          </p>
                        )}
                      </div>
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
                {hasCredit && selectedCustomer && (
                  <p className="text-xs text-muted-foreground">
                    Credit due date:{" "}
                    {selectedCustomer.creditDays > 0
                      ? `${selectedCustomer.creditDays} day${selectedCustomer.creditDays === 1 ? "" : "s"} after the bill date`
                      : "on the bill date"}
                    . The due date is saved on the bill and shown on the receipt.
                  </p>
                )}
                {walletError && <p className="text-xs font-medium text-destructive">{walletError}</p>}
              </div>

              {needsApproval && (
                <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
                  <p className="text-xs font-medium text-amber-900">
                    This discount needs approval. Choose an approver and enter their PIN.
                  </p>
                  {approvers.length > 0 ? (
                    <div className="grid grid-cols-2 gap-2">
                      <SearchableSelect
                        value={managerUsername}
                        onChange={setManagerUsername}
                        options={approvers.map((a) => ({
                          value: a.username,
                          label: `${a.name} · ${roleLabel(a.role)}`,
                          keywords: `${a.name} ${a.username} ${roleLabel(a.role)}`,
                        }))}
                        placeholder="Choose approver"
                        searchPlaceholder="Search approver name..."
                        aria-label="Approver"
                        size="sm"
                      />
                      <Input
                        value={managerPin}
                        onChange={(e) => setManagerPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
                        placeholder="Approver PIN"
                        type="password"
                        inputMode="numeric"
                        autoComplete="off"
                        className="h-8 text-xs"
                        aria-label="Approver PIN"
                      />
                    </div>
                  ) : (
                    <p className="text-xs text-amber-900">
                      No active user can approve discounts. Ask an Admin to give a role or user the
                      Discount Approval permission.
                    </p>
                  )}
                </div>
              )}

              {batchError && (
                <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-red-50 p-2.5 text-xs font-medium text-destructive">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{batchError} Sale is blocked until the expired batch is handled.</span>
                </div>
              )}
              {cartError && <p className="text-xs font-medium text-destructive">{cartError}</p>}
              {paymentError && cart.length > 0 && (
                <p className="text-xs text-destructive">{paymentError}</p>
              )}
              <FormError error={state.error} />

              {hasConsumableReminders && (
                <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
                  <p className="text-xs font-semibold">Consumables check</p>
                  {usualReminders.map((reminder) => (
                    <div key={reminder.serviceItemId} className="space-y-1">
                      <p className="text-[11px]">
                        {reminder.serviceName} has usual consumables, but none are added. Add the
                        ones used:
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {reminder.consumables.map(({ consumable, defaultText }) => (
                          <Button
                            key={consumable.id}
                            type="button"
                            variant="outline"
                            size="sm"
                            className={softCheckButtonClass}
                            aria-label={`Add usual ${consumable.name} to ${reminder.serviceName}`}
                            onClick={() =>
                              addConsumable(reminder.serviceItemId, consumable.id, defaultText)
                            }
                          >
                            <Plus className="h-3 w-3" />
                            {consumable.name}
                            {defaultText ? ` · ${defaultText} ${consumable.unit}` : ""}
                          </Button>
                        ))}
                      </div>
                    </div>
                  ))}
                  {blankQuantityReminders.map((reminder) => {
                    const fillQty = reminder.fillQty;
                    return (
                      <div
                        key={`${reminder.serviceItemId}-${reminder.consumable.id}`}
                        className="flex flex-wrap items-center justify-between gap-2"
                      >
                        <p className="text-[11px]">
                          {reminder.consumable.name} for {reminder.serviceName} has a blank
                          amount. Enter the amount used or remove it. A blank amount is not
                          recorded.
                        </p>
                        {fillQty && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className={softCheckButtonClass}
                            aria-label={`Use ${fillQty} ${reminder.consumable.unit} for ${reminder.consumable.name} on ${reminder.serviceName}`}
                            onClick={() =>
                              updateConsumableQty(
                                reminder.serviceItemId,
                                reminder.consumable.id,
                                fillQty,
                              )
                            }
                          >
                            Use {fillQty} {reminder.consumable.unit}
                          </Button>
                        )}
                      </div>
                    );
                  })}
                  <p className="text-[11px] text-amber-800">
                    Optional. You can still complete the bill.
                  </p>
                </div>
              )}

              <SubmitButton
                className="h-11 w-full text-base"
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
