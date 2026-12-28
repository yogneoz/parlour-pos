// Verification for practice / demo data reset: clear, seed, and reset must remove all
// business records, keep users / shop profile / system accounts / backup settings, and leave
// fresh demo data ready to use. All checks run inside one transaction that is rolled back.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import type { Prisma } from "@prisma/client";
import { prisma, ensureWal } from "../src/lib/db";
import {
  clearPracticeData,
  DEMO_SKUS,
  resetDemoData,
  seedDemoData,
} from "../src/lib/demo-data";
import { createSale } from "../src/lib/sales-service";

let passed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

async function rejects(fn: () => Promise<unknown>, contains?: string): Promise<boolean> {
  try {
    await fn();
    return false;
  } catch (err) {
    if (!contains) return true;
    return err instanceof Error && err.message.includes(contains);
  }
}

class Rollback extends Error {}

async function businessCounts(client: typeof prisma | Prisma.TransactionClient) {
  return {
    items: await client.item.count(),
    sales: await client.sale.count(),
    saleItems: await client.saleItem.count(),
    saleConsumables: await client.saleConsumable.count(),
    purchases: await client.purchase.count(),
    purchaseLines: await client.purchaseLine.count(),
    returns: await client.salesReturn.count(),
    returnLines: await client.salesReturnLine.count(),
    returnConsumables: await client.salesReturnConsumable.count(),
    customers: await client.customer.count(),
    vendors: await client.vendor.count(),
    staff: await client.staff.count(),
    tills: await client.tillSession.count(),
    tillMovements: await client.tillMovement.count(),
    vouchers: await client.voucher.count(),
    voucherLines: await client.voucherLine.count(),
    serviceConsumables: await client.serviceConsumable.count(),
    accounts: await client.account.count(),
    bankAccounts: await client.bankAccount.count(),
    wallets: await client.customerWallet.count(),
    appointments: await client.appointment.count(),
    batches: await client.itemBatch.count(),
    audits: await client.auditLog.count(),
  };
}

