// SKU and batch/expiry tracking verification.
// Checks SKU normalisation, auto-generation, case-insensitive uniqueness, CSV import and
// backfill; stock movement to batch links; FIFO sale and return restoration; targeted
// batch write-off; purchase return, stocktake and opening batch restoration on reversal.
// Everything runs inside one transaction that is rolled back.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { prisma, ensureWal } from "../src/lib/db";
import { openTill } from "../src/lib/till-service";
import { createSale } from "../src/lib/sales-service";
import { createPurchase, adjustStock } from "../src/lib/purchases-service";
import { postOpeningBalances } from "../src/lib/opening-service";
import { createSalesReturn, createPurchaseReturn } from "../src/lib/returns-service";
import { createStocktake } from "../src/lib/stocktake-service";
import { reversePostedVoucher } from "../src/lib/reversal-service";
import { importItemsCsv } from "../src/lib/setup-service";
import {
  backfillItemSkus,
  generateSku,
  normalizeSku,
  resolveItemSku,
} from "../src/lib/sku";
import { createBatch } from "../src/lib/batches";
import { nepalToday } from "../src/lib/dates";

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

async function rejects(fn: () => Promise<unknown>, text: string): Promise<boolean> {
  try {
    await fn();
    return false;
  } catch (err) {
    return err instanceof Error && err.message.toLowerCase().includes(text.toLowerCase());
  }
}

class Rollback extends Error {}

const DAY = 86_400_000;

