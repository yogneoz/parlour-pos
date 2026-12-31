// Posted voucher reversal with domain side effects.
// The ledger work (swapped REVERSAL voucher, original status, audit) lives in post.ts.
// This service also keeps stock, weighted average cost, wallet and the till in step.
// Every stock side effect goes through the shared applyStockMovement() function.

import { reverseVoucher, type Tx } from "@/lib/accounting/post";
import { consumeMirroredBatches, restoreBatchAllocations } from "@/lib/batches";
import {
  applyStockMovement,
  stockStateOf,
  type StockMovementCategory,
} from "@/lib/stock-ledger";

export type ReversePostedVoucherInput = {
  voucherId: string;
  userId: string;
  adDate?: Date;
  reason?: string | null;
};

/**
 * A posted voucher can be reversed unless it is a reversal itself, a year-end closing entry
 * or belongs to a locked till session (opening float, cash handover, over/short close voucher).
 * Closed fiscal years are also checked inside reversePostedVoucher().
 */
export function isReversibleVoucher(voucher: {
  type: string;
  status: string;
  tillSession?: unknown;
  openingTillSession?: unknown;
  handoverTillSession?: unknown;
  paymentSettlement?: unknown;
}): boolean {
  return (
    voucher.status === "POSTED" &&
    voucher.type !== "REVERSAL" &&
    voucher.type !== "TILL_CLOSE" &&
    voucher.type !== "CLOSING" &&
    !voucher.tillSession &&
    !voucher.openingTillSession &&
    !voucher.handoverTillSession &&
    !voucher.paymentSettlement
  );
}

type PlannedMovement = {
  itemId: string;
  /** Signed quantity: positive restores stock, negative removes it. */
  qtyMilli: number;
  /** Absolute value in paisa. */
  valuePaisa: number;
  category: StockMovementCategory;
  note: string;
};

