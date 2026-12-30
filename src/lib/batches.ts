// Item batch and expiry helpers. Batches hold remaining quantity only; the item's
// stockQtyMilli is the source of truth for stock on hand. Consumption is FIFO:
// earliest expiry first, batches with no expiry last.

import type { Tx } from "@/lib/accounting/post";
import { optionalDualDate } from "@/lib/dates";

export type BatchRow = {
  id: string;
  batchNo: string;
  expiryDate: Date | null;
  expiryBsDate: string | null;
  qtyMilli: number;
  remainingQtyMilli: number;
  createdAt: Date;
};

export async function createBatch(
  tx: Tx,
  input: {
    itemId: string;
    batchNo?: string | null;
    expiryDate?: Date | null;
    qtyMilli: number;
    note?: string | null;
    userId: string;
  },
): Promise<BatchRow | null> {
  const batchNo = (input.batchNo ?? "").trim();
  const expiry = optionalDualDate(input.expiryDate ?? null, "Expiry date");
  if (!batchNo && !expiry.adDate) return null;
  if (!Number.isInteger(input.qtyMilli) || input.qtyMilli <= 0) {
    throw new Error("Batch quantity must be greater than zero.");
  }
  if (batchNo.length > 60) throw new Error("Batch number must be at most 60 characters.");
  return tx.itemBatch.create({
    data: {
      itemId: input.itemId,
      batchNo,
      expiryDate: expiry.adDate,
      expiryBsDate: expiry.bsDate,
      qtyMilli: input.qtyMilli,
      remainingQtyMilli: input.qtyMilli,
      note: input.note || null,
      createdById: input.userId,
    },
    select: {
      id: true,
      batchNo: true,
      expiryDate: true,
      expiryBsDate: true,
      qtyMilli: true,
      remainingQtyMilli: true,
      createdAt: true,
    },
  });
}

/** Consume up to qtyMilli from batches, earliest expiry first. Never throws on shortfall. */
export async function consumeBatchesFifo(
  tx: Tx,
  input: { itemId: string; qtyMilli: number; now?: Date },
): Promise<{ consumedMilli: number }> {
  let left = input.qtyMilli;
  if (left <= 0) return { consumedMilli: 0 };
  const batches = await tx.itemBatch.findMany({
    where: { itemId: input.itemId, remainingQtyMilli: { gt: 0 } },
    orderBy: [{ expiryDate: "asc" }, { createdAt: "asc" }],
  });
  const sorted = [...batches].sort((a, b) => {
    if (a.expiryDate && b.expiryDate) {
      return a.expiryDate.getTime() - b.expiryDate.getTime() || a.createdAt.getTime() - b.createdAt.getTime();
    }
    if (a.expiryDate) return -1;
    if (b.expiryDate) return 1;
    return a.createdAt.getTime() - b.createdAt.getTime();
  });
  let consumed = 0;
  for (const b of sorted) {
    if (left <= 0) break;
    const take = Math.min(left, b.remainingQtyMilli);
    if (take <= 0) continue;
    await tx.itemBatch.update({
      where: { id: b.id },
      data: { remainingQtyMilli: { decrement: take } },
    });
    left -= take;
    consumed += take;
  }
  return { consumedMilli: consumed };
}

/** Load batches for items with remaining quantity, sorted for display (expiry first). */
export async function listOpenBatches(tx: Tx, itemId?: string) {
  const rows = await tx.itemBatch.findMany({
    where: { remainingQtyMilli: { gt: 0 }, ...(itemId ? { itemId } : {}) },
    include: { item: { select: { id: true, name: true, unit: true, kind: true } } },
    orderBy: [{ createdAt: "asc" }],
  });
  return rows.sort((a, b) => {
    if (a.expiryDate && b.expiryDate) return a.expiryDate.getTime() - b.expiryDate.getTime();
    if (a.expiryDate) return -1;
    if (b.expiryDate) return 1;
    return a.createdAt.getTime() - b.createdAt.getTime();
  });
}
