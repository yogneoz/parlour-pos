// Physical stocktake. Counted quantities set stock on hand; the net value difference is
// posted as a STOCK_ADJUSTMENT voucher against COGS (5000 retail / 5100 consumables).
// Lines can count one item as a whole, one exact batch, or the unbatched part of an item.

import { CODES } from "@/lib/coa";
import { dualDate, nepalToday } from "@/lib/dates";
import { audit, postVoucher, type Tx } from "@/lib/accounting/post";
import { qtyValuePaisa } from "@/lib/accounting/inventory";
import type { VoucherLineInput } from "@/lib/accounting/voucher";
import { formatQtyFromMilli } from "@/lib/quantity";
import { consumeBatchesFifo, setBatchCountExact } from "@/lib/batches";
import {
  applyStockMovement,
  nextStockState,
  stockOutValuePaisa,
  stockStateOf,
  type StockState,
} from "@/lib/stock-ledger";

export type StocktakeInput = {
  lines: Array<{
    itemId: string;
    countedQtyMilli: number;
    /** Count one exact batch. */
    batchId?: string | null;
    /** Count only the stock of this item that has no batch. */
    unbatchedOnly?: boolean;
  }>;
  note?: string | null;
  adDate?: Date;
  userId: string;
};

export async function createStocktake(tx: Tx, input: StocktakeInput) {
  const { userId } = input;
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new Error("Add at least one counted item.");
  }
  const dual = dualDate(input.adDate ?? nepalToday());

  const itemIds = new Set<string>();
  const batchIds = new Set<string>();
  const modesByItem = new Map<string, Set<"ITEM" | "BATCH" | "UNBATCHED">>();
  const seenItemLines = new Set<string>();
  const seenBatchLines = new Set<string>();
  for (const line of input.lines) {
    if (!line.itemId) throw new Error("A stocktake line is missing its item.");
    if (!Number.isInteger(line.countedQtyMilli) || line.countedQtyMilli < 0) {
      throw new Error("Counted quantity must be zero or more.");
    }
    itemIds.add(line.itemId);
    const mode = line.batchId ? "BATCH" : line.unbatchedOnly ? "UNBATCHED" : "ITEM";
    const set = modesByItem.get(line.itemId) ?? new Set();
    set.add(mode);
    modesByItem.set(line.itemId, set);
    if (line.batchId) {
      if (seenBatchLines.has(line.batchId)) throw new Error("A batch appears twice in the stocktake.");
      seenBatchLines.add(line.batchId);
      batchIds.add(line.batchId);
    } else {
      if (seenItemLines.has(`${line.itemId}:${mode}`)) {
        throw new Error("An item appears twice in the stocktake.");
      }
      seenItemLines.add(`${line.itemId}:${mode}`);
    }
  }
  for (const modes of modesByItem.values()) {
    if (modes.has("ITEM") && modes.size > 1) {
      throw new Error("Count either the whole item or its batches, not both in one stocktake.");
    }
  }

  const items = await tx.item.findMany({ where: { id: { in: [...itemIds] } } });
  if (items.length !== itemIds.size) throw new Error("An item in the stocktake no longer exists.");
  const itemById = new Map(items.map((i) => [i.id, i]));
  for (const item of items) {
    if (item.kind !== "RETAIL_PRODUCT" && item.kind !== "SALON_CONSUMABLE") {
      throw new Error(`${item.name} is a service. Services do not keep stock.`);
    }
  }
  const batches = batchIds.size
    ? await tx.itemBatch.findMany({ where: { id: { in: [...batchIds] } } })
    : [];
  const batchById = new Map(batches.map((b) => [b.id, b]));
  if (batches.length !== batchIds.size) throw new Error("A batch in the stocktake no longer exists.");
  for (const batch of batches) {
    const item = itemById.get(batch.itemId);
    if (!item) throw new Error("A stocktake batch does not belong to its item.");
  }
  const batchedSums = await tx.itemBatch.groupBy({
    by: ["itemId"],
    where: { itemId: { in: [...itemIds] } },
    _sum: { remainingQtyMilli: true },
  });
  const batchedByItem = new Map(batchedSums.map((s) => [s.itemId, s._sum.remainingQtyMilli ?? 0]));

  const head = `STC-${dual.bsFiscalYear.slice(0, 4)}-`;
  const existing = await tx.stocktake.findMany({
    where: { bsFiscalYear: dual.bsFiscalYear },
    select: { stocktakeNo: true },
  });
  let max = 0;
  for (const s of existing) {
    if (!s.stocktakeNo.startsWith(head)) continue;
    const n = Number(s.stocktakeNo.slice(head.length));
    if (Number.isInteger(n) && n > max) max = n;
  }
  const stocktakeNo = `${head}${String(max + 1).padStart(4, "0")}`;

  type Draft = {
    item: (typeof items)[number];
    batchId: string | null;
    batchNo: string | null;
    unbatchedOnly: boolean;
    systemQtyMilli: number;
    countedQtyMilli: number;
    diffQtyMilli: number;
    unitCostPaisa: number;
    valuePaisa: number;
  };
  const drafts: Draft[] = [];
  const running = new Map<string, StockState>();
  for (const item of items) running.set(item.id, stockStateOf(item));
  let retailValue = 0;
  let consumablesValue = 0;
  for (const line of input.lines) {
    const item = itemById.get(line.itemId)!;
    const batch = line.batchId ? batchById.get(line.batchId)! : null;
    if (batch && batch.itemId !== item.id) {
      throw new Error(`Batch ${batch.batchNo || batch.id} does not belong to ${item.name}.`);
    }
    if (line.unbatchedOnly && item.kind !== "RETAIL_PRODUCT" && item.kind !== "SALON_CONSUMABLE") {
      throw new Error(`${item.name} does not keep stock.`);
    }
    const systemQtyMilli = batch
      ? batch.remainingQtyMilli
      : line.unbatchedOnly
        ? Math.max(0, item.stockQtyMilli - (batchedByItem.get(item.id) ?? 0))
        : item.stockQtyMilli;
    const countedQtyMilli = line.countedQtyMilli;
    const diffQtyMilli = countedQtyMilli - systemQtyMilli;
    let valuePaisa = 0;
    const state = running.get(item.id)!;
    if (diffQtyMilli > 0) {
      valuePaisa = qtyValuePaisa(diffQtyMilli, state.avgCostPaisa);
      running.set(item.id, nextStockState(state, diffQtyMilli, valuePaisa));
    } else if (diffQtyMilli < 0) {
      if (state.stockQtyMilli + diffQtyMilli < 0) {
        throw new Error(`Stocktake would make ${item.name} stock negative.`);
      }
      const outValue = stockOutValuePaisa(state, -diffQtyMilli);
      valuePaisa = -outValue;
      running.set(item.id, nextStockState(state, diffQtyMilli, outValue));
    }
    drafts.push({
      item,
      batchId: batch?.id ?? null,
      batchNo: batch?.batchNo ?? null,
      unbatchedOnly: Boolean(line.unbatchedOnly),
      systemQtyMilli,
      countedQtyMilli,
      diffQtyMilli,
      unitCostPaisa: state.avgCostPaisa,
      valuePaisa,
    });
    if (item.kind === "RETAIL_PRODUCT") retailValue += valuePaisa;
    else consumablesValue += valuePaisa;
  }
  drafts.sort(
    (a, b) =>
      a.item.name.localeCompare(b.item.name) ||
      (a.batchNo ?? "").localeCompare(b.batchNo ?? "") ||
      Number(a.unbatchedOnly) - Number(b.unbatchedOnly),
  );

  let voucher: Awaited<ReturnType<typeof postVoucher>> | null = null;
  if (retailValue !== 0 || consumablesValue !== 0) {
    const invRetailId = await accountIdOrThrow(tx, CODES.INVENTORY_RETAIL);
    const invConsumablesId = await accountIdOrThrow(tx, CODES.INVENTORY_CONSUMABLES);
    const cogsRetailId = await accountIdOrThrow(tx, CODES.COGS_RETAIL);
    const cogsConsumablesId = await accountIdOrThrow(tx, CODES.COGS_CONSUMABLES);
    const lines: VoucherLineInput[] = [];
    if (retailValue > 0) {
      lines.push({ accountId: invRetailId, debitPaisa: retailValue, creditPaisa: 0 });
      lines.push({ accountId: cogsRetailId, debitPaisa: 0, creditPaisa: retailValue });
    } else if (retailValue < 0) {
      lines.push({ accountId: cogsRetailId, debitPaisa: -retailValue, creditPaisa: 0 });
      lines.push({ accountId: invRetailId, debitPaisa: 0, creditPaisa: -retailValue });
    }
    if (consumablesValue > 0) {
      lines.push({ accountId: invConsumablesId, debitPaisa: consumablesValue, creditPaisa: 0 });
      lines.push({ accountId: cogsConsumablesId, debitPaisa: 0, creditPaisa: consumablesValue });
    } else if (consumablesValue < 0) {
      lines.push({ accountId: cogsConsumablesId, debitPaisa: -consumablesValue, creditPaisa: 0 });
      lines.push({ accountId: invConsumablesId, debitPaisa: 0, creditPaisa: -consumablesValue });
    }
    voucher = await postVoucher(tx, {
      type: "STOCK_ADJUSTMENT",
      adDate: dual.adDate,
      narration: `Stocktake ${stocktakeNo}`,
      createdById: userId,
      lines,
    });
  }

  const stocktake = await tx.stocktake.create({
    data: {
      stocktakeNo,
      adDate: dual.adDate,
      bsDate: dual.bsDate,
      bsFiscalYear: dual.bsFiscalYear,
      note: input.note?.trim() || null,
      voucherId: voucher?.id ?? null,
      createdById: userId,
      lines: {
        create: drafts.map((d) => ({
          itemId: d.item.id,
          itemName: d.item.name,
          kind: d.item.kind,
          unit: d.item.unit,
          systemQtyMilli: d.systemQtyMilli,
          countedQtyMilli: d.countedQtyMilli,
          diffQtyMilli: d.diffQtyMilli,
          unitCostPaisa: d.unitCostPaisa,
          valuePaisa: d.valuePaisa,
          batchId: d.batchId,
          batchNo: d.batchNo,
        })),
      },
    },
    include: { lines: true, voucher: true },
  });

  for (const d of drafts) {
    if (d.diffQtyMilli === 0) continue;
    const applied = await applyStockMovement(tx, {
      itemId: d.item.id,
      type: "STOCKTAKE",
      category: d.diffQtyMilli > 0 ? "RECEIVED" : "DAMAGED",
      qtyMilli: d.diffQtyMilli,
      valuePaisa: Math.abs(d.valuePaisa),
      unitCostPaisa: d.unitCostPaisa,
      voucherId: voucher?.id ?? null,
      adDate: voucher?.adDate ?? dual.adDate,
      note: `Stocktake ${stocktakeNo} - ${d.item.name}${d.batchNo ? ` batch ${d.batchNo}` : d.unbatchedOnly ? " unbatched" : ""}${input.note?.trim() ? ` - ${input.note.trim()}` : ""}`,
      sourceType: "STOCKTAKE",
      sourceId: stocktake.id,
      userId,
    });
    if (d.batchId) {
      await setBatchCountExact(tx, {
        batchId: d.batchId,
        countedQtyMilli: d.countedQtyMilli,
        stockMovementId: applied.movement.id,
      });
    } else if (d.diffQtyMilli < 0 && !d.unbatchedOnly) {
      await consumeBatchesFifo(tx, {
        itemId: d.item.id,
        qtyMilli: -d.diffQtyMilli,
        stockMovementId: applied.movement.id,
      });
    }
  }

  const adjustedCount = drafts.filter((d) => d.diffQtyMilli !== 0).length;
  await audit(tx, {
    userId,
    action: "STOCKTAKE_POST",
    entity: "Stocktake",
    entityId: stocktake.id,
    details: `${stocktakeNo}: ${drafts.length} lines counted, ${adjustedCount} adjusted${voucher ? `, voucher ${voucher.voucherNo}` : ", no value difference"}`,
  });

  return { stocktake, voucher };
}

async function accountIdOrThrow(tx: Tx, code: string): Promise<string> {
  const acc = await tx.account.findUnique({ where: { code }, select: { id: true } });
  if (!acc) throw new Error(`System account ${code} is missing. Run the seed.`);
  return acc.id;
}

/** Text summary of a stocktake line difference for UI lists. */
export function stocktakeDiffText(diffQtyMilli: number, unit: string): string {
  if (diffQtyMilli === 0) return "No difference";
  return `${diffQtyMilli > 0 ? "+" : ""}${formatQtyFromMilli(diffQtyMilli)} ${unit}`;
}
