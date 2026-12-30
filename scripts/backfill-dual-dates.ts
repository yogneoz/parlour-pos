// Fill BS snapshots on old rows that predate the dual-date snapshot columns.
// Run after `prisma migrate deploy` on an existing database. Safe to run again.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { prisma, ensureWal } from "../src/lib/db";
import { ensureBsCalendarLoaded } from "../src/lib/bs-calendar-server";
import { backfillDualDates } from "../src/lib/dual-date-backfill";

async function main() {
  await ensureWal();
  await ensureBsCalendarLoaded();
  const counts = await prisma.$transaction((tx) => backfillDualDates(tx));
  console.log(
    `Dual-date backfill complete: ${counts.purchaseLines} purchase lines, ${counts.itemBatches} batches, ` +
      `${counts.fiscalYearCloses} fiscal year closes, ${counts.vatReturns} VAT returns, ${counts.priceHistory} price changes.`,
  );
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