async function main() {
  await ensureWal();

  const baseline = {
    ...(await businessCounts(prisma)),
    users: await prisma.user.count(),
    company: await prisma.companyProfile.count(),
    backups: await prisma.backupConfig.count(),
  };

  section("Clear, seed and reset inside a rolled-back transaction");
  let rollbackError: unknown = null;

  try {
    await prisma.$transaction(
      async (tx) => {
        const admin = await tx.user.findFirst({
          where: { role: "ADMIN", active: true },
          orderBy: { createdAt: "asc" },
          select: { id: true, username: true },
        });
        if (!admin) throw new Error("No active admin user found in the seed.");
        const usersBefore = await tx.user.count();
        const companyBefore = await tx.companyProfile.findUnique({ where: { id: 1 } });

        // A backup setting row that must survive both clear and reset.
        await tx.backupConfig.upsert({
          where: { id: 1 },
          update: { secondaryDir: "Z:\\demo-reset-keep" },
          create: { id: 1, secondaryDir: "Z:\\demo-reset-keep" },
        });

        // A custom account that must be removed with the rest of the practice data.
        await tx.account.create({
          data: {
            code: "9999",
            name: "Practice account",
            type: "EXPENSE",
            classification: "OPERATING_EXPENSE",
            normalBalance: "DEBIT",
            isSystem: false,
          },
        });

        // ---- Clear on whatever state the database is in (live demo or seeded temp DB) ----
        const clearedFirst = await clearPracticeData(tx, {
          userId: admin.id,
          backupName: "verify-test.db",
        });
        const afterClear = await businessCounts(tx);
        const systemAccounts = await tx.account.count({ where: { isSystem: true } });
        const nonSystemAccounts = await tx.account.count({ where: { isSystem: false } });
        check(
          "clear removes all business records and custom accounts",
          afterClear.items === 0 &&
            afterClear.sales === 0 &&
            afterClear.purchases === 0 &&
            afterClear.returns === 0 &&
            afterClear.customers === 0 &&
            afterClear.vendors === 0 &&
            afterClear.staff === 0 &&
            afterClear.tills === 0 &&
            afterClear.vouchers === 0 &&
            afterClear.voucherLines === 0 &&
            afterClear.serviceConsumables === 0 &&
            afterClear.bankAccounts === 0 &&
            afterClear.wallets === 0 &&
            afterClear.appointments === 0 &&
            afterClear.batches === 0 &&
            nonSystemAccounts === 0,
          JSON.stringify(afterClear),
        );
        check(
          "clear keeps system accounts and resets their opening balances",
          systemAccounts >= 20 &&
            (await tx.account.count()) === systemAccounts &&
            (await tx.account.count({ where: { openingBalancePaisa: { not: 0 } } })) === 0,
          `system=${systemAccounts}, all=${await tx.account.count()}`,
        );
        check(
          "clear keeps users, shop profile and backup settings",
          (await tx.user.count()) === usersBefore &&
            (await tx.companyProfile.findUnique({ where: { id: 1 } }))?.name === companyBefore?.name &&
            (await tx.backupConfig.findUnique({ where: { id: 1 } }))?.secondaryDir ===
              "Z:\\demo-reset-keep",
        );
        const clearAudit = await tx.auditLog.findFirst({ where: { action: "DEMO_CLEAR" } });
        check(
          "clear writes one audit row with the safety backup name",
          (await tx.auditLog.count()) === 1 &&
            Boolean(clearAudit?.details?.includes("verify-test.db")),
          clearAudit?.details ?? "no audit row",
        );
        check(
          "clear summary counts what it removed",
          clearedFirst.purchases === baseline.purchases &&
            clearedFirst.items === baseline.items &&
            clearedFirst.customers === baseline.customers,
          JSON.stringify(clearedFirst),
        );

        // ---- Seed demo data on the empty database ----
        const seed1 = await seedDemoData(tx, { userId: admin.id });
        check(
          "seed creates 5 items, 2 links, 1 customer, 1 vendor, 1 staff",
          seed1.items === 5 &&
            seed1.links === 2 &&
            (await tx.item.count()) === 5 &&
            (await tx.serviceConsumable.count()) === 2 &&
            (await tx.customer.count()) === 1 &&
            (await tx.vendor.count()) === 1 &&
            (await tx.staff.count()) === 1,
        );
        const seededItems = await tx.item.findMany({ select: { sku: true, stockQtyMilli: true, avgCostPaisa: true } });
        const skuSet = new Set(seededItems.map((i) => i.sku));
        const stockBySku = new Map(seededItems.map((i) => [i.sku, i]));
        check(
          "seed items use the demo SKUs and stock values",
          DEMO_SKUS.every((sku) => skuSet.has(sku)) &&
            stockBySku.get("PRD-SH200")?.stockQtyMilli === 5_000 &&
            stockBySku.get("PRD-SH200")?.avgCostPaisa === 40_000 &&
            stockBySku.get("CON-HS")?.stockQtyMilli === 600_000 &&
            stockBySku.get("CON-HS")?.avgCostPaisa === 250 &&
            stockBySku.get("CON-SS")?.stockQtyMilli === 1_000_000 &&
            stockBySku.get("CON-SS")?.avgCostPaisa === 50,
          JSON.stringify(seededItems),
        );
        const links = await tx.serviceConsumable.findMany({
          include: { serviceItem: { select: { sku: true } }, consumableItem: { select: { sku: true } } },
        });
        const linkSet = new Set(
          links.map((l) => `${l.serviceItem.sku}>${l.consumableItem.sku}:${l.defaultQtyMilli}`),
        );
        check(
          "seed links Hair Straightening to 150 ml chemical and 50 ml shampoo",
          linkSet.has("SRV-HS>CON-HS:150000") && linkSet.has("SRV-HS>CON-SS:50000"),
          [...linkSet].join(", "),
        );
        const purchase = await tx.purchase.findFirst({ include: { lines: true } });
        check(
          "seed purchase has 3 lines and total Rs 4,000 on credit",
          purchase?.purchaseNo === seed1.purchaseNo &&
            purchase?.supplierBillNo === "DEMO-BILL-1" &&
            purchase?.totalPaisa === 400_000 &&
            purchase?.paymentMode === "CREDIT" &&
            purchase?.lines.length === 3,
          JSON.stringify({ no: purchase?.purchaseNo, total: purchase?.totalPaisa }),
        );
        const openTill = await tx.tillSession.findFirst({ include: { openingVoucher: true } });
        check(
          "seed opens a till with Rs 2,000 float and a receipt voucher",
          openTill?.status === "OPEN" &&
            openTill?.openingFloatPaisa === 200_000 &&
            openTill?.sessionNo === seed1.tillSessionNo &&
            openTill?.openingVoucher?.type === "RECEIPT",
          JSON.stringify({ no: openTill?.sessionNo, float: openTill?.openingFloatPaisa }),
        );
        check(
          "seed writes audit rows for items, parties, staff, purchase, links and till",
          (await tx.auditLog.count({ where: { action: "DEMO_SEED" } })) >= 8 &&
            (await tx.auditLog.count({ where: { action: "SERVICE_CONSUMABLE_UPDATE" } })) >= 1 &&
            (await tx.auditLog.count({ where: { action: "STAFF_CREATE" } })) === 1 &&
            (await tx.auditLog.count({ where: { action: "PURCHASE_POST" } })) === 1 &&
            (await tx.auditLog.count({ where: { action: "TILL_OPEN" } })) === 1,
        );
        check(
          "seed refuses to run again while demo data is present",
          await rejects(() => seedDemoData(tx, { userId: admin.id }), "already present"),
        );

        // ---- Add practice records, including a bill that uses consumables ----
        const practiceCustomer = await tx.customer.create({ data: { name: "Practice Customer" } });
        await tx.item.create({
          data: { kind: "SERVICE", name: "Practice Service", unit: "service", salePricePaisa: 10_000 },
        });
        const saleResult = await createSale(tx, {
          cashierId: admin.id,
          customerId: practiceCustomer.id,
          items: [
            {
              itemId: seed1.ids.serviceHairStraightening,
              qtyMilli: 1_000,
              staffId: seed1.ids.staff,
              consumables: [
                { itemId: seed1.ids.consumableChemical, qtyMilli: 150_000 },
                { itemId: seed1.ids.consumableShampooRefill, qtyMilli: 50_000 },
              ],
            },
          ],
          discountPaisa: 0,
          payments: [{ mode: "CASH", amountPaisa: 250_000 }],
        });
        const chemAfterSale = await tx.item.findUniqueOrThrow({
          where: { id: seed1.ids.consumableChemical },
        });
        check(
          "practice sale records consumable use",
          saleResult.invoiceNo.startsWith("INV-") &&
            (await tx.sale.count()) === 1 &&
            chemAfterSale.stockQtyMilli === 450_000 &&
            (await tx.saleConsumable.count()) === 2,
        );

        // ---- Reset: clear everything, then seed fresh demo data ----
        const reset = await resetDemoData(tx, {
          userId: admin.id,
          backupName: "verify-test.db",
        });
        check(
          "reset summary includes the practice sale, customer and items",
          reset.cleared.sales === 1 &&
            reset.cleared.customers === 2 &&
            reset.cleared.items === 6 &&
            reset.cleared.purchases === 1,
          JSON.stringify(reset.cleared),
        );
        const resetItems = await tx.item.findMany({ select: { sku: true, stockQtyMilli: true, avgCostPaisa: true } });
        const resetStock = new Map(resetItems.map((i) => [i.sku, i]));
        check(
          "reset leaves only fresh demo data with stock restored",
          resetItems.length === 5 &&
            !resetItems.some((i) => i.sku === null) &&
            (await tx.customer.count()) === 1 &&
            (await tx.customer.findFirst())?.name === "Demo Customer" &&
            (await tx.vendor.count()) === 1 &&
            (await tx.staff.count()) === 1 &&
            (await tx.sale.count()) === 0 &&
            (await tx.saleConsumable.count()) === 0 &&
            (await tx.serviceConsumable.count()) === 2 &&
            (await tx.purchase.count()) === 1 &&
            resetStock.get("CON-HS")?.stockQtyMilli === 600_000 &&
            resetStock.get("CON-SS")?.stockQtyMilli === 1_000_000 &&
            resetStock.get("PRD-SH200")?.stockQtyMilli === 5_000,
          JSON.stringify({ count: resetItems.length, stock: [...resetStock.entries()] }),
        );
        check(
          "reset gives a fresh open till, purchase and voucher numbers",
          (await tx.tillSession.count({ where: { status: "OPEN" } })) === 1 &&
            (await tx.tillSession.findFirst())?.openingFloatPaisa === 200_000 &&
            (await tx.purchase.findFirst())?.purchaseNo === "PUR-2083-0001" &&
            (await tx.tillSession.findFirst())?.sessionNo === "TILL-2083-0001" &&
            (await tx.voucher.count()) === 2,
        );
        check(
          "reset keeps users, shop profile, system accounts and backup settings",
          (await tx.user.count()) === usersBefore &&
            (await tx.companyProfile.findUnique({ where: { id: 1 } }))?.name === companyBefore?.name &&
            (await tx.account.count({ where: { isSystem: false } })) === 0 &&
            (await tx.account.count({ where: { isSystem: true } })) === systemAccounts &&
            (await tx.backupConfig.findUnique({ where: { id: 1 } }))?.secondaryDir ===
              "Z:\\demo-reset-keep",
        );
        const resetAudit = await tx.auditLog.findFirst({ where: { action: "DEMO_RESET" } });
        check(
          "reset writes an audit row with the safety backup name",
          Boolean(
            resetAudit?.details?.includes("verify-test.db") &&
              resetAudit?.details?.includes("PUR-2083-0001") &&
              resetAudit?.details?.includes("TILL-2083-0001"),
          ),
          resetAudit?.details ?? "no audit row",
        );

        // ---- Clear again and confirm the app is empty and still has its base settings ----
        const clearedAgain = await clearPracticeData(tx, {
          userId: admin.id,
          backupName: "verify-test.db",
        });
        const finalCounts = await businessCounts(tx);
        check(
          "second clear removes the fresh demo data too",
          finalCounts.items === 0 &&
            finalCounts.customers === 0 &&
            finalCounts.vendors === 0 &&
            finalCounts.staff === 0 &&
            finalCounts.purchases === 0 &&
            finalCounts.tills === 0 &&
            finalCounts.vouchers === 0 &&
            finalCounts.serviceConsumables === 0 &&
            clearedAgain.items === 5 &&
            clearedAgain.purchases === 1 &&
            clearedAgain.tills === 1 &&
            clearedAgain.vouchers === 2,
          JSON.stringify(clearedAgain),
        );
        check(
          "after clear, base settings and system accounts remain and only the clear audit stays",
          (await tx.user.count()) === usersBefore &&
            (await tx.companyProfile.findUnique({ where: { id: 1 } }))?.name === companyBefore?.name &&
            (await tx.account.count()) === systemAccounts &&
            (await tx.backupConfig.findUnique({ where: { id: 1 } }))?.secondaryDir ===
              "Z:\\demo-reset-keep" &&
            (await tx.auditLog.count()) === 1 &&
            (await tx.auditLog.findFirst())?.action === "DEMO_CLEAR",
        );
        check(
          "seed works again after a clear",
          await (async () => {
            const again = await seedDemoData(tx, { userId: admin.id });
            return (
              again.items === 5 &&
              (await tx.item.count()) === 5 &&
              (await tx.tillSession.count({ where: { status: "OPEN" } })) === 1
            );
          })(),
        );

        throw new Rollback();
      },
      { timeout: 60_000 },
    );
  } catch (err) {
    if (!(err instanceof Rollback)) rollbackError = err;
  }
  if (rollbackError) throw rollbackError;

  section("Rollback checks");
  const after = {
    ...(await businessCounts(prisma)),
    users: await prisma.user.count(),
    company: await prisma.companyProfile.count(),
    backups: await prisma.backupConfig.count(),
  };
  check(
    "database is back at baseline after rollback",
    JSON.stringify(after) === JSON.stringify(baseline),
    `${JSON.stringify(baseline)} vs ${JSON.stringify(after)}`,
  );

  console.log(`\n${passed} checks passed, ${failures.length} failed.`);
  if (failures.length > 0) {
    console.error("Failures:");
    for (const f of failures) console.error(`  - ${f}`);
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
