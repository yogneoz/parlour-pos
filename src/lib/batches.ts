// Item batch and expiry helpers. Batches hold remaining quantity only; the item's
// stockQtyMilli is the source of truth for stock on hand. Consumption is FIFO:
// earliest expiry first, batches with no expiry last.
// Stock ledger movements link to the batches they add to or take from through
// StockBatchMovement so returns and reversals can restore the same batches.

import type { Tx } from "@/lib/accounting/post";
import { formatAdDate, nepalToday, optionalDualDate } from "@/lib/dates";
import { previewBatchAllocations } from "@/lib/batch-preview";
import { isExpiredOn } from "@/lib/expiry";

export type BatchRow = {
  id: string;
  batchNo: string;
  expiryDate: Date | null;
  expiryBsDate: string | null;
  qtyMilli: number;
  remainingQtyMilli: number;
  createdAt: Date;
};

export type BatchAllocation = {
  batchId: string;
  batchNo: string;
  qtyMilli: number;
};

const BATCH_SELECT = {
  id: true,
  batchNo: true,
  expiryDate: true,
  expiryBsDate: true,
  qtyMilli: true,
  remainingQtyMilli: true,
  createdAt: true,
} as const;

async function recordBatchMovement(
  tx: Tx,
  stockMovementId: string | null | undefined,
  batchId: string,
  qtyMilli: number,
): Promise<void> {
  if (!stockMovementId || qtyMilli === 0) return;
  await tx.stockBatchMovement.create({
    data: { stockMovementId, batchId, qtyMilli },
  });
}

function sortFifo<T extends { expiryDate: Date | null; createdAt: Date }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.expiryDate && b.expiryDate) {
      return (
        a.expiryDate.getTime() - b.expiryDate.getTime() ||
        a.createdAt.getTime() - b.createdAt.getTime()
      );
    }
    if (a.expiryDate) return -1;
    if (b.expiryDate) return 1;
    return a.createdAt.getTime() - b.createdAt.getTime();
  });
}

export async function createBatch(
  tx: Tx,
  input: {
    itemId: string;
    batchNo?: string | null;
    expiryDate?: Date | null;
    qtyMilli: number;
    note?: string | null;
    userId: string;
    stockMovementId?: string | null;
  },
): Promise<BatchRow | null> {
  const batchNo = (input.batchNo ?? "").trim();
  const expiry = optionalDualDate(input.expiryDate ?? null, "Expiry date");
  if (!batchNo && !expiry.adDate) return null;
  if (!Number.isInteger(input.qtyMilli) || input.qtyMilli <= 0) {
    throw new Error("Batch quantity must be greater than zero.");
  }
  if (batchNo.length > 60) throw new Error("Batch number must be at most 60 characters.");
  const created = await tx.itemBatch.create({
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
    select: BATCH_SELECT,
  });
  await recordBatchMovement(tx, input.stockMovementId, created.id, created.qtyMilli);
  return created;
}

/** Consume up to qtyMilli from batches, earliest expiry first. Never throws on shortfall. */
export async function consumeBatchesFifo(
  tx: Tx,
  input: {
    itemId: string;
    qtyMilli: number;
    now?: Date;
    stockMovementId?: string | null;
  },
): Promise<{ consumedMilli: number; allocations: BatchAllocation[] }> {
  let left = input.qtyMilli;
  const allocations: BatchAllocation[] = [];
  if (left <= 0) return { consumedMilli: 0, allocations };
  const batches = await tx.itemBatch.findMany({
    where: { itemId: input.itemId, remainingQtyMilli: { gt: 0 } },
    orderBy: [{ expiryDate: "asc" }, { createdAt: "asc" }],
  });
  const sorted = sortFifo(batches);
  let consumed = 0;
  for (const b of sorted) {
    if (left <= 0) break;
    const take = Math.min(left, b.remainingQtyMilli);
    if (take <= 0) continue;
    await tx.itemBatch.update({
      where: { id: b.id },
      data: { remainingQtyMilli: { decrement: take } },
    });
    await recordBatchMovement(tx, input.stockMovementId, b.id, -take);
    allocations.push({ batchId: b.id, batchNo: b.batchNo, qtyMilli: take });
    left -= take;
    consumed += take;
  }
  return { consumedMilli: consumed, allocations };
}

/** Take an exact quantity from one chosen batch. Used by targeted expiry write-off. */
export async function consumeBatchExact(
  tx: Tx,
  input: { batchId: string; qtyMilli: number; stockMovementId?: string | null },
): Promise<BatchAllocation> {
  if (!Number.isInteger(input.qtyMilli) || input.qtyMilli <= 0) {
    throw new Error("Batch quantity must be greater than zero.");
  }
  const batch = await tx.itemBatch.findUnique({ where: { id: input.batchId } });
  if (!batch) throw new Error("Batch not found.");
  if (input.qtyMilli > batch.remainingQtyMilli) {
    throw new Error("This batch has less remaining quantity than the requested amount.");
  }
  await tx.itemBatch.update({
    where: { id: batch.id },
    data: { remainingQtyMilli: { decrement: input.qtyMilli } },
  });
  await recordBatchMovement(tx, input.stockMovementId, batch.id, -input.qtyMilli);
  return { batchId: batch.id, batchNo: batch.batchNo, qtyMilli: input.qtyMilli };
}

