// SKU/batch follow-up verification: expired sale block, batch stocktake and adjustments,
// purchase return from its own batch + claim reason, sales return conditions, SKU history,
// item batch/expiry rules, label barcode helper and the three new batch reports.
// Everything runs in one transaction that is rolled back.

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
import { createSalesReturn, createPurchaseReturn } from "../src/lib/returns-service";
import { createStocktake } from "../src/lib/stocktake-service";
import { reversePostedVoucher } from "../src/lib/reversal-service";
import { resolveItemSku, findItemIdBySku } from "../src/lib/sku";
import { code39Bars, cleanBarcodeValue } from "../src/lib/barcode";
import { previewBatchAllocations } from "../src/lib/batch-preview";
import { createBatch } from "../src/lib/batches";
import { buildReport, REPORT_DEFS } from "../src/lib/reports/builders";
import { resolvePeriod } from "../src/lib/reports/period";
import { nepalToday, formatAdDate } from "../src/lib/dates";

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
    skuHistory: await prisma.itemSkuHistory.count(),
    audits: await prisma.auditLog.count(),
  });
  const before = await countAll();

  try {
    await prisma.$transaction(async (tx) => {
      const admin = await tx.user.findUniqueOrThrow({ where: { username: "admin" } });
      const today = nepalToday();
      await openTill(tx, {
        openingFloatPaisa: 0,
        openingDenomsJson: null,
        sourceAccountId: null,
        userId: admin.id,
      });
      const vendor = await tx.vendor.create({ data: { name: "Followup Batch Vendor" } });
      const customer = await tx.customer.create({ data: { name: "Recall Customer", phone: "9800001234" } });

      const makeProduct = async (label: string, sku: string, salePrice = 50000) =>
        tx.item.create({
          data: {
            kind: "RETAIL_PRODUCT",
            name: label,
            sku,
            unit: "pcs",
            salePricePaisa: salePrice,
            purchasePricePaisa: 10000,
          },
        });

      section("Per-item batch/expiry rule and shelf life");
      const ruleSku = await resolveItemSku(tx, { kind: "RETAIL_PRODUCT", sku: "RULE-PRD" });
      const ruleProduct = await tx.item.create({
        data: {
          kind: "RETAIL_PRODUCT",
          name: "Rule Shampoo",
          sku: ruleSku,
          unit: "pcs",
          salePricePaisa: 30000,
          purchasePricePaisa: 10000,
          requireBatchExpiry: true,
          shelfLifeDays: 365,
          supplierItemCode: "SUP-RULE-1",
        },
      });
      check(
        "item stores batch/expiry rule, shelf life and supplier code",
        ruleProduct.requireBatchExpiry && ruleProduct.shelfLifeDays === 365 && ruleProduct.supplierItemCode === "SUP-RULE-1",
      );
      check(
        "purchase is blocked when a required batch/expiry is missing",
        await rejects(
          () =>
            createPurchase(tx, {
              vendorId: vendor.id,
              paymentMode: "CREDIT",
              adDate: today,
              userId: admin.id,
              lines: [{ itemId: ruleProduct.id, qtyMilli: 2000, unitCostPaisa: 10000 }],
            }),
          "requires a batch number and expiry date",
        ),
      );
      const rulePurchase = await createPurchase(tx, {
        vendorId: vendor.id,
        paymentMode: "CREDIT",
        adDate: today,
        userId: admin.id,
        lines: [
          {
            itemId: ruleProduct.id,
            qtyMilli: 2000,
            unitCostPaisa: 10000,
            batchNo: "RULE-B1",
            expiryDate: new Date(today.getTime() + 30 * DAY),
          },
        ],
      });
      const ruleLine = rulePurchase.purchase.lines[0];
      check(
        "purchase with batch/expiry succeeds and links PurchaseLine.batchId",
        ruleLine.batchId !== null && ruleLine.batchId !== undefined,
        JSON.stringify(ruleLine),
      );

      section("Expired batch sale block and batch preview");
      const expProduct = await makeProduct("Expired Product", "EXP-PRD", 30000);
      await createPurchase(tx, {
        vendorId: vendor.id,
        paymentMode: "CREDIT",
        adDate: today,
        userId: admin.id,
        lines: [
          {
            itemId: expProduct.id,
            qtyMilli: 2000,
            unitCostPaisa: 10000,
            batchNo: "OLD-EXP",
            expiryDate: new Date(today.getTime() - DAY),
          },
        ],
      });
      const expiredBatch = await tx.itemBatch.findFirstOrThrow({
        where: { itemId: expProduct.id, batchNo: "OLD-EXP" },
      });
      check(
        "sale that FIFO would fill from an expired batch is blocked",
        await rejects(
          () =>
            createSale(tx, {
              cashierId: admin.id,
              adDate: today,
              items: [{ itemId: expProduct.id, qtyMilli: 1000 }],
              discountPaisa: 0,
              payments: [{ mode: "CASH", amountPaisa: 30000 }],
            }),
          "expired",
        ),
      );
      check(
        "POS preview flags the expired batch quantity",
        (() => {
          const p = previewBatchAllocations(
            [
              {
                id: "b1",
                batchNo: "OLD-EXP",
                expiryDate: new Date(today.getTime() - DAY),
                remainingQtyMilli: 2000,
                expired: true,
              },
              {
                id: "b2",
                batchNo: "FRESH",
                expiryDate: new Date(today.getTime() + 10 * DAY),
                remainingQtyMilli: 3000,
                expired: false,
              },
            ],
            1000,
          );
          return p.expiredQtyMilli === 1000 && p.allocations[0].batchNo === "OLD-EXP";
        })(),
      );
      await adjustStock(tx, {
        itemId: expProduct.id,
        type: "EXPIRED",
        qtyMilli: 2000,
        adDate: today,
        userId: admin.id,
        batchId: expiredBatch.id,
      });
      await createPurchase(tx, {
        vendorId: vendor.id,
        paymentMode: "CREDIT",
        adDate: today,
        userId: admin.id,
        lines: [
          {
            itemId: expProduct.id,
            qtyMilli: 1000,
            unitCostPaisa: 10000,
            batchNo: "NEW-GOOD",
            expiryDate: new Date(today.getTime() + 30 * DAY),
          },
        ],
      });
      check(
        "sale works after the expired batch is written off",
        await (async () => {
          try {
            await createSale(tx, {
              cashierId: admin.id,
              adDate: today,
              items: [{ itemId: expProduct.id, qtyMilli: 1000 }],
              discountPaisa: 0,
              payments: [{ mode: "CASH", amountPaisa: 30000 }],
            });
            return true;
          } catch {
            return false;
          }
        })(),
      );
      check(
        "adjustment API is batch-aware and leaves other batches untouched",
        await (async () => {
          const p2 = await makeProduct("Adjust Batch Product", "ADJ-PRD", 20000);
          await createPurchase(tx, {
            vendorId: vendor.id,
            paymentMode: "CREDIT",
            adDate: today,
            userId: admin.id,
            lines: [
              {
                itemId: p2.id,
                qtyMilli: 2000,
                unitCostPaisa: 10000,
                batchNo: "ADJ-A",
                expiryDate: new Date(today.getTime() + 5 * DAY),
              },
              {
                itemId: p2.id,
                qtyMilli: 2000,
                unitCostPaisa: 10000,
                batchNo: "ADJ-B",
                expiryDate: new Date(today.getTime() + 40 * DAY),
              },
            ],
          });
          const batches = await tx.itemBatch.findMany({ where: { itemId: p2.id } });
          const a = batches.find((b) => b.batchNo === "ADJ-A")!;
          const b = batches.find((b) => b.batchNo === "ADJ-B")!;
          await adjustStock(tx, {
            itemId: p2.id,
            type: "WASTAGE",
            qtyMilli: 500,
            adDate: today,
            userId: admin.id,
            batchId: b.id,
          });
          const aAfter = await tx.itemBatch.findUniqueOrThrow({ where: { id: a.id } });
          const bAfter = await tx.itemBatch.findUniqueOrThrow({ where: { id: b.id } });
          return aAfter.remainingQtyMilli === 2000 && bAfter.remainingQtyMilli === 1500;
        })(),
      );

      section("Purchase return from its own batch and supplier claim reason");
      const retProduct = await makeProduct("Return Batch Product", "RET-PRD", 60000);
      const retPurchase = await createPurchase(tx, {
        vendorId: vendor.id,
        paymentMode: "CREDIT",
        adDate: today,
        userId: admin.id,
        lines: [
          {
            itemId: retProduct.id,
            qtyMilli: 4000,
            unitCostPaisa: 10000,
            batchNo: "RET-EARLY",
            expiryDate: new Date(today.getTime() + 2 * DAY),
          },
          {
            itemId: retProduct.id,
            qtyMilli: 6000,
            unitCostPaisa: 12000,
            batchNo: "RET-LATE",
            expiryDate: new Date(today.getTime() + 25 * DAY),
          },
        ],
      });
      const retEarly = await tx.itemBatch.findFirstOrThrow({ where: { itemId: retProduct.id, batchNo: "RET-EARLY" } });
      const retLate = await tx.itemBatch.findFirstOrThrow({ where: { itemId: retProduct.id, batchNo: "RET-LATE" } });
      const lateLine = retPurchase.purchase.lines.find((l) => l.batchNo === "RET-LATE")!;
      const pr = await createPurchaseReturn(tx, {
        purchaseId: retPurchase.purchase.id,
        lines: [{ purchaseLineId: lateLine.id, qtyMilli: 1000 }],
        claimReason: "Damaged in transit",
        adDate: today,
        userId: admin.id,
      });
      const prEarly = await tx.itemBatch.findUniqueOrThrow({ where: { id: retEarly.id } });
      const prLate = await tx.itemBatch.findUniqueOrThrow({ where: { id: retLate.id } });
      check(
        "purchase return takes the late line's own batch, not FIFO early batch",
        prEarly.remainingQtyMilli === 4000 && prLate.remainingQtyMilli === 5000,
        JSON.stringify({ early: prEarly.remainingQtyMilli, late: prLate.remainingQtyMilli }),
      );
      check("purchase return saves the supplier claim reason", pr.claimReason === "Damaged in transit");

      const shortProduct = await makeProduct("Short Batch Product", "SHORT-PRD", 20000);
      const shortPurchase = await createPurchase(tx, {
        vendorId: vendor.id,
        paymentMode: "CREDIT",
        adDate: today,
        userId: admin.id,
        lines: [
          {
            itemId: shortProduct.id,
            qtyMilli: 1000,
            unitCostPaisa: 10000,
            batchNo: "SHORT-B1",
            expiryDate: new Date(today.getTime() + 20 * DAY),
          },
        ],
      });
      await createSale(tx, {
        cashierId: admin.id,
        adDate: today,
        items: [{ itemId: shortProduct.id, qtyMilli: 500 }],
        discountPaisa: 0,
        payments: [{ mode: "CASH", amountPaisa: 10000 }],
      });
      check(
        "purchase return is blocked when its original batch has less remaining stock",
        await rejects(
          () =>
            createPurchaseReturn(tx, {
              purchaseId: shortPurchase.purchase.id,
              lines: [{ purchaseLineId: shortPurchase.purchase.lines[0].id, qtyMilli: 900 }],
              adDate: today,
              userId: admin.id,
            }),
          "has only",
        ),
      );

      section("Sales return condition: restock, hold aside or write off");
      const condProduct = await makeProduct("Condition Product", "COND-PRD", 40000);
      await createPurchase(tx, {
        vendorId: vendor.id,
        paymentMode: "CREDIT",
        adDate: today,
        userId: admin.id,
        lines: [
          {
            itemId: condProduct.id,
            qtyMilli: 3000,
            unitCostPaisa: 10000,
            batchNo: "COND-B1",
            expiryDate: new Date(today.getTime() + 20 * DAY),
          },
        ],
      });
      const condSale = await createSale(tx, {
        cashierId: admin.id,
        customerId: customer.id,
        adDate: today,
        items: [{ itemId: condProduct.id, qtyMilli: 3000 }],
        discountPaisa: 0,
        payments: [{ mode: "CASH", amountPaisa: 120000 }],
      });
      const condBatch = await tx.itemBatch.findFirstOrThrow({ where: { itemId: condProduct.id } });
      const condLine = condSale.items[0];
      const holdReturn = await createSalesReturn(tx, {
        saleId: condSale.id,
        lines: [{ saleItemId: condLine.id, qtyMilli: 1000 }],
        condition: "HOLD",
        refundMode: "CASH",
        adDate: today,
        userId: admin.id,
      });
      const afterHold = await tx.itemBatch.findUniqueOrThrow({ where: { id: condBatch.id } });
      const holdItem = await tx.item.findUniqueOrThrow({ where: { id: condProduct.id } });
      check(
        "hold-aside return refunds but does not add stock or batch quantity",
        holdReturn.condition === "HOLD" &&
          holdReturn.restockCostPaisa === 0 &&
          afterHold.remainingQtyMilli === 0 &&
          holdItem.stockQtyMilli === 0,
        JSON.stringify({ cond: holdReturn.condition, restock: holdReturn.restockCostPaisa, after: afterHold.remainingQtyMilli }),
      );
      const writeOffReturn = await createSalesReturn(tx, {
        saleId: condSale.id,
        lines: [{ saleItemId: condLine.id, qtyMilli: 1000 }],
        condition: "WRITE_OFF",
        refundMode: "CASH",
        adDate: today,
        userId: admin.id,
      });
      check(
        "write-off return also does not restock",
        writeOffReturn.condition === "WRITE_OFF" &&
          (await tx.itemBatch.findUniqueOrThrow({ where: { id: condBatch.id } })).remainingQtyMilli === 0,
      );
      const restockReturn = await createSalesReturn(tx, {
        saleId: condSale.id,
        lines: [{ saleItemId: condLine.id, qtyMilli: 1000 }],
        condition: "RESTOCK",
        refundMode: "CASH",
        adDate: today,
        userId: admin.id,
      });
      const afterRestock = await tx.itemBatch.findUniqueOrThrow({ where: { id: condBatch.id } });
      check(
        "restock return puts good stock back into the original batch",
        restockReturn.condition === "RESTOCK" &&
          restockReturn.restockCostPaisa > 0 &&
          afterRestock.remainingQtyMilli === 1000,
        `batch ${afterRestock.remainingQtyMilli}`,
      );

      section("Batch-aware stocktake and item-level compatibility");
      const stProduct = await makeProduct("Stocktake Batch Product", "ST-PRD", 30000);
      await createPurchase(tx, {
        vendorId: vendor.id,
        paymentMode: "CREDIT",
        adDate: today,
        userId: admin.id,
        lines: [{ itemId: stProduct.id, qtyMilli: 3000, unitCostPaisa: 10000 }],
      });
      const stBatch = (await createBatch(tx, {
        itemId: stProduct.id,
        batchNo: "ST-B1",
        expiryDate: new Date(today.getTime() + 30 * DAY),
        qtyMilli: 1000,
        userId: admin.id,
      }))!;
      const stTake = await createStocktake(tx, {
        lines: [
          { itemId: stProduct.id, batchId: stBatch.id, countedQtyMilli: 1500 },
          { itemId: stProduct.id, unbatchedOnly: true, countedQtyMilli: 1800 },
        ],
        adDate: today,
        userId: admin.id,
      });
      if (!stTake.voucher) throw new Error("Batch stocktake did not post a voucher.");
      const stBatchAfter = await tx.itemBatch.findUniqueOrThrow({ where: { id: stBatch.id } });
      const stItemAfter = await tx.item.findUniqueOrThrow({ where: { id: stProduct.id } });
      check(
        "stocktake counts one exact batch and unbatched stock separately",
        stBatchAfter.remainingQtyMilli === 1500 && stItemAfter.stockQtyMilli === 3300,
        JSON.stringify({ batch: stBatchAfter.remainingQtyMilli, stock: stItemAfter.stockQtyMilli }),
      );
      const stMovements = await tx.stockMovement.findMany({
        where: { sourceType: "STOCKTAKE", sourceId: stTake.stocktake.id, itemId: stProduct.id },
        include: { batchMovements: true },
        orderBy: { qtyMilli: "asc" },
      });
      check(
        "batch stocktake links the batch and leaves a separate unbatched movement",
        stMovements.length === 2 &&
          stMovements.some((m) => m.qtyMilli === -200 && m.batchMovements.length === 0) &&
          stMovements.some((m) => m.qtyMilli === 500 && m.batchMovements.length === 1 && m.batchMovements[0].batchId === stBatch.id),
        JSON.stringify(stMovements.map((m) => ({ qty: m.qtyMilli, links: m.batchMovements.length }))),
      );
      await reversePostedVoucher(tx, { voucherId: stTake.voucher.id, userId: admin.id, adDate: today });
      const stBatchRev = await tx.itemBatch.findUniqueOrThrow({ where: { id: stBatch.id } });
      const stItemRev = await tx.item.findUniqueOrThrow({ where: { id: stProduct.id } });
      check(
        "reversing a batch stocktake restores the batch count and stock",
        stBatchRev.remainingQtyMilli === 1000 && stItemRev.stockQtyMilli === 3000,
        JSON.stringify({ batch: stBatchRev.remainingQtyMilli, stock: stItemRev.stockQtyMilli }),
      );

      section("SKU history and old-code search");
      const histSku = await resolveItemSku(tx, { kind: "RETAIL_PRODUCT", sku: "HIST-OLD-1" });
      const histItem = await tx.item.create({
        data: { kind: "RETAIL_PRODUCT", name: "History Product", sku: histSku, unit: "pcs", salePricePaisa: 100 },
      });
      const newSku = await resolveItemSku(tx, { kind: "RETAIL_PRODUCT", sku: "HIST-NEW-1", currentSku: histSku, itemId: histItem.id });
      await tx.item.update({ where: { id: histItem.id }, data: { sku: newSku } });
      await tx.itemSkuHistory.create({ data: { itemId: histItem.id, sku: histSku, changedById: admin.id } });
      check("old SKU still finds its item", (await findItemIdBySku(tx, "hist-old-1")) === histItem.id);
      check(
        "another item cannot reuse an old SKU",
        await rejects(() => resolveItemSku(tx, { kind: "RETAIL_PRODUCT", sku: "HIST-OLD-1" }), "already used"),
      );
      check(
        "the same item may return to its own old SKU",
        (await resolveItemSku(tx, { kind: "RETAIL_PRODUCT", sku: "HIST-OLD-1", currentSku: newSku, itemId: histItem.id })) === "HIST-OLD-1",
      );

      section("Barcode helper");
      const bars = code39Bars("PRD-001");
      check(
        "Code 39 barcode renders bars and keeps the code text",
        bars.bars.length > 10 && bars.width > 40 && bars.text === "PRD-001",
      );
      check(
        "barcode sanitises unsupported characters",
        cleanBarcodeValue("prd_01") === "PRD-01",
      );

      section("Batch reports and registry");
      check("registry has 18 reports including 3 batch reports", REPORT_DEFS.length === 18 && ["expiry-worklist", "batch-trace", "batch-profit"].every((s) => REPORT_DEFS.some((d) => d.slug === s)));
      const expReportProduct = await makeProduct("Expired Report Product", "EXP-RPT", 10000);
      await createPurchase(tx, {
        vendorId: vendor.id,
        paymentMode: "CREDIT",
        adDate: today,
        userId: admin.id,
        lines: [{ itemId: expReportProduct.id, qtyMilli: 1000, unitCostPaisa: 5000, batchNo: "REPORT-EXP", expiryDate: new Date(today.getTime() - 2 * DAY) }],
      });
      const period = resolvePeriod({ from: "2020-01-01", to: formatAdDate(new Date(today.getTime() + 365 * DAY)) });
      const expiryDoc = await buildReport(tx, "expiry-worklist", period);
      const expiryText = JSON.stringify(expiryDoc);
      check(
        "expiry worklist shows unbatched stock, expired batch and item values",
        expiryText.includes("Unbatched stock") &&
          expiryText.includes("Stocktake Batch Product") &&
          expiryText.includes("REPORT-EXP") &&
          expiryText.includes("Expired"),
      );
      const traceDoc = await buildReport(tx, "batch-trace", period);
      const traceText = JSON.stringify(traceDoc);
      check(
        "batch trace shows purchase, customer sale, return condition, claim reason and reversal",
        traceText.includes("Followup Batch Vendor") &&
          traceText.includes("Recall Customer") &&
          traceText.includes("Sales return") &&
          traceText.includes("condition RESTOCK") &&
          traceText.includes("claim: Damaged in transit") &&
          traceText.includes("Reversal of"),
      );
      const profitDoc = await buildReport(tx, "batch-profit", period);
      const profitText = JSON.stringify(profitDoc);
      check(
        "batch profit report shows sales, margin, write-off and remaining value per batch",
        profitText.includes("Batch Profit & Expiry Loss") &&
          profitText.includes("Gross margin") &&
          profitText.includes("Write-off value") &&
          profitText.includes("Remaining value") &&
          profitText.includes("RET-LATE") &&
          profitText.includes("COND-B1"),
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
