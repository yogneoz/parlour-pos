// Backfill BS snapshots for business dates saved before the snapshot columns existed.
// Safe to run more than once: it only fills missing snapshots. Run after migrate deploy.

import { adToBs } from "@/lib/dates";
import type { Tx } from "@/lib/accounting/post";

export type DualDateBackfillCounts = {
  purchaseLines: number;
  itemBatches: number;
  fiscalYearCloses: number;
  vatReturns: number;
  priceHistory: number;
};

function bsFor(ad: Date, label: string): string {
  try {
    return adToBs(ad);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`Could not backfill ${label}: ${reason}`);
  }
}

export async function backfillDualDates(tx: Tx): Promise<DualDateBackfillCounts> {
  const counts: DualDateBackfillCounts = {
    purchaseLines: 0,
    itemBatches: 0,
    fiscalYearCloses: 0,
    vatReturns: 0,
    priceHistory: 0,
  };

  const lines = await tx.purchaseLine.findMany({
    where: {
      expiryDate: { not: null },
      OR: [{ expiryBsDate: null }, { expiryBsDate: "" }],
    },
    select: { id: true, expiryDate: true },
  });
  for (const row of lines) {
    if (!row.expiryDate) continue;
    await tx.purchaseLine.update({
      where: { id: row.id },
      data: { expiryBsDate: bsFor(row.expiryDate, `purchase line ${row.id} expiry`) },
    });
    counts.purchaseLines++;
  }

  const batches = await tx.itemBatch.findMany({
    where: {
      expiryDate: { not: null },
      OR: [{ expiryBsDate: null }, { expiryBsDate: "" }],
    },
    select: { id: true, expiryDate: true },
  });
  for (const row of batches) {
    if (!row.expiryDate) continue;
    await tx.itemBatch.update({
      where: { id: row.id },
      data: { expiryBsDate: bsFor(row.expiryDate, `batch ${row.id} expiry`) },
    });
    counts.itemBatches++;
  }

  const closes = await tx.fiscalYearClose.findMany({
    where: { OR: [{ fromBs: "" }, { toBs: "" }, { closedBsDate: "" }] },
    select: { id: true, fiscalYear: true, fromAd: true, toAd: true, closedAt: true, fromBs: true, toBs: true, closedBsDate: true },
  });
  for (const row of closes) {
    const data: { fromBs?: string; toBs?: string; closedBsDate?: string } = {};
    if (!row.fromBs) data.fromBs = bsFor(row.fromAd, `fiscal year ${row.fiscalYear} start`);
    if (!row.toBs) data.toBs = bsFor(row.toAd, `fiscal year ${row.fiscalYear} end`);
    if (!row.closedBsDate) data.closedBsDate = bsFor(row.closedAt, `fiscal year ${row.fiscalYear} close`);
    await tx.fiscalYearClose.update({ where: { id: row.id }, data });
    counts.fiscalYearCloses++;
  }

  const vats = await tx.vatReturn.findMany({
    where: {
      filedOnAd: { not: null },
      OR: [{ filedOnBsDate: null }, { filedOnBsDate: "" }],
    },
    select: { id: true, filedOnAd: true, periodKey: true },
  });
  for (const row of vats) {
    if (!row.filedOnAd) continue;
    await tx.vatReturn.update({
      where: { id: row.id },
      data: { filedOnBsDate: bsFor(row.filedOnAd, `VAT return ${row.periodKey} filing`) },
    });
    counts.vatReturns++;
  }

  const prices = await tx.itemPriceHistory.findMany({
    where: { changedBsDate: "" },
    select: { id: true, changedAt: true },
  });
  for (const row of prices) {
    await tx.itemPriceHistory.update({
      where: { id: row.id },
      data: { changedBsDate: bsFor(row.changedAt, `price history ${row.id}`) },
    });
    counts.priceHistory++;
  }

  return counts;
}
