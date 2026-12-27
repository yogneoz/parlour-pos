// Posted voucher reversal with domain side effects.
// The ledger work (swapped REVERSAL voucher, original status, audit) lives in post.ts.
// This service also keeps stock, weighted average cost and the till in step.

import { averageCostFromValue, qtyValuePaisa } from "@/lib/accounting/inventory";
import { reverseVoucher, type Tx } from "@/lib/accounting/post";

export type ReversePostedVoucherInput = {
  voucherId: string;
  userId: string;
  adDate?: Date;
  reason?: string | null;
};

/**
 * A posted voucher can be reversed unless it is a reversal itself or belongs to a locked
 * till session (opening float, cash handover, over/short close voucher).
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
      sale: { include: { items: true } },
      purchase: { include: { lines: true } },
      stockAdjustment: true,
    },
  });
  if (!original) throw new Error("Voucher not found.");
  if (original.type === "REVERSAL") throw new Error("A reversal voucher cannot be reversed.");
  if (original.status === "REVERSED") throw new Error("This voucher is already reversed.");
  if (
    original.type === "TILL_CLOSE" ||
    original.tillSession ||
    original.openingTillSession ||
    original.handoverTillSession
  ) {
    throw new Error(
      "Till close vouchers and till float/handover vouchers cannot be reversed. The till session is locked.",
    );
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
  if (original.sale) {
    for (const item of original.sale.items) {
      if (item.kind !== "RETAIL_PRODUCT") continue;
      await tx.item.update({
        where: { id: item.itemId },
        data: { stockQtyMilli: { increment: item.qtyMilli } },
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
