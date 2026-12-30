// Pure batch FIFO preview helpers shared by the server and the POS browser UI.

export type PreviewBatch = {
  id: string;
  batchNo: string;
  expiryDate: Date | string | null;
  expiryBsDate?: string | null;
  remainingQtyMilli: number;
  expired: boolean;
  createdAt?: Date | string;
};

export type BatchPreviewAllocation = {
  batchId: string;
  batchNo: string;
  expiryDate: Date | string | null;
  expiryBsDate?: string | null;
  qtyMilli: number;
  expired: boolean;
};

function expiryTime(value: Date | string | null): number {
  if (!value) return Number.POSITIVE_INFINITY;
  const t = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
}

export function sortBatchesFifo<T extends { expiryDate: Date | string | null; createdAt?: Date | string }>(
  rows: T[],
): T[] {
  return [...rows].sort((a, b) => {
    const ae = expiryTime(a.expiryDate);
    const be = expiryTime(b.expiryDate);
    if (ae !== be) return ae - be;
    const ac = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const bc = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return ac - bc;
  });
}

/** Allocate qty by FIFO across open batches. Uncovered quantity stays unbatched. */
export function previewBatchAllocations(
  batches: PreviewBatch[],
  qtyMilli: number,
): { allocations: BatchPreviewAllocation[]; unbatchedQtyMilli: number; expiredQtyMilli: number } {
  const allocations: BatchPreviewAllocation[] = [];
  let left = Math.max(0, qtyMilli);
  let expiredQtyMilli = 0;
  for (const b of sortBatchesFifo(batches)) {
    if (left <= 0) break;
    if (b.remainingQtyMilli <= 0) continue;
    const take = Math.min(left, b.remainingQtyMilli);
    allocations.push({
      batchId: b.id,
      batchNo: b.batchNo,
      expiryDate: b.expiryDate,
      expiryBsDate: b.expiryBsDate ?? null,
      qtyMilli: take,
      expired: b.expired,
    });
    if (b.expired) expiredQtyMilli += take;
    left -= take;
  }
  return { allocations, unbatchedQtyMilli: left, expiredQtyMilli };
}
