// Posted voucher reversal with domain side effects.
// The ledger work (swapped REVERSAL voucher, original status, audit) lives in post.ts.
// This service also keeps stock, weighted average cost, wallet and the till in step.

import { averageCostFromValue, nextWeightedAverage, qtyValuePaisa } from "@/lib/accounting/inventory";
import { reverseVoucher, type Tx } from "@/lib/accounting/post";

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
}): boolean {
  return (
    voucher.status === "POSTED" &&
    voucher.type !== "REVERSAL" &&
    voucher.type !== "TILL_CLOSE" &&
    voucher.type !== "CLOSING" &&
    !voucher.tillSession &&
    !voucher.openingTillSession &&
    !voucher.handoverTillSession
  );
}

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
      walletTransaction: true,
      enrollment: { select: { invoiceNo: true } },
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

  // ---- Stock side effects (all validated before anything is written) ----

  // Sale: retail products go back into stock at their current average cost.
  // Consumables used by services go back at their recorded cost (weighted average updated).
  if (original.sale) {
    for (const item of original.sale.items) {
      if (item.kind !== "RETAIL_PRODUCT") continue;
      await tx.item.update({
        where: { id: item.itemId },
        data: { stockQtyMilli: { increment: item.qtyMilli } },
      });
    }
    const consumableEffects = new Map<string, { qtyMilli: number; valuePaisa: number }>();
    for (const c of original.sale.consumables) {
      const cur = consumableEffects.get(c.itemId) ?? { qtyMilli: 0, valuePaisa: 0 };
      cur.qtyMilli += c.qtyMilli;
      cur.valuePaisa += c.costPaisa;
      consumableEffects.set(c.itemId, cur);
    }
    for (const [itemId, effect] of consumableEffects) {
      const fresh = await tx.item.findUnique({ where: { id: itemId } });
      if (!fresh) throw new Error("A consumable used in this sale no longer exists.");
      const next = nextWeightedAverage({
        stockQtyMilli: fresh.stockQtyMilli,
        avgCostPaisa: fresh.avgCostPaisa,
        inQtyMilli: effect.qtyMilli,
        inValuePaisa: effect.valuePaisa,
      });
      await tx.item.update({
        where: { id: itemId },
        data: { stockQtyMilli: next.stockQtyMilli, avgCostPaisa: next.avgCostPaisa },
      });
    }
  }

  // Purchase: take the purchased quantity out of stock and restate the average cost.
  if (original.purchase) {
    const effects = new Map<string, { qtyMilli: number; valuePaisa: number }>();
    for (const line of original.purchase.lines) {
      const cur = effects.get(line.itemId) ?? { qtyMilli: 0, valuePaisa: 0 };
      cur.qtyMilli += line.qtyMilli;
      cur.valuePaisa += line.lineTotalPaisa;
      effects.set(line.itemId, cur);
    }
    const items = await tx.item.findMany({ where: { id: { in: [...effects.keys()] } } });
    const itemById = new Map(items.map((i) => [i.id, i]));

    const updates: Array<{ id: string; stockQtyMilli: number; avgCostPaisa: number }> = [];
    for (const [itemId, effect] of effects) {
      const item = itemById.get(itemId);
      if (!item) throw new Error("An item in this purchase no longer exists.");
      if (item.stockQtyMilli < effect.qtyMilli) {
        throw new Error(
          `Cannot reverse this purchase: ${item.name} has less stock on hand than this bill brought in.`,
        );
      }
      const remainingQty = item.stockQtyMilli - effect.qtyMilli;
      let avgCostPaisa = 0;
      if (remainingQty > 0) {
        const remainingValue =
          qtyValuePaisa(item.stockQtyMilli, item.avgCostPaisa) - effect.valuePaisa;
        if (remainingValue < 0) {
          throw new Error(
            `Cannot reverse this purchase: the stock value of ${item.name} would become negative.`,
          );
        }
        avgCostPaisa = averageCostFromValue(remainingValue, remainingQty);
      }
      updates.push({ id: itemId, stockQtyMilli: remainingQty, avgCostPaisa });
    }
    for (const u of updates) {
      await tx.item.update({
        where: { id: u.id },
        data: { stockQtyMilli: u.stockQtyMilli, avgCostPaisa: u.avgCostPaisa },
      });
    }
  }

  // Stock adjustment: put the adjusted quantity back.
  if (original.stockAdjustment) {
    await tx.item.update({
      where: { id: original.stockAdjustment.itemId },
      data: { stockQtyMilli: { increment: original.stockAdjustment.qtyMilli } },
    });
  }

  // Sales return: remove the restocked products and restored consumables at the cost they
  // were put back with.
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
    const updates: Array<{ id: string; stockQtyMilli: number; avgCostPaisa: number }> = [];
    for (const [itemId, effect] of effects) {
      const item = await tx.item.findUnique({ where: { id: itemId } });
      if (!item) throw new Error("An item in this sales return no longer exists.");
      if (item.stockQtyMilli < effect.qtyMilli) {
        throw new Error(
          `Cannot reverse this sales return: ${item.name} has less stock on hand than the return added.`,
        );
      }
      const remainingQty = item.stockQtyMilli - effect.qtyMilli;
      let avgCostPaisa = 0;
      if (remainingQty > 0) {
        const remainingValue = qtyValuePaisa(item.stockQtyMilli, item.avgCostPaisa) - effect.valuePaisa;
        if (remainingValue < 0) {
          throw new Error(
            `Cannot reverse this sales return: the stock value of ${item.name} would become negative.`,
          );
        }
        avgCostPaisa = averageCostFromValue(remainingValue, remainingQty);
      }
      updates.push({ id: itemId, stockQtyMilli: remainingQty, avgCostPaisa });
    }
    for (const u of updates) {
      await tx.item.update({
        where: { id: u.id },
        data: { stockQtyMilli: u.stockQtyMilli, avgCostPaisa: u.avgCostPaisa },
      });
    }
  }

  // Purchase return: put the returned quantity back into stock at purchase cost.
  if (original.purchaseReturn) {
    const effects = new Map<string, { qtyMilli: number; valuePaisa: number }>();
    for (const line of original.purchaseReturn.lines) {
      const cur = effects.get(line.itemId) ?? { qtyMilli: 0, valuePaisa: 0 };
      cur.qtyMilli += line.qtyMilli;
      cur.valuePaisa += line.netPaisa;
      effects.set(line.itemId, cur);
    }
    for (const [itemId, effect] of effects) {
      const fresh = await tx.item.findUniqueOrThrow({ where: { id: itemId } });
      const next = nextWeightedAverage({
        stockQtyMilli: fresh.stockQtyMilli,
        avgCostPaisa: fresh.avgCostPaisa,
        inQtyMilli: effect.qtyMilli,
        inValuePaisa: effect.valuePaisa,
      });
      await tx.item.update({
        where: { id: itemId },
        data: { stockQtyMilli: next.stockQtyMilli, avgCostPaisa: next.avgCostPaisa },
      });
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
  // Sale paid partly or fully from wallet: the wallet balance is put back.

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
