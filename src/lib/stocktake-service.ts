// Physical stocktake. Counted quantities set stock on hand; the net value difference is
// posted as a STOCK_ADJUSTMENT voucher against COGS (5000 retail / 5100 consumables).

import { CODES } from "@/lib/coa";
import { dualDate, nepalToday } from "@/lib/dates";
import { audit, postVoucher, type Tx } from "@/lib/accounting/post";
import { qtyValuePaisa } from "@/lib/accounting/inventory";
import type { VoucherLineInput } from "@/lib/accounting/voucher";
import { formatQtyFromMilli } from "@/lib/quantity";
import { consumeBatchesFifo } from "@/lib/batches";
import { applyStockMovement, stockOutValuePaisa, stockStateOf } from "@/lib/stock-ledger";

export type StocktakeInput = {
  lines: Array<{ itemId: string; countedQtyMilli: number }>;
  note?: string | null;
  adDate?: Date;
  userId: string;
};

function signedStocktakeValue(
  item: { stockQtyMilli: number; stockValuePaisa: number; avgCostPaisa: number },
  diffQtyMilli: number,
): number {
  if (diffQtyMilli === 0) return 0;
  if (diffQtyMilli > 0) return qtyValuePaisa(diffQtyMilli, item.avgCostPaisa);
  return -stockOutValuePaisa(stockStateOf(item), -diffQtyMilli);
}

export async function createStocktake(tx: Tx, input: StocktakeInput) {
  const { userId } = input;
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new Error("Add at least one counted item.");
  }
  const dual = dualDate(input.adDate ?? nepalToday());

  const counted = new Map<string, number>();
  for (const line of input.lines) {
    if (!line.itemId) throw new Error("A stocktake line is missing its item.");
    if (!Number.isInteger(line.countedQtyMilli) || line.countedQtyMilli < 0) {
      throw new Error("Counted quantity must be zero or more.");
    }
    if (counted.has(line.itemId)) throw new Error("An item appears twice in the stocktake.");
    counted.set(line.itemId, line.countedQtyMilli);
  }

  const items = await tx.item.findMany({ where: { id: { in: [...counted.keys()] } } });
  if (items.length !== counted.size) throw new Error("An item in the stocktake no longer exists.");
  for (const item of items) {
    if (item.kind !== "RETAIL_PRODUCT" && item.kind !== "SALON_CONSUMABLE") {
      throw new Error(`${item.name} is a service. Services do not keep stock.`);
    }
  }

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
    systemQtyMilli: number;
    countedQtyMilli: number;
    diffQtyMilli: number;
    unitCostPaisa: number;
    valuePaisa: number;
  };
  const drafts: Draft[] = [];
  let retailValue = 0;
  let consumablesValue = 0;
  for (const item of items) {
    const countedQtyMilli = counted.get(item.id)!;
    const diffQtyMilli = countedQtyMilli - item.stockQtyMilli;
    const valuePaisa = signedStocktakeValue(item, diffQtyMilli);
    drafts.push({
      item,
      systemQtyMilli: item.stockQtyMilli,
      countedQtyMilli,
      diffQtyMilli,
      unitCostPaisa: item.avgCostPaisa,
      valuePaisa,
    });
    if (item.kind === "RETAIL_PRODUCT") retailValue += valuePaisa;
    else consumablesValue += valuePaisa;
  }
  drafts.sort((a, b) => a.item.name.localeCompare(b.item.name));

  let voucher: Awaited<ReturnType<typeof postVoucher>> | null = null;
  if (retailValue !== 0 || consumablesValue !== 0) {
    const invRetailId = await accountIdOrThrow(tx, CODES.INVENTORY_RETAIL);
    const invConsumablesId = await accountIdOrThrow(tx, CODES.INVENTORY_CONSUMABLES);
    const cogsRetailId = await accountIdOrThrow(tx, CODES.COGS_RETAIL);
    const cogsConsumablesId = await accountIdOrThrow(tx, CODES.COGS_CONSUMABLES);
    const lines: VoucherLineInput[] = [];
    // Shortage: Dr COGS / Cr Inventory. Gain: Dr Inventory / Cr COGS.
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
      note: `Stocktake ${stocktakeNo} - ${d.item.name}${input.note?.trim() ? ` - ${input.note.trim()}` : ""}`,
      sourceType: "STOCKTAKE",
      sourceId: stocktake.id,
      userId,
    });
    if (d.diffQtyMilli < 0) {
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
    details: `${stocktakeNo}: ${drafts.length} items counted, ${adjustedCount} adjusted${voucher ? `, voucher ${voucher.voucherNo}` : ", no value difference"}`,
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