/**
 * Put quantities back into the listed batches. Used by reversals of outbound movements.
 * Restoration is capped at each batch's original quantity so batch remaining never exceeds
 * the quantity the batch started with.
 */
export async function restoreBatchAllocations(
  tx: Tx,
  input: {
    allocations: Array<{ batchId: string; qtyMilli: number }>;
    stockMovementId?: string | null;
  },
): Promise<{ restoredMilli: number; allocations: BatchAllocation[] }> {
  const merged = new Map<string, number>();
  for (const a of input.allocations) {
    if (a.qtyMilli <= 0) continue;
    merged.set(a.batchId, (merged.get(a.batchId) ?? 0) + a.qtyMilli);
  }
  const restored: BatchAllocation[] = [];
  let restoredMilli = 0;
  for (const [batchId, qtyMilli] of merged) {
    const batch = await tx.itemBatch.findUnique({ where: { id: batchId } });
    if (!batch) continue;
    const room = Math.max(0, batch.qtyMilli - batch.remainingQtyMilli);
    const add = Math.min(qtyMilli, room);
    if (add <= 0) continue;
    await tx.itemBatch.update({
      where: { id: batch.id },
      data: { remainingQtyMilli: { increment: add } },
    });
    await recordBatchMovement(tx, input.stockMovementId, batch.id, add);
    restored.push({ batchId: batch.id, batchNo: batch.batchNo, qtyMilli: add });
    restoredMilli += add;
  }
  return { restoredMilli, allocations: restored };
}

/**
 * Remove up to maxQtyMilli from the preferred batches first (normally the batches an
 * inbound movement added to), then take any remaining quantity from open batches FIFO.
 * Never throws on batch shortfall. Used by reversals of inbound movements.
 */
export async function consumeMirroredBatches(
  tx: Tx,
  input: {
    itemId: string;
    preferred: Array<{ batchId: string; qtyMilli: number }>;
    maxQtyMilli: number;
    stockMovementId?: string | null;
  },
): Promise<{ consumedMilli: number; allocations: BatchAllocation[] }> {
  const preferred = new Map<string, number>();
  for (const p of input.preferred) {
    if (p.qtyMilli <= 0) continue;
    preferred.set(p.batchId, (preferred.get(p.batchId) ?? 0) + p.qtyMilli);
  }
  const preferredTotal = [...preferred.values()].reduce((s, q) => s + q, 0);
  const target = Math.min(Math.max(0, input.maxQtyMilli), preferredTotal);
  const allocations: BatchAllocation[] = [];
  if (target <= 0) return { consumedMilli: 0, allocations };

  let left = target;
  const takeFromBatch = async (batchId: string, limit: number): Promise<void> => {
    if (left <= 0 || limit <= 0) return;
    const batch = await tx.itemBatch.findUnique({ where: { id: batchId } });
    if (!batch || batch.itemId !== input.itemId) return;
    const take = Math.min(left, limit, batch.remainingQtyMilli);
    if (take <= 0) return;
    await tx.itemBatch.update({
      where: { id: batch.id },
      data: { remainingQtyMilli: { decrement: take } },
    });
    await recordBatchMovement(tx, input.stockMovementId, batch.id, -take);
    allocations.push({ batchId: batch.id, batchNo: batch.batchNo, qtyMilli: take });
    left -= take;
  };

  for (const [batchId, qty] of preferred) {
    await takeFromBatch(batchId, qty);
    if (left <= 0) break;
  }
  if (left > 0) {
    const open = await tx.itemBatch.findMany({
      where: { itemId: input.itemId, remainingQtyMilli: { gt: 0 } },
      orderBy: [{ expiryDate: "asc" }, { createdAt: "asc" }],
    });
    for (const b of sortFifo(open)) {
      if (left <= 0) break;
      await takeFromBatch(b.id, left);
    }
  }
  return { consumedMilli: target - left, allocations };
}

/**
 * Restore a sales return to the batches the original sale consumed.
 * Quantities already restored by active prior returns are not restored a second time.
 * Any returned quantity that was sold without a batch stays unbatched.
 */