export async function reversePostedVoucher(tx: Tx, input: ReversePostedVoucherInput) {
  const original = await tx.voucher.findUnique({
    where: { id: input.voucherId },
    include: {
      tillMovement: true,
      tillSession: true,
      openingTillSession: true,
      handoverTillSession: true,
      fiscalYearClose: { select: { fiscalYear: true } },
      sale: { include: { items: true, payments: true, consumables: true } },
      purchase: { include: { lines: true } },
      stockAdjustment: true,
      salesReturn: { include: { lines: true, restoredConsumables: true } },
      purchaseReturn: { include: { lines: true } },
      stocktake: { include: { lines: true } },
      walletTransaction: true,
      enrollment: { select: { invoiceNo: true } },
      paymentSettlement: { select: { settlementNo: true } },
    },
  });
  if (!original) throw new Error("Voucher not found.");
  if (original.type === "REVERSAL") throw new Error("A reversal voucher cannot be reversed.");
  if (original.status === "REVERSED") throw new Error("This voucher is already reversed.");
  if (original.type === "CLOSING" || original.fiscalYearClose) {
    throw new Error("A year-end closing voucher cannot be reversed.");
  }
  if (original.type === "TILL_CLOSE" || original.tillSession || original.openingTillSession || original.handoverTillSession) {
    throw new Error(
      "Till close vouchers and till float/handover vouchers cannot be reversed. The till session is locked.",
    );
  }
  if (original.enrollment) {
    throw new Error(
      "Academy admission invoices cannot be reversed directly. Use a fee waiver, refund or advance adjustment instead.",
    );
  }
  if (original.paymentSettlement) {
    throw new Error(
      "QR settlement vouchers cannot be reversed directly. Post a journal correction instead.",
    );
  }
  // Fail before any stock or wallet side effects when the year is locked.
  const locked = await tx.fiscalYearClose.findUnique({
    where: { fiscalYear: original.bsFiscalYear },
    select: { fiscalYear: true },
  });
  if (locked) {
    throw new Error(`This voucher belongs to closed fiscal year ${locked.fiscalYear} and cannot be reversed.`);
  }

  // A voucher that moved cash is reversed through the till that is open now.
  const openTill = original.tillMovement
    ? await tx.tillSession.findFirst({ where: { status: "OPEN" } })
    : null;
  if (original.tillMovement && !openTill) {
    throw new Error("Open the till before reversing a voucher that moved cash.");
  }

  // ---- Plan stock side effects (validated before anything is written) ----
  // Signed movements: positive restores stock, negative removes stock. Categories mirror
  // the original movement so the Stock Ledger nets to zero for a reversed document.
  const planned: PlannedMovement[] = [];
  const planIn = (
    itemId: string,
    qtyMilli: number,
    valuePaisa: number,
    category: StockMovementCategory,
    note: string,
  ) => {
    if (qtyMilli <= 0) return;
    planned.push({ itemId, qtyMilli, valuePaisa, category, note });
  };
  const planOut = (
    itemId: string,
    qtyMilli: number,
    valuePaisa: number,
    category: StockMovementCategory,
    note: string,
  ) => {
    if (qtyMilli <= 0) return;
    planned.push({ itemId, qtyMilli: -qtyMilli, valuePaisa, category, note });
  };

  const checkOutbound = async (
    itemId: string,
    qtyMilli: number,
    valuePaisa: number,
    missingMessage: string,
    qtyMessage: (name: string) => string,
    valueMessage: (name: string) => string,
  ) => {
    const item = await tx.item.findUnique({ where: { id: itemId } });
    if (!item) throw new Error(missingMessage);
    const state = stockStateOf(item);
    if (state.stockQtyMilli < qtyMilli) throw new Error(qtyMessage(item.name));
    if (state.stockValuePaisa < valuePaisa) throw new Error(valueMessage(item.name));
    return item;
  };

  // Sale reversal: put retail products and used consumables back at their recorded cost.
  if (original.sale) {
    const effects = new Map<string, { qtyMilli: number; valuePaisa: number }>();
    for (const item of original.sale.items) {
      if (item.kind !== "RETAIL_PRODUCT" || item.qtyMilli <= 0) continue;
      const cur = effects.get(item.itemId) ?? { qtyMilli: 0, valuePaisa: 0 };
      cur.qtyMilli += item.qtyMilli;
      cur.valuePaisa += item.costPaisa;
      effects.set(item.itemId, cur);
    }
    for (const c of original.sale.consumables) {
      if (c.qtyMilli <= 0) continue;
      const cur = effects.get(c.itemId) ?? { qtyMilli: 0, valuePaisa: 0 };
      cur.qtyMilli += c.qtyMilli;
      cur.valuePaisa += c.costPaisa;
      effects.set(c.itemId, cur);
    }
    for (const [itemId, effect] of effects) {
      planIn(itemId, effect.qtyMilli, effect.valuePaisa, "DELIVERED", `Reversal of sale ${original.voucherNo}`);
    }
  }

  // Purchase reversal: take the purchased quantity out of stock at purchase cost.
  if (original.purchase) {
    const effects = new Map<string, { qtyMilli: number; valuePaisa: number }>();
    for (const line of original.purchase.lines) {
      const cur = effects.get(line.itemId) ?? { qtyMilli: 0, valuePaisa: 0 };
      cur.qtyMilli += line.qtyMilli;
      cur.valuePaisa += line.lineTotalPaisa;
      effects.set(line.itemId, cur);
    }
    for (const [itemId, effect] of effects) {
      await checkOutbound(
        itemId,
        effect.qtyMilli,
        effect.valuePaisa,
        "An item in this purchase no longer exists.",
        (name) => `Cannot reverse this purchase: ${name} has less stock on hand than this bill brought in.`,
        (name) => `Cannot reverse this purchase: the stock value of ${name} would become negative.`,
      );
      planOut(itemId, effect.qtyMilli, effect.valuePaisa, "RECEIVED", `Reversal of purchase ${original.voucherNo}`);
    }
  }

  // Stock adjustment reversal: put the adjusted quantity and value back.
  if (original.stockAdjustment) {
    const adjustment = original.stockAdjustment;
    planIn(
      adjustment.itemId,
      adjustment.qtyMilli,
      adjustment.valuePaisa,
      "DAMAGED",
      `Reversal of stock adjustment ${original.voucherNo}`,
    );
  }

  // Stocktake reversal: undo each counted difference.
  if (original.stocktake) {
    for (const line of original.stocktake.lines) {
      if (line.diffQtyMilli === 0) continue;
      if (line.diffQtyMilli > 0) {
        await checkOutbound(
          line.itemId,
          line.diffQtyMilli,
          line.valuePaisa,
          "An item in this stocktake no longer exists.",
          (name) => `Cannot reverse this stocktake: ${name} has less stock on hand than the gain added.`,
          (name) => `Cannot reverse this stocktake: the stock value of ${name} would become negative.`,
        );
        planOut(line.itemId, line.diffQtyMilli, line.valuePaisa, "RECEIVED", `Reversal of stocktake ${original.voucherNo}`);
      } else {
        planIn(
          line.itemId,
          -line.diffQtyMilli,
          Math.abs(line.valuePaisa),
          "DAMAGED",
          `Reversal of stocktake ${original.voucherNo}`,
        );
      }
    }
  }

  // Sales return reversal: remove the restocked products and restored consumables.
  // Held or written-off returns never added stock, so they have no stock lines.
  if (original.salesReturn) {
    const effects = new Map<string, { qtyMilli: number; valuePaisa: number }>();
    for (const line of original.salesReturn.lines) {
      if (line.restockQtyMilli <= 0) continue;
      const cur = effects.get(line.itemId) ?? { qtyMilli: 0, valuePaisa: 0 };
      cur.qtyMilli += line.restockQtyMilli;
      cur.valuePaisa += line.restockCostPaisa;
      effects.set(line.itemId, cur);
    }
    for (const restored of original.salesReturn.restoredConsumables) {
      if (restored.qtyMilli <= 0) continue;
      const cur = effects.get(restored.itemId) ?? { qtyMilli: 0, valuePaisa: 0 };
      cur.qtyMilli += restored.qtyMilli;
      cur.valuePaisa += restored.costPaisa;
      effects.set(restored.itemId, cur);
    }
    for (const [itemId, effect] of effects) {
      await checkOutbound(
        itemId,
        effect.qtyMilli,
        effect.valuePaisa,
        "An item in this sales return no longer exists.",
        (name) => `Cannot reverse this sales return: ${name} has less stock on hand than the return added.`,
        (name) => `Cannot reverse this sales return: the stock value of ${name} would become negative.`,
      );
      planOut(itemId, effect.qtyMilli, effect.valuePaisa, "RECEIVED", `Reversal of sales return ${original.voucherNo}`);
    }
  }

  // Purchase return reversal: put the returned quantity back into stock at purchase cost.
  if (original.purchaseReturn) {
    const effects = new Map<string, { qtyMilli: number; valuePaisa: number }>();
    for (const line of original.purchaseReturn.lines) {
      const cur = effects.get(line.itemId) ?? { qtyMilli: 0, valuePaisa: 0 };
      cur.qtyMilli += line.qtyMilli;
      cur.valuePaisa += line.netPaisa;
      effects.set(line.itemId, cur);
    }
    for (const [itemId, effect] of effects) {
      planIn(itemId, effect.qtyMilli, effect.valuePaisa, "DELIVERED", `Reversal of purchase return ${original.voucherNo}`);
    }
  }

  // Opening voucher reversal: mirror any opening stock ledger rows linked to the voucher.
  if (original.type === "OPENING") {
    const openingRows = await tx.stockMovement.findMany({
      where: { voucherId: original.id, type: "OPENING" },
      select: { itemId: true, qtyMilli: true, valuePaisa: true },
    });
    const effects = new Map<string, { qtyMilli: number; valuePaisa: number }>();
    for (const row of openingRows) {
      if (row.qtyMilli <= 0) continue;
      const cur = effects.get(row.itemId) ?? { qtyMilli: 0, valuePaisa: 0 };
      cur.qtyMilli += row.qtyMilli;
      cur.valuePaisa += Math.max(0, row.valuePaisa);
      effects.set(row.itemId, cur);
    }
    for (const [itemId, effect] of effects) {
      await checkOutbound(
        itemId,
        effect.qtyMilli,
        effect.valuePaisa,
        "An item in this opening entry no longer exists.",
        (name) => `Cannot reverse this opening entry: ${name} has less stock on hand than the opening quantity.`,
        (name) => `Cannot reverse this opening entry: the stock value of ${name} would become negative.`,
      );
      planOut(itemId, effect.qtyMilli, effect.valuePaisa, "RECEIVED", `Reversal of opening entry ${original.voucherNo}`);
    }
  }

  // ---- Wallet side effects (validated before the ledger reversal) ----
  // Wallet top-up: take the balance back only when the customer still has it.
  if (original.walletTransaction && original.walletTransaction.type === "TOPUP") {
    const wallet = await tx.customerWallet.findUnique({
      where: { customerId: original.walletTransaction.customerId },
    });
    const balance = wallet?.balancePaisa ?? 0;
    if (balance < original.walletTransaction.amountPaisa) {
      throw new Error(
        "Cannot reverse this wallet top-up: the customer has already used part of the balance.",
      );
    }
  }

  // ---- Ledger reversal (marks the original REVERSED and writes the audit entry) ----
  const reason = input.reason?.trim();
  const narration = reason
    ? `Reversal of ${original.voucherNo} - ${reason}`
    : `Reversal of ${original.voucherNo}`;
  const reversal = await reverseVoucher(tx, {
    voucherId: original.id,
    userId: input.userId,
    adDate: input.adDate,
    narration,
  });

  // ---- Stock side effects through the shared stock update function ----
  const originalBatchRows = async (itemId: string) => {
    if (original.type === "OPENING") {
      return tx.stockMovement.findMany({
        where: { itemId, type: "OPENING", voucherId: original.id },
        include: { batchMovements: true },
      });
    }
    const source = original.sale
      ? { sourceType: "SALE", sourceId: original.sale.id }
      : original.purchase
        ? { sourceType: "PURCHASE", sourceId: original.purchase.id }
        : original.stockAdjustment
          ? { sourceType: "STOCK_ADJUSTMENT", sourceId: original.stockAdjustment.id }
          : original.salesReturn
            ? { sourceType: "SALES_RETURN", sourceId: original.salesReturn.id }
            : original.purchaseReturn
              ? { sourceType: "PURCHASE_RETURN", sourceId: original.purchaseReturn.id }
              : original.stocktake
                ? { sourceType: "STOCKTAKE", sourceId: original.stocktake.id }
                : null;
    if (!source) return [];
    return tx.stockMovement.findMany({
      where: { itemId, sourceType: source.sourceType, sourceId: source.sourceId },
      include: { batchMovements: true },
    });
  };
  for (const m of planned) {
    const applied = await applyStockMovement(tx, {
      itemId: m.itemId,
      type: "REVERSAL",
      category: m.category,
      qtyMilli: m.qtyMilli,
      valuePaisa: m.valuePaisa,
      voucherId: reversal.id,
      adDate: reversal.adDate,
      note: m.note,
      sourceType: "REVERSAL",
      sourceId: original.id,
      userId: input.userId,
    });
    const batchRows = (await originalBatchRows(m.itemId)).flatMap((row) => row.batchMovements);
    if (m.qtyMilli > 0) {
      const consumed = batchRows
        .filter((bm) => bm.qtyMilli < 0)
        .map((bm) => ({ batchId: bm.batchId, qtyMilli: -bm.qtyMilli }));
      if (consumed.length > 0) {
        await restoreBatchAllocations(tx, {
          allocations: consumed,
          stockMovementId: applied.movement.id,
        });
      }
    } else {
      const added = batchRows
        .filter((bm) => bm.qtyMilli > 0)
        .map((bm) => ({ batchId: bm.batchId, qtyMilli: bm.qtyMilli }));
      if (added.length > 0) {
        await consumeMirroredBatches(tx, {
          itemId: m.itemId,
          preferred: added,
          maxQtyMilli: -m.qtyMilli,
          stockMovementId: applied.movement.id,
        });
      }
    }
  }

  // ---- Wallet: restore on sale reversal, or reverse a top-up ----
  if (original.walletTransaction && original.walletTransaction.type === "TOPUP") {
    const wt = original.walletTransaction;
    const wallet = await tx.customerWallet.update({
      where: { customerId: wt.customerId },
      data: { balancePaisa: { decrement: wt.amountPaisa } },
    });
    await tx.walletTransaction.create({
      data: {
        customerId: wt.customerId,
        type: "TOPUP_REVERSAL",
        amountPaisa: wt.amountPaisa,
        balanceAfterPaisa: wallet.balancePaisa,
        mode: wt.mode,
        bankAccountId: wt.bankAccountId,
        note: `Reversal of top-up ${original.voucherNo}`,
        voucherId: reversal.id,
        adDate: reversal.adDate,
        bsDate: reversal.bsDate,
        bsFiscalYear: reversal.bsFiscalYear,
        createdById: input.userId,
      },
    });
  }
  if (original.sale && original.sale.customerId) {
    const walletPaid = original.sale.payments
      .filter((p) => p.mode === "WALLET")
      .reduce((s, p) => s + p.amountPaisa, 0);
    if (walletPaid > 0) {
      const wallet = await tx.customerWallet.upsert({
        where: { customerId: original.sale.customerId },
        update: { balancePaisa: { increment: walletPaid } },
        create: { customerId: original.sale.customerId, balancePaisa: walletPaid },
      });
      await tx.walletTransaction.create({
        data: {
          customerId: original.sale.customerId,
          type: "REFUND",
          amountPaisa: walletPaid,
          balanceAfterPaisa: wallet.balancePaisa,
          mode: "WALLET",
          note: `Reversal of sale ${original.voucherNo}`,
          voucherId: reversal.id,
          adDate: reversal.adDate,
          bsDate: reversal.bsDate,
          bsFiscalYear: reversal.bsFiscalYear,
          createdById: input.userId,
        },
      });
    }
  }

  // ---- Till: opposite movement in the open session ----
  if (original.tillMovement && openTill) {
    const m = original.tillMovement;
    // Reversing money that left the drawer brings cash in; reversing money that came in is a refund.
    const reversalType = m.type === "CASH_OUT" || m.type === "REFUND" ? "CASH_IN" : "REFUND";
    await tx.tillMovement.create({
      data: {
        tillSessionId: openTill.id,
        type: reversalType,
        amountPaisa: m.amountPaisa,
        accountId: m.accountId,
        voucherId: reversal.id,
        note: `Reversal of ${original.voucherNo}`,
        adDate: reversal.adDate,
        bsDate: reversal.bsDate,
        bsFiscalYear: reversal.bsFiscalYear,
        createdById: input.userId,
      },
    });
  }

  return { reversal, original };
}
