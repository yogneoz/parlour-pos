// Fill missing item SKUs and convert existing SKUs to upper case.
// Run once after deploying SKU handling on an existing database. Safe to run again.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { prisma, ensureWal } from "../src/lib/db";
import { backfillItemSkus } from "../src/lib/sku";

async function main() {
  await ensureWal();
  const admin = await prisma.user.findUniqueOrThrow({ where: { username: "admin" } });
  const result = await prisma.$transaction((tx) =>
    backfillItemSkus(tx, { userId: admin.id }),
  );
  console.log(
    `SKU backfill: ${result.assigned} assigned, ${result.normalized} normalised, ${result.skipped} skipped.`,
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
