// Stock ledger foundation.
// Every stock change goes through applyStockMovement(): it updates Item stock quantity,
// book value (stockValuePaisa) and weighted average cost, then writes a StockMovement row.
// Opening cutover entries record stock already on hand without changing item quantities.

import { averageCostFromValue, qtyValuePaisa } from "@/lib/accounting/inventory";
import { audit, type Tx } from "@/lib/accounting/post";
import { dualDate, formatBsReadable, nepalToday } from "@/lib/dates";
import { formatNPR, MAX_PAISA } from "@/lib/money";
import { formatQtyFromMilli } from "@/lib/quantity";

export const STOCK_MOVEMENT_TYPES = [
  "OPENING",
  "PURCHASE",
  "SALE",
  "SALES_RETURN",
  "PURCHASE_RETURN",
  "STOCK_ADJUSTMENT",
  "STOCKTAKE",
  "REVERSAL",
] as const;
export type StockMovementType = (typeof STOCK_MOVEMENT_TYPES)[number];

export const STOCK_MOVEMENT_CATEGORIES = ["RECEIVED", "DELIVERED", "DAMAGED"] as const;
export type StockMovementCategory = (typeof STOCK_MOVEMENT_CATEGORIES)[number];

export const STOCK_KINDS = ["RETAIL_PRODUCT", "SALON_CONSUMABLE"] as const;

export type StockState = {
  stockQtyMilli: number;
  stockValuePaisa: number;
  avgCostPaisa: number;
};

const INT32_MAX = 2_147_483_647;

function stockKindError(name: string): Error {
  return new Error(`${name} is a service. Services do not keep stock or stock ledger entries.`);
}

/** Normalise an item's stock state. Old rows without a book value fall back to qty x WAC. */
export function stockStateOf(item: {
  stockQtyMilli: number;
  stockValuePaisa?: number | null;
  avgCostPaisa: number;
}): StockState {
  const stored = item.stockValuePaisa ?? 0;
  const value =
    item.stockQtyMilli > 0 && stored === 0 && item.avgCostPaisa > 0
      ? qtyValuePaisa(item.stockQtyMilli, item.avgCostPaisa)
      : stored;
  return { stockQtyMilli: item.stockQtyMilli, stockValuePaisa: value, avgCostPaisa: item.avgCostPaisa };
}

/**
 * Value in paisa removed from stock for an outgoing quantity at weighted average cost.
 * When the whole remaining quantity leaves, the exact book value leaves so no rounding
 * paisa stays behind with zero stock.
 */
export function stockOutValuePaisa(state: StockState, qtyMilli: number): number {
  if (!Number.isInteger(qtyMilli) || qtyMilli <= 0) {
    throw new Error("Quantity must be greater than zero.");
  }
  if (qtyMilli > state.stockQtyMilli) {
    throw new Error("Quantity is more than the stock on hand.");
  }
  if (qtyMilli === state.stockQtyMilli) {
    return Math.max(0, state.stockValuePaisa);
  }
  const value = qtyValuePaisa(qtyMilli, state.avgCostPaisa);
  if (state.stockValuePaisa > 0 && value > state.stockValuePaisa) return state.stockValuePaisa;
  return value;
}

/** Apply a signed quantity (milli) and an absolute value (paisa) to a stock state. */
export function nextStockState(
  state: StockState,
  qtyMilli: number,
  valuePaisa: number,
): StockState {
  if (!Number.isInteger(qtyMilli) || qtyMilli === 0) {
    throw new Error("Stock movement quantity must be a non-zero integer.");
  }
  if (!Number.isInteger(valuePaisa) || valuePaisa < 0 || valuePaisa > MAX_PAISA) {
    throw new Error("Stock movement value must be a valid paisa amount.");
  }
  const newQty = state.stockQtyMilli + qtyMilli;
  if (newQty < 0) throw new Error("Not enough stock on hand for this movement.");
  if (newQty > INT32_MAX) throw new Error("Stock quantity is too large for one item.");
  const newValue = state.stockValuePaisa + (qtyMilli > 0 ? valuePaisa : -valuePaisa);
  if (newValue < 0) throw new Error("Stock value would become negative.");
  if (newValue > MAX_PAISA) throw new Error("Stock value is too large.");
  const avgCostPaisa = newQty > 0 ? averageCostFromValue(newValue, newQty) : 0;
  return { stockQtyMilli: newQty, stockValuePaisa: newValue, avgCostPaisa };
}

export type ApplyStockMovementInput = {
  itemId: string;
  type: StockMovementType;
  category: StockMovementCategory;
  /** Signed quantity: positive increases stock, negative decreases it. */
  qtyMilli: number;
  /** Absolute book value of the movement. If omitted, it is computed from WAC or unitCostPaisa. */
  valuePaisa?: number;
  /** Cost per whole unit. Required for an inbound movement when valuePaisa is omitted. */
  unitCostPaisa?: number;
  voucherId?: string | null;
  adDate: Date;
  note?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  userId: string;
};