export async function restoreSaleBatches(
  tx: Tx,
  input: {
    saleId: string;
    itemId: string;
    qtyMilli: number;
    stockMovementId?: string | null;
    activeReturnIds?: string[];
  },
): Promise<{ restoredMilli: number; allocations: BatchAllocation[] }> {
  let left = input.qtyMilli;
  const allocations: BatchAllocation[] = [];
  if (left <= 0) return { restoredMilli: 0, allocations };

  const saleMoves = await tx.stockMovement.findMany({
    where: { sourceType: "SALE", sourceId: input.saleId, itemId: input.itemId },
    include: { batchMovements: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const soldByBatch = new Map<string, number>();
  const order: string[] = [];
  for (const movement of saleMoves) {
    for (const bm of movement.batchMovements) {
      if (bm.qtyMilli >= 0) continue;
      const qty = -bm.qtyMilli;
      if (!soldByBatch.has(bm.batchId)) order.push(bm.batchId);
      soldByBatch.set(bm.batchId, (soldByBatch.get(bm.batchId) ?? 0) + qty);
    }
  }
  if (order.length === 0) return { restoredMilli: 0, allocations };

  const restoredByBatch = new Map<string, number>();
  const activeReturnIds = input.activeReturnIds ?? [];
  if (activeReturnIds.length > 0) {
    const priorMoves = await tx.stockMovement.findMany({
      where: {
        sourceType: "SALES_RETURN",
        sourceId: { in: activeReturnIds },
        itemId: input.itemId,
      },
      include: { batchMovements: true },
    });
    for (const movement of priorMoves) {
      for (const bm of movement.batchMovements) {
        if (bm.qtyMilli <= 0) continue;
        restoredByBatch.set(bm.batchId, (restoredByBatch.get(bm.batchId) ?? 0) + bm.qtyMilli);
      }
    }
  }

  let restoredMilli = 0;
  for (const batchId of order) {
    if (left <= 0) break;
    const capacity = Math.max(
      0,
      (soldByBatch.get(batchId) ?? 0) - (restoredByBatch.get(batchId) ?? 0),
    );
    if (capacity <= 0) continue;
    const batch = await tx.itemBatch.findUnique({ where: { id: batchId } });
    if (!batch) continue;
    const room = Math.max(0, batch.qtyMilli - batch.remainingQtyMilli);
    const add = Math.min(left, capacity, room);
    if (add <= 0) continue;
    await tx.itemBatch.update({
      where: { id: batch.id },
      data: { remainingQtyMilli: { increment: add } },
    });
    await recordBatchMovement(tx, input.stockMovementId, batch.id, add);
    allocations.push({ batchId: batch.id, batchNo: batch.batchNo, qtyMilli: add });
    left -= add;
    restoredMilli += add;
  }
  return { restoredMilli, allocations };
}

/**
 * Block a sale or consumable use when FIFO would take any quantity from an expired batch.
 * Expired stock must be written off or held; it cannot be sold at the counter.
 */
export async function assertSaleBatchesNotExpired(
  tx: Tx,
  input: { itemId: string; itemName: string; qtyMilli: number; onDate?: Date },
): Promise<void> {
  if (input.qtyMilli <= 0) return;
  const onDate = input.onDate ?? nepalToday();
  const batches = await tx.itemBatch.findMany({
    where: { itemId: input.itemId, remainingQtyMilli: { gt: 0 } },
    orderBy: [{ createdAt: "asc" }],
  });
  const preview = previewBatchAllocations(
    batches.map((b) => ({
      id: b.id,
      batchNo: b.batchNo,
      expiryDate: b.expiryDate,
      expiryBsDate: b.expiryBsDate,
      remainingQtyMilli: b.remainingQtyMilli,
      createdAt: b.createdAt,
      expired: isExpiredOn(b.expiryDate, onDate),
    })),
    input.qtyMilli,
  );
  if (preview.expiredQtyMilli <= 0) return;
  const bad = preview.allocations.find((a) => a.expired);
  const expiryText = bad?.expiryDate ? formatAdDate(new Date(bad.expiryDate)) : "an earlier date";
  throw new Error(
    `Cannot sell ${input.itemName}: FIFO would take expired stock from batch ${bad?.batchNo || "(no number)"} (expiry ${expiryText}). Write off or remove the expired batch first.`,
  );
}

/** Set an exact counted quantity for one batch and link the stock movement. */
export async function setBatchCountExact(
  tx: Tx,
  input: { batchId: string; countedQtyMilli: number; stockMovementId?: string | null },
): Promise<void> {
  if (!Number.isInteger(input.countedQtyMilli) || input.countedQtyMilli < 0) {
    throw new Error("Counted batch quantity must be zero or more.");
  }
  const batch = await tx.itemBatch.findUnique({ where: { id: input.batchId } });
  if (!batch) throw new Error("Batch not found.");
  const diff = input.countedQtyMilli - batch.remainingQtyMilli;
  if (diff === 0) return;
  await tx.itemBatch.update({
    where: { id: batch.id },
    data: {
      remainingQtyMilli: input.countedQtyMilli,
      ...(diff > 0 ? { qtyMilli: batch.qtyMilli + diff } : {}),
    },
  });
  await recordBatchMovement(tx, input.stockMovementId, batch.id, diff);
}

/** Load batches for items with remaining quantity, sorted for display (expiry first). */
export async function listOpenBatches(tx: Tx, itemId?: string) {
  const rows = await tx.itemBatch.findMany({
    where: { remainingQtyMilli: { gt: 0 }, ...(itemId ? { itemId } : {}) },
    include: { item: { select: { id: true, name: true, sku: true, unit: true, kind: true } } },
    orderBy: [{ createdAt: "asc" }],
  });
  return sortFifo(rows);
}
