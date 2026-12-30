// Post the cutover opening entry for stock already on hand.
// Run once after deploying the stock ledger migration on an existing database.
// Safe to run again: items that already have stock ledger movements are skipped.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { prisma, ensureWal } from "../src/lib/db";
import { postStockLedgerOpeningEntries } from "../src/lib/stock-ledger";

async function main() {
  await ensureWal();
  const admin = await prisma.user.findUniqueOrThrow({ where: { username: "admin" } });
  const result = await prisma.$transaction((tx) =>
    postStockLedgerOpeningEntries(tx, { userId: admin.id }),
  );
  console.log(
    `Stock ledger opening entry: ${result.items} item(s) posted, ${result.skipped} skipped, value ${result.totalValuePaisa} paisa.`,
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