export async function applyStockMovement(tx: Tx, input: ApplyStockMovementInput) {
  if (!(STOCK_MOVEMENT_TYPES as readonly string[]).includes(input.type)) {
    throw new Error("Unknown stock movement type.");
  }
  if (!(STOCK_MOVEMENT_CATEGORIES as readonly string[]).includes(input.category)) {
    throw new Error("Unknown stock movement category.");
  }
  if (!Number.isInteger(input.qtyMilli) || input.qtyMilli === 0) {
    throw new Error("Stock movement quantity must be a non-zero integer.");
  }
  if (input.unitCostPaisa !== undefined) {
    if (!Number.isInteger(input.unitCostPaisa) || input.unitCostPaisa < 0 || input.unitCostPaisa > MAX_PAISA) {
      throw new Error("Unit cost must be a valid paisa amount.");
    }
  }

  const item = await tx.item.findUnique({ where: { id: input.itemId } });
  if (!item) throw new Error("Item not found.");
  if (!(STOCK_KINDS as readonly string[]).includes(item.kind)) {
    throw stockKindError(item.name);
  }

  const state = stockStateOf(item);
  const absQty = Math.abs(input.qtyMilli);
  let valuePaisa: number;

  if (input.valuePaisa !== undefined) {
    if (!Number.isInteger(input.valuePaisa) || input.valuePaisa < 0 || input.valuePaisa > MAX_PAISA) {
      throw new Error("Stock movement value must be a valid paisa amount.");
    }
    valuePaisa = input.valuePaisa;
  } else if (input.qtyMilli > 0) {
    if (input.unitCostPaisa === undefined) {
      throw new Error("Enter a unit cost for stock received.");
    }
    valuePaisa = qtyValuePaisa(absQty, input.unitCostPaisa);
  } else {
    if (absQty > state.stockQtyMilli) {
      throw new Error(
        `Not enough stock for ${item.name}. In stock: ${formatQtyFromMilli(state.stockQtyMilli)} ${item.unit}.`,
      );
    }
    valuePaisa = stockOutValuePaisa(state, absQty);
  }

  if (input.qtyMilli < 0 && absQty > state.stockQtyMilli) {
    throw new Error(
      `Not enough stock for ${item.name}. In stock: ${formatQtyFromMilli(state.stockQtyMilli)} ${item.unit}.`,
    );
  }

  const next = nextStockState(state, input.qtyMilli, valuePaisa);
  const appliedUnitCost =
    input.unitCostPaisa ??
    (valuePaisa === 0 ? 0 : averageCostFromValue(valuePaisa, absQty));
  const signedValue = input.qtyMilli > 0 ? valuePaisa : -valuePaisa;
  const dual = dualDate(input.adDate ?? nepalToday());

  const updated = await tx.item.update({
    where: { id: item.id },
    data: {
      stockQtyMilli: next.stockQtyMilli,
      stockValuePaisa: next.stockValuePaisa,
      avgCostPaisa: next.avgCostPaisa,
    },
  });

  const movement = await tx.stockMovement.create({
    data: {
      itemId: item.id,
      type: input.type,
      category: input.category,
      qtyMilli: input.qtyMilli,
      unitCostPaisa: appliedUnitCost,
      valuePaisa: signedValue,
      wacAfterPaisa: next.avgCostPaisa,
      adDate: dual.adDate,
      bsDate: dual.bsDate,
      bsFiscalYear: dual.bsFiscalYear,
      voucherId: input.voucherId ?? null,
      sourceType: input.sourceType ?? null,
      sourceId: input.sourceId ?? null,
      note: input.note?.trim() || null,
      createdById: input.userId,
    },
  });

  return { item: updated, movement };
}

/**
 * Post the cutover opening entry for stock already on hand. Items that already have
 * ledger movements are skipped, so the helper is safe to run again.
 */
export async function postStockLedgerOpeningEntries(
  tx: Tx,
  input: { userId: string; adDate?: Date; note?: string | null },
) {
  const items = await tx.item.findMany({
    where: {
      kind: { in: [...STOCK_KINDS] },
      stockQtyMilli: { gt: 0 },
    },
    orderBy: [{ sku: "asc" }, { name: "asc" }],
  });
  if (items.length === 0) {
    return { items: 0, skipped: 0, totalValuePaisa: 0 };
  }
  const existing = await tx.stockMovement.findMany({
    where: { itemId: { in: items.map((i) => i.id) } },
    select: { itemId: true },
    distinct: ["itemId"],
  });
  const existingIds = new Set(existing.map((m) => m.itemId));
  const pending = items.filter((i) => !existingIds.has(i.id));
  const skipped = items.length - pending.length;

  const dual = dualDate(input.adDate ?? nepalToday());
  let count = 0;
  let totalValuePaisa = 0;
  for (const item of pending) {
    const state = stockStateOf(item);
    const valuePaisa = state.stockValuePaisa;
    const wac = valuePaisa > 0 ? averageCostFromValue(valuePaisa, state.stockQtyMilli) : 0;
    if (item.stockValuePaisa !== valuePaisa || item.avgCostPaisa !== wac) {
      await tx.item.update({
        where: { id: item.id },
        data: { stockValuePaisa: valuePaisa, avgCostPaisa: wac },
      });
    }
    await tx.stockMovement.create({
      data: {
        itemId: item.id,
        type: "OPENING",
        category: "RECEIVED",
        qtyMilli: state.stockQtyMilli,
        unitCostPaisa: wac,
        valuePaisa,
        wacAfterPaisa: wac,
        adDate: dual.adDate,
        bsDate: dual.bsDate,
        bsFiscalYear: dual.bsFiscalYear,
        voucherId: null,
        sourceType: "OPENING_CUTOVER",
        sourceId: null,
        note: input.note?.trim() || "Opening entry at stock ledger start",
        createdById: input.userId,
      },
    });
    count++;
    totalValuePaisa += valuePaisa;
  }

  if (count > 0) {
    await audit(tx, {
      userId: input.userId,
      action: "STOCK_LEDGER_OPEN",
      entity: "StockMovement",
      details: `Stock ledger opening entry: ${count} item(s), value ${formatNPR(totalValuePaisa)}, dated ${formatBsReadable(dual.bsDate)} BS`,
    });
  }
  return { items: count, skipped, totalValuePaisa };
}
