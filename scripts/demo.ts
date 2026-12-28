// Clear or reseed practice / demo data.
// Usage:
//   npm run demo:reset   Clear all practice data and load fresh demo data
//   npm run demo:clear   Clear all practice data and leave the app empty
// Both commands save a safety backup in backups/ before they change anything.
// Kept: users, PINs, shop profile, chart of accounts and backup settings.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { prisma, ensureWal } from "../src/lib/db";
import { createBackup } from "../src/lib/backup-service";
import { clearPracticeData, resetDemoData, type ClearSummary } from "../src/lib/demo-data";

function printCleared(summary: ClearSummary) {
  console.log(
    `Cleared: ${summary.sales} sales, ${summary.purchases} purchases, ${summary.returns} returns, ` +
      `${summary.items} items, ${summary.customers} customers, ${summary.vendors} vendors, ` +
      `${summary.staff} staff, ${summary.tills} tills, ${summary.vouchers} vouchers, ` +
      `${summary.accountsRemoved} custom accounts.`,
  );
}

async function main() {
  const command = (process.argv[2] ?? "").trim().toLowerCase();
  if (command !== "reset" && command !== "clear") {
    console.log("Usage:");
    console.log("  npm run demo:reset   Clear all practice data and load fresh demo data");
    console.log("  npm run demo:clear   Clear all practice data and leave the app empty");
    if (command && command !== "help" && command !== "--help") process.exitCode = 1;
    return;
  }

  await ensureWal();
  const admin = await prisma.user.findFirst({
    where: { role: "ADMIN", active: true },
    orderBy: { createdAt: "asc" },
    select: { id: true, username: true },
  });
  if (!admin) {
    throw new Error("No active admin user found. Run npm run db:seed first.");
  }

  const backup = await createBackup(admin.id);
  console.log(`Safety backup saved: backups/${backup.name}`);

  if (command === "reset") {
    const result = await prisma.$transaction(
      (tx) => resetDemoData(tx, { userId: admin.id, backupName: backup.name }),
      { timeout: 60_000 },
    );
    printCleared(result.cleared);
    console.log(
      `Demo data loaded: ${result.demo.items} items, ${result.demo.links} service links, ` +
        `purchase ${result.demo.purchaseNo}, open till ${result.demo.tillSessionNo}.`,
    );
  } else {
    const cleared = await prisma.$transaction(
      (tx) => clearPracticeData(tx, { userId: admin.id, backupName: backup.name }),
      { timeout: 60_000 },
    );
    printCleared(cleared);
    console.log("The app is empty and ready for your own data.");
  }
  console.log("Kept: users, PINs, shop profile, chart of accounts and backup settings.");
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