async function main() {
  await ensureWal();
  const countAll = async () => ({
    items: await prisma.item.count(),
    purchases: await prisma.purchase.count(),
    sales: await prisma.sale.count(),
    salesReturns: await prisma.salesReturn.count(),
    purchaseReturns: await prisma.purchaseReturn.count(),
    stocktakes: await prisma.stocktake.count(),
    adjustments: await prisma.stockAdjustment.count(),
    vouchers: await prisma.voucher.count(),
    movements: await prisma.stockMovement.count(),
    batchMovements: await prisma.stockBatchMovement.count(),
    batches: await prisma.itemBatch.count(),
    audits: await prisma.auditLog.count(),
  });
  const before = await countAll();

  section("SKU normalisation and helpers");
  check("normalizeSku trims, upper-cases and turns spaces into dashes", normalizeSku("  prd 01 ") === "PRD-01");
  check("normalizeSku returns null for a blank value", normalizeSku("   ") === null);
  check(
    "normalizeSku rejects unsupported characters",
    await rejects(async () => normalizeSku("BAD@SKU"), "letters, numbers"),
  );

  try {
    await prisma.$transaction(async (tx) => {
      const admin = await tx.user.findUniqueOrThrow({ where: { username: "admin" } });
      const today = nepalToday();

      section("SKU generation, case-insensitive uniqueness, CSV import and backfill");
      const serviceSku = await generateSku(tx, "SERVICE");
      await tx.item.create({
        data: {
          kind: "SERVICE",
          name: "SKU Test Service",
          sku: serviceSku,
          unit: "service",
          salePricePaisa: 10000,
        },
      });
      check("service SKU uses SRV-####", /^SRV-\d{4}$/.test(serviceSku), serviceSku);
      const nextProductSku = await generateSku(tx, "RETAIL_PRODUCT");
      check("product SKU uses PRD-####", /^PRD-\d{4}$/.test(nextProductSku), nextProductSku);
      const consumableSku = await generateSku(tx, "SALON_CONSUMABLE");
      check("consumable SKU uses CON-####", /^CON-\d{4}$/.test(consumableSku), consumableSku);

      const productSku = await resolveItemSku(tx, { kind: "RETAIL_PRODUCT", sku: "  sku test 01 " });
      const product = await tx.item.create({
        data: {
          kind: "RETAIL_PRODUCT",
          name: "SKU Test Product",
          sku: productSku,
          unit: "pcs",
          salePricePaisa: 30000,
          purchasePricePaisa: 10000,
        },
      });
      check("explicit SKU is saved in upper case with dashes", productSku === "SKU-TEST-01", productSku);
      check(
        "same SKU in another case is rejected",
        await rejects(
          () => resolveItemSku(tx, { kind: "RETAIL_PRODUCT", sku: "sku-test-01" }),
          "already used",
        ),
      );
      check(
        "blank SKU on edit keeps the current SKU",
        (await resolveItemSku(tx, {
          kind: "RETAIL_PRODUCT",
          sku: "",
          currentSku: productSku,
          itemId: product.id,
        })) === productSku,
      );
      const secondServiceSku = await generateSku(tx, "SERVICE");
      check(
        "auto SKU advances past the highest existing number",
        secondServiceSku !== serviceSku && /^SRV-\d{4}$/.test(secondServiceSku) && secondServiceSku > serviceSku,
        `${serviceSku} -> ${secondServiceSku}`,
      );

      const csv = [
        "kind,name,unit,saleprice,purchaseprice,sku,barcode,reorderlevel,notes",
        "Retail Product,CSV Auto Soap,pcs,100,80,,,,",
        "Retail Product,CSV Lower Soap,pcs,100,80,prd-csv-1,,,",
        "Retail Product,CSV Duplicate Soap,pcs,100,80,PRD-CSV-1,,,",
      ].join("\n");
      const csvResult = await importItemsCsv(tx, csv, admin.id);
      const csvAuto = await tx.item.findFirstOrThrow({ where: { name: "CSV Auto Soap" } });
      const csvLower = await tx.item.findFirstOrThrow({ where: { name: "CSV Lower Soap" } });
      check(
        "CSV import creates blank-SKU item with an auto code",
        csvResult.created === 2 &&
          csvResult.skipped === 1 &&
          /^PRD-\d{4}$/.test(csvAuto.sku ?? ""),
        `${JSON.stringify(csvResult)} ${csvAuto.sku}`,
      );
      check(
        "CSV import normalises SKU and skips a case-insensitive duplicate",
        csvLower.sku === "PRD-CSV-1" &&
          (await tx.item.findFirst({ where: { name: "CSV Duplicate Soap" } })) === null,
      );

      const missing = await tx.item.create({
        data: {
          kind: "SALON_CONSUMABLE",
          name: "SKU Missing",
          unit: "ml",
          salePricePaisa: 0,
          purchasePricePaisa: 100,
        },
      });
      const lower = await tx.item.create({
        data: {
          kind: "RETAIL_PRODUCT",
          name: "SKU Lower",
          sku: "sku-lower-9",
          unit: "pcs",
          salePricePaisa: 100,
          purchasePricePaisa: 50,
        },
      });
      const backfill = await backfillItemSkus(tx, { userId: admin.id });
      const missingAfter = await tx.item.findUniqueOrThrow({ where: { id: missing.id } });
      const lowerAfter = await tx.item.findUniqueOrThrow({ where: { id: lower.id } });
      check(
        "backfill assigns missing SKU and normalises lower-case SKU",
        missingAfter.sku !== null &&
          /^CON-\d{4}$/.test(missingAfter.sku ?? "") &&
          lowerAfter.sku === "SKU-LOWER-9" &&
          backfill.assigned >= 1 &&
          backfill.normalized >= 1,
        JSON.stringify(backfill),
      );
      const backfillAgain = await backfillItemSkus(tx, { userId: admin.id });
      check(
        "SKU backfill is safe to run again",
        backfillAgain.assigned === 0 && backfillAgain.normalized === 0,
        JSON.stringify(backfillAgain),
      );
      check(
        "SKU backfill writes an audit row",
        (await tx.auditLog.count({ where: { action: "SKU_BACKFILL" } })) === 1,
      );

      // ------------------------------------------------------------------
      section("Batch links, FIFO sale, returns and reversals");
      // ------------------------------------------------------------------
      await openTill(tx, {
        openingFloatPaisa: 0,
        openingDenomsJson: null,
        sourceAccountId: null,
        userId: admin.id,
      });
      const vendor = await tx.vendor.create({ data: { name: "SKU Batch Vendor" } });
      const earlyExpiry = new Date(today.getTime() + 2 * DAY);
      const lateExpiry = new Date(today.getTime() + 20 * DAY);
      const purchase = await createPurchase(tx, {
        vendorId: vendor.id,
        paymentMode: "CREDIT",
        adDate: today,
        userId: admin.id,
        lines: [
          {
            itemId: product.id,
            qtyMilli: 4000,
            unitCostPaisa: 10000,
            batchNo: "EARLY",
            expiryDate: earlyExpiry,
          },
          {
            itemId: product.id,
            qtyMilli: 6000,
            unitCostPaisa: 12000,
            batchNo: "LATE",
            expiryDate: lateExpiry,
          },
        ],
      });
      const batches = await tx.itemBatch.findMany({
        where: { itemId: product.id },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      const early = batches.find((b) => b.batchNo === "EARLY")!;
      const late = batches.find((b) => b.batchNo === "LATE")!;
      const purchaseMoves = await tx.stockMovement.findMany({
        where: { voucherId: purchase.voucher.id, itemId: product.id, type: "PURCHASE" },
      });
      const purchaseLinks = await tx.stockBatchMovement.findMany({
        where: { stockMovementId: { in: purchaseMoves.map((m) => m.id) } },
      });
      check(
        "purchase creates batches and links each batch to its stock movement",
        batches.length === 2 &&
          early.remainingQtyMilli === 4000 &&
          late.remainingQtyMilli === 6000 &&
          purchaseMoves.length === 2 &&
          purchaseLinks.length === 2 &&
          purchaseLinks.find((l) => l.batchId === early.id)?.qtyMilli === 4000 &&
          purchaseLinks.find((l) => l.batchId === late.id)?.qtyMilli === 6000,
        JSON.stringify({ batches: batches.length, purchaseLinks }),
      );

      const sale = await createSale(tx, {
        cashierId: admin.id,
        adDate: today,
        items: [{ itemId: product.id, qtyMilli: 3000 }],
        discountPaisa: 0,
        payments: [{ mode: "CASH", amountPaisa: 90000 }],
      });
      const saleLine = sale.items.find((i) => i.itemId === product.id)!;
      const saleMove = await tx.stockMovement.findFirstOrThrow({
        where: { voucherId: sale.voucher.id, itemId: product.id, type: "SALE" },
      });
      const saleLinks = await tx.stockBatchMovement.findMany({ where: { stockMovementId: saleMove.id } });
      const earlyAfterSale = await tx.itemBatch.findUniqueOrThrow({ where: { id: early.id } });
      const lateAfterSale = await tx.itemBatch.findUniqueOrThrow({ where: { id: late.id } });
      check(
        "sale consumes the earliest expiry batch and records the link",
        earlyAfterSale.remainingQtyMilli === 1000 &&
          lateAfterSale.remainingQtyMilli === 6000 &&
          saleLinks.length === 1 &&
          saleLinks[0].batchId === early.id &&
          saleLinks[0].qtyMilli === -3000,
        JSON.stringify(saleLinks),
      );

      const return1 = await createSalesReturn(tx, {
        saleId: sale.id,
        lines: [{ saleItemId: saleLine.id, qtyMilli: 1000 }],
        refundMode: "CASH",
        adDate: today,
        userId: admin.id,
      });
      const return1Move = await tx.stockMovement.findFirstOrThrow({
        where: { voucherId: return1.voucherId, itemId: product.id, type: "SALES_RETURN" },
      });
      const return1Links = await tx.stockBatchMovement.findMany({
        where: { stockMovementId: return1Move.id },
      });
      check(
        "sales return restores the batch the sale consumed",
        (await tx.itemBatch.findUniqueOrThrow({ where: { id: early.id } })).remainingQtyMilli === 2000 &&
          return1Links.length === 1 &&
          return1Links[0].batchId === early.id &&
          return1Links[0].qtyMilli === 1000,
        JSON.stringify(return1Links),
      );

      const return2 = await createSalesReturn(tx, {
        saleId: sale.id,
        lines: [{ saleItemId: saleLine.id, qtyMilli: 2000 }],
        refundMode: "CASH",
        adDate: today,
        userId: admin.id,
      });
      check(
        "second partial return restores only the remaining sold quantity",
        (await tx.itemBatch.findUniqueOrThrow({ where: { id: early.id } })).remainingQtyMilli === 4000 &&
          return2.restoredConsumables.length === 0,
      );

      await reversePostedVoucher(tx, { voucherId: return2.voucherId, userId: admin.id, adDate: today });
      await reversePostedVoucher(tx, { voucherId: return1.voucherId, userId: admin.id, adDate: today });
      check(
        "reversing sales returns removes the restored batch quantity",
        (await tx.itemBatch.findUniqueOrThrow({ where: { id: early.id } })).remainingQtyMilli === 1000,
      );

      const reversedSale = await reversePostedVoucher(tx, {
        voucherId: sale.voucher.id,
        userId: admin.id,
        adDate: today,
      });
      const revSaleMove = await tx.stockMovement.findFirstOrThrow({
        where: { voucherId: reversedSale.reversal.id, itemId: product.id, type: "REVERSAL" },
      });
      const revSaleLinks = await tx.stockBatchMovement.findMany({
        where: { stockMovementId: revSaleMove.id },
      });
      check(
        "reversing a sale restores the sold batch quantity",
        (await tx.itemBatch.findUniqueOrThrow({ where: { id: early.id } })).remainingQtyMilli === 4000 &&
          (await tx.itemBatch.findUniqueOrThrow({ where: { id: late.id } })).remainingQtyMilli === 6000 &&
          revSaleLinks.length === 1 &&
          revSaleLinks[0].batchId === early.id &&
          revSaleLinks[0].qtyMilli === 3000,
        JSON.stringify(revSaleLinks),
      );

      // ------------------------------------------------------------------
      section("Purchase return, targeted write-off, receipt checks and reversals");
      // ------------------------------------------------------------------
      const earlyLine = purchase.purchase.lines.find((l) => l.batchNo === "EARLY")!;
      const purchaseReturn = await createPurchaseReturn(tx, {
        purchaseId: purchase.purchase.id,
        lines: [{ purchaseLineId: earlyLine.id, qtyMilli: 4000 }],
        note: "Batch return",
        adDate: today,
        userId: admin.id,
      });
      const prMove = await tx.stockMovement.findFirstOrThrow({
        where: { voucherId: purchaseReturn.voucherId, itemId: product.id, type: "PURCHASE_RETURN" },
      });
      const prLinks = await tx.stockBatchMovement.findMany({ where: { stockMovementId: prMove.id } });
      check(
        "purchase return consumes FIFO batch and records which batch left",
        (await tx.itemBatch.findUniqueOrThrow({ where: { id: early.id } })).remainingQtyMilli === 0 &&
          (await tx.itemBatch.findUniqueOrThrow({ where: { id: late.id } })).remainingQtyMilli === 6000 &&
          prLinks.length === 1 &&
          prLinks[0].batchId === early.id &&
          prLinks[0].qtyMilli === -4000,
        JSON.stringify(prLinks),
      );
      await reversePostedVoucher(tx, { voucherId: purchaseReturn.voucherId, userId: admin.id, adDate: today });
      check(
        "reversing a purchase return restores the same batch",
        (await tx.itemBatch.findUniqueOrThrow({ where: { id: early.id } })).remainingQtyMilli === 4000 &&
          (await tx.itemBatch.findUniqueOrThrow({ where: { id: late.id } })).remainingQtyMilli === 6000,
      );

      const expiryWriteOff = await adjustStock(tx, {
        itemId: product.id,
        type: "EXPIRED",
        qtyMilli: 1000,
        note: "Write off LATE batch only",
        adDate: today,
        userId: admin.id,
        batchId: late.id,
      });
      const adjMove = await tx.stockMovement.findFirstOrThrow({
        where: { voucherId: expiryWriteOff.voucher.id, itemId: product.id, type: "STOCK_ADJUSTMENT" },
      });
      const adjLinks = await tx.stockBatchMovement.findMany({ where: { stockMovementId: adjMove.id } });
      check(
        "targeted batch write-off takes the chosen batch, not the earliest expiry batch",
        (await tx.itemBatch.findUniqueOrThrow({ where: { id: early.id } })).remainingQtyMilli === 4000 &&
          (await tx.itemBatch.findUniqueOrThrow({ where: { id: late.id } })).remainingQtyMilli === 5000 &&
          adjLinks.length === 1 &&
          adjLinks[0].batchId === late.id &&
          adjLinks[0].qtyMilli === -1000,
        JSON.stringify(adjLinks),
      );
      check(
        "targeted batch write-off rejects a quantity above the chosen batch remaining",
        await rejects(
          () =>
            adjustStock(tx, {
              itemId: product.id,
              type: "EXPIRED",
              qtyMilli: 6000,
              adDate: today,
              userId: admin.id,
              batchId: late.id,
            }),
          "remaining quantity",
        ),
      );
      const reversedWriteOff = await reversePostedVoucher(tx, {
        voucherId: expiryWriteOff.voucher.id,
        userId: admin.id,
        adDate: today,
      });
      const revAdjMove = await tx.stockMovement.findFirstOrThrow({
        where: { voucherId: reversedWriteOff.reversal.id, itemId: product.id, type: "REVERSAL" },
      });
      const revAdjLinks = await tx.stockBatchMovement.findMany({
        where: { stockMovementId: revAdjMove.id },
      });
      check(
        "reversing the targeted write-off restores the chosen batch",
        (await tx.itemBatch.findUniqueOrThrow({ where: { id: late.id } })).remainingQtyMilli === 6000 &&
          revAdjLinks.length === 1 &&
          revAdjLinks[0].batchId === late.id &&
          revAdjLinks[0].qtyMilli === 1000,
        JSON.stringify(revAdjLinks),
      );

      const reversedPurchase = await reversePostedVoucher(tx, {
        voucherId: purchase.voucher.id,
        userId: admin.id,
        adDate: today,
      });
      const revPurchaseMoves = await tx.stockMovement.findMany({
        where: { voucherId: reversedPurchase.reversal.id, itemId: product.id, type: "REVERSAL" },
      });
      const revPurchaseLinks = await tx.stockBatchMovement.findMany({
        where: { stockMovementId: { in: revPurchaseMoves.map((m) => m.id) } },
      });
      check(
        "reversing a purchase removes both purchase batches and keeps batch links",
        (await tx.itemBatch.findUniqueOrThrow({ where: { id: early.id } })).remainingQtyMilli === 0 &&
          (await tx.itemBatch.findUniqueOrThrow({ where: { id: late.id } })).remainingQtyMilli === 0 &&
          (await tx.item.findUniqueOrThrow({ where: { id: product.id } })).stockQtyMilli === 0 &&
          revPurchaseLinks.reduce((s, l) => s + l.qtyMilli, 0) === -10000,
        JSON.stringify(revPurchaseLinks),
      );

      // ------------------------------------------------------------------
      section("Opening stock batches and stocktake reversal");
      // ------------------------------------------------------------------
      const openSku = await generateSku(tx, "RETAIL_PRODUCT");
      const openProduct = await tx.item.create({
        data: {
          kind: "RETAIL_PRODUCT",
          name: "Batch Opening Product",
          sku: openSku,
          unit: "pcs",
          salePricePaisa: 0,
          purchasePricePaisa: 0,
        },
      });
      const plainSku = await generateSku(tx, "RETAIL_PRODUCT");
      const plainProduct = await tx.item.create({
        data: {
          kind: "RETAIL_PRODUCT",
          name: "Plain Opening Product",
          sku: plainSku,
          unit: "pcs",
          salePricePaisa: 0,
          purchasePricePaisa: 0,
        },
      });
      const openingDate = new Date(today.getTime() - DAY);
      const opening = await postOpeningBalances(tx, {
        customerDues: [],
        vendorPayables: [],
        stockItems: [
          {
            itemId: openProduct.id,
            qtyMilli: 5000,
            unitCostPaisa: 2000,
            batchNo: "OPEN-B1",
            expiryDate: earlyExpiry,
          },
          { itemId: plainProduct.id, qtyMilli: 2000, unitCostPaisa: 1000 },
        ],
        adDate: openingDate,
        userId: admin.id,
      });
      const openBatch = await tx.itemBatch.findFirstOrThrow({
        where: { itemId: openProduct.id, batchNo: "OPEN-B1" },
      });
      const openingMove = await tx.stockMovement.findFirstOrThrow({
        where: { voucherId: opening.voucher.id, itemId: openProduct.id, type: "OPENING" },
      });
      const openingLinks = await tx.stockBatchMovement.findMany({
        where: { stockMovementId: openingMove.id },
      });
      check(
        "opening stock with batch and expiry creates a linked batch with BS expiry snapshot",
        openBatch.remainingQtyMilli === 5000 &&
          openBatch.expiryBsDate !== null &&
          openingLinks.length === 1 &&
          openingLinks[0].batchId === openBatch.id &&
          openingLinks[0].qtyMilli === 5000,
        JSON.stringify({ openBatch, openingLinks }),
      );
      check(
        "opening stock without batch fields still works and creates no batch",
        (await tx.itemBatch.count({ where: { itemId: plainProduct.id } })) === 0 &&
          (await tx.item.findUniqueOrThrow({ where: { id: plainProduct.id } })).stockQtyMilli === 2000,
      );

      const stocktake = await createStocktake(tx, {
        lines: [{ itemId: openProduct.id, countedQtyMilli: 4000 }],
        adDate: today,
        userId: admin.id,
      });
      if (!stocktake.voucher) throw new Error("Stocktake voucher was not posted.");
      const stocktakeMove = await tx.stockMovement.findFirstOrThrow({
        where: { voucherId: stocktake.voucher.id, itemId: openProduct.id, type: "STOCKTAKE" },
      });
      const stocktakeLinks = await tx.stockBatchMovement.findMany({
        where: { stockMovementId: stocktakeMove.id },
      });
      check(
        "stocktake shortage consumes FIFO batch with a link",
        (await tx.itemBatch.findUniqueOrThrow({ where: { id: openBatch.id } })).remainingQtyMilli === 4000 &&
          stocktakeLinks.length === 1 &&
          stocktakeLinks[0].qtyMilli === -1000,
        JSON.stringify(stocktakeLinks),
      );
      await reversePostedVoucher(tx, { voucherId: stocktake.voucher.id, userId: admin.id, adDate: today });
      check(
        "reversing stocktake shortage restores the batch",
        (await tx.itemBatch.findUniqueOrThrow({ where: { id: openBatch.id } })).remainingQtyMilli === 5000,
      );

      const reversedOpening = await reversePostedVoucher(tx, {
        voucherId: opening.voucher.id,
        userId: admin.id,
        adDate: today,
      });
      const revOpenMove = await tx.stockMovement.findFirstOrThrow({
        where: { voucherId: reversedOpening.reversal.id, itemId: openProduct.id, type: "REVERSAL" },
      });
      const revOpenLinks = await tx.stockBatchMovement.findMany({
        where: { stockMovementId: revOpenMove.id },
      });
      check(
        "reversing opening stock removes its batch and leaves plain opening stock at zero",
        (await tx.itemBatch.findUniqueOrThrow({ where: { id: openBatch.id } })).remainingQtyMilli === 0 &&
          (await tx.item.findUniqueOrThrow({ where: { id: openProduct.id } })).stockQtyMilli === 0 &&
          (await tx.item.findUniqueOrThrow({ where: { id: plainProduct.id } })).stockQtyMilli === 0 &&
          revOpenLinks.length === 1 &&
          revOpenLinks[0].batchId === openBatch.id &&
          revOpenLinks[0].qtyMilli === -5000,
        JSON.stringify(revOpenLinks),
      );

      const manual = await createBatch(tx, {
        itemId: openProduct.id,
        batchNo: "MANUAL",
        qtyMilli: 1000,
        userId: admin.id,
      });
      check(
        "createBatch without a stock movement still works",
        manual !== null && manual.remainingQtyMilli === 1000 && manual.batchNo === "MANUAL",
      );

      throw new Rollback();
    });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }

  section("Rollback check");
  const after = await countAll();
  check(
    "database is back at baseline after rollback",
    JSON.stringify(after) === JSON.stringify(before),
    `${JSON.stringify(before)} vs ${JSON.stringify(after)}`,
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
