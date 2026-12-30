// Stock ledger foundation verification.
// Checks the shared stock update function, item book value and WAC, every movement type
// (opening, purchase, sale, adjustment, stocktake, returns, reversals), cutover opening
// entries, and the Stock Ledger report columns, values and Inventory 1200/1210 tie.
// Everything runs inside one transaction that is rolled back.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { prisma, ensureWal } from "../src/lib/db";
import { CODES } from "../src/lib/coa";
import { openTill } from "../src/lib/till-service";
import { createSale } from "../src/lib/sales-service";
import { createPurchase, adjustStock } from "../src/lib/purchases-service";
import { postOpeningBalances } from "../src/lib/opening-service";
import { createSalesReturn, createPurchaseReturn } from "../src/lib/returns-service";
import { createStocktake } from "../src/lib/stocktake-service";
import { reversePostedVoucher } from "../src/lib/reversal-service";
import {
  applyStockMovement,
  nextStockState,
  postStockLedgerOpeningEntries,
  stockOutValuePaisa,
  stockStateOf,
} from "../src/lib/stock-ledger";
import { formatAdDate, nepalToday } from "../src/lib/dates";
import { resolvePeriod } from "../src/lib/reports/period";
import { buildReport } from "../src/lib/reports/builders";
import { documentToCsv } from "../src/lib/reports/csv";
import { documentToPdf } from "../src/lib/reports/pdf";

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

class Rollback extends Error {}

const REPORT_COLUMNS = [
  "Product SKU & Name",
  "Unit Cost",
  "Opening Qty",
  "Opening Value",
  "Received Qty",
  "Received Value",
  "Delivered Qty",
  "Delivered Value",
  "Damaged Qty",
  "Closing Qty",
  "WAC Rate",
  "Closing Value (NPR)",
];

async function main() {
  section("Pure stock ledger helpers");
  const base = { stockQtyMilli: 3000, stockValuePaisa: 100000, avgCostPaisa: 33333 };
  check("stockStateOf keeps a stored book value", stockStateOf(base).stockValuePaisa === 100000);
  check(
    "stockStateOf falls back to qty x WAC for an old row without value",
    stockStateOf({ stockQtyMilli: 3000, stockValuePaisa: 0, avgCostPaisa: 10000 }).stockValuePaisa === 30000,
  );
  check("stockOutValuePaisa values a partial issue at WAC", stockOutValuePaisa(base, 1000) === 33333);
  check(
    "stockOutValuePaisa clears the exact book value on a full issue (no residual paisa)",
    stockOutValuePaisa(base, 3000) === 100000,
  );
  const afterIn = nextStockState({ stockQtyMilli: 0, stockValuePaisa: 0, avgCostPaisa: 0 }, 5000, 60000);
  check(
    "nextStockState sets qty, value and WAC on receipt",
    afterIn.stockQtyMilli === 5000 && afterIn.stockValuePaisa === 60000 && afterIn.avgCostPaisa === 12000,
  );
  const afterOut = nextStockState(afterIn, -5000, 60000);
  check(
    "nextStockState clears value and WAC when stock reaches zero",
    afterOut.stockQtyMilli === 0 && afterOut.stockValuePaisa === 0 && afterOut.avgCostPaisa === 0,
  );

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
    audits: await prisma.auditLog.count(),
  });
  const before = await countAll();

  try {
    await prisma.$transaction(async (tx) => {
      const admin = await tx.user.findUniqueOrThrow({ where: { username: "admin" } });
      const byCode = new Map((await tx.account.findMany()).map((a) => [a.code, a.id]));
      const acc = (code: string) => byCode.get(code)!;
      const today = nepalToday();
      const openingDate = new Date(today.getTime() - 86_400_000);
      const sku = `STL-${Date.now().toString(36).toUpperCase()}`;

      const vendor = await tx.vendor.create({ data: { name: "Ledger Test Vendor" } });
      const product = await tx.item.create({
        data: {
          kind: "RETAIL_PRODUCT",
          name: "Ledger Test Shampoo",
          sku,
          unit: "pcs",
          salePricePaisa: 30000,
          purchasePricePaisa: 10000,
        },
      });
      const consumable = await tx.item.create({
        data: {
          kind: "SALON_CONSUMABLE",
          name: "Ledger Test Colour",
          unit: "ml",
          salePricePaisa: 0,
          purchasePricePaisa: 200,
        },
      });
      const service = await tx.item.create({
        data: { kind: "SERVICE", name: "Ledger Test Cut", unit: "service", salePricePaisa: 20000 },
      });
      let serviceRejected = false;
      try {
        await applyStockMovement(tx, {
          itemId: service.id,
          type: "STOCK_ADJUSTMENT",
          category: "RECEIVED",
          qtyMilli: 1000,
          valuePaisa: 1000,
          adDate: today,
          userId: admin.id,
        });
      } catch (err) {
        serviceRejected = err instanceof Error && err.message.includes("service");
      }
      check("applyStockMovement rejects a service item", serviceRejected);

      const till = await openTill(tx, {
        openingFloatPaisa: 100000,
        openingDenomsJson: null,
        sourceAccountId: acc(CODES.PETTY_CASH),
        userId: admin.id,
      });
      const productRow = () => tx.item.findUniqueOrThrow({ where: { id: product.id } });
      const consumableRow = () => tx.item.findUniqueOrThrow({ where: { id: consumable.id } });
      const movementFor = (voucherId: string, itemId: string, type: string) =>
        tx.stockMovement.findFirstOrThrow({ where: { voucherId, itemId, type } });

      section("Opening entry, purchase and sale write ledger rows");
      const opening = await postOpeningBalances(tx, {
        customerDues: [],
        vendorPayables: [],
        stockItems: [
          { itemId: product.id, qtyMilli: 10000, unitCostPaisa: 10000 }, // 10 pcs @ Rs 100 = 100000
          { itemId: consumable.id, qtyMilli: 500000, unitCostPaisa: 200 }, // 500 ml @ Rs 2 = 100000
        ],
        adDate: openingDate,
        userId: admin.id,
      });
      const openingMoves = await tx.stockMovement.findMany({ where: { voucherId: opening.voucher.id } });
      const openingProductMove = openingMoves.find((m) => m.itemId === product.id);
      check(
        "opening balances post one OPENING / RECEIVED movement per item linked to the voucher",
        openingMoves.length === 2 &&
          openingMoves.every((m) => m.type === "OPENING" && m.category === "RECEIVED" && m.voucherId === opening.voucher.id) &&
          openingProductMove?.qtyMilli === 10000 &&
          openingProductMove?.valuePaisa === 100000 &&
          openingProductMove?.sourceType === "OPENING_BALANCE",
        JSON.stringify(openingMoves),
      );
      check(
        "opening stock sets item quantity, book value and WAC",
        (await productRow()).stockQtyMilli === 10000 &&
          (await productRow()).stockValuePaisa === 100000 &&
          (await productRow()).avgCostPaisa === 10000,
      );

      const purchase = await createPurchase(tx, {
        vendorId: vendor.id,
        paymentMode: "CREDIT",
        adDate: today,
        lines: [{ itemId: product.id, qtyMilli: 5000, unitCostPaisa: 12000 }], // 5 pcs @ Rs 120 = 60000
        userId: admin.id,
      });
      const purchaseMove = await movementFor(purchase.voucher.id, product.id, "PURCHASE");
      check(
        "purchase writes a RECEIVED movement with line cost and keeps total stock value 160000 @ avg 10667",
        purchaseMove.category === "RECEIVED" &&
          purchaseMove.qtyMilli === 5000 &&
          purchaseMove.valuePaisa === 60000 &&
          purchaseMove.wacAfterPaisa === 10667 &&
          (await productRow()).stockQtyMilli === 15000 &&
          (await productRow()).stockValuePaisa === 160000 &&
          (await productRow()).avgCostPaisa === 10667,
      );

      const sale = await createSale(tx, {
        cashierId: admin.id,
        adDate: today,
        items: [{ itemId: product.id, qtyMilli: 2000 }], // 2 pcs @ Rs 300 = 60000
        discountPaisa: 0,
        payments: [{ mode: "CASH", amountPaisa: 60000 }],
      });
      const saleLine = sale.items.find((i) => i.itemId === product.id)!;
      const saleMove = await movementFor(sale.voucher.id, product.id, "SALE");
      const saleItem = {
        unitCostPaisa: saleLine.unitCostPaisa,
        costPaisa: saleLine.costPaisa,
      };
      check(
        "sale writes a DELIVERED movement and COGS matches the book value taken out (21334)",
        saleMove.category === "DELIVERED" &&
          saleMove.qtyMilli === -2000 &&
          saleMove.valuePaisa === -21334 &&
          saleMove.sourceType === "SALE" &&
          saleMove.sourceId === sale.id &&
          saleItem.costPaisa === 21334 &&
          saleItem.unitCostPaisa === 10667 &&
          (await productRow()).stockQtyMilli === 13000 &&
          (await productRow()).stockValuePaisa === 138666 &&
          (await productRow()).avgCostPaisa === 10667,
        JSON.stringify({ saleMove, saleItem, product: await productRow() }),
      );

      section("Stock Ledger report: 12 columns, figures and Inventory tie");
      const todayPeriod = resolvePeriod({ from: formatAdDate(today), to: formatAdDate(today) });
      const report = await buildReport(tx, "stock-ledger", todayPeriod);
      const mainTable = report.blocks.find((b) => b.kind === "table");
      check(
        "report title is Stock Ledger and has the exact 12 columns in order",
        report.title === "Stock Ledger" &&
          mainTable?.kind === "table" &&
          mainTable.columns.length === 12 &&
          mainTable.columns.every((c, i) => c.label === REPORT_COLUMNS[i]),
        JSON.stringify(mainTable?.kind === "table" ? mainTable.columns.map((c) => c.label) : null),
      );
      const productRowReport =
        mainTable?.kind === "table"
          ? mainTable.rows.find((r) => r[0] === `${sku} — ${product.name}`)
          : undefined;
      check(
        "product row shows Unit Cost, Opening, Received, Delivered, Damaged, Closing, WAC and Closing Value",
        JSON.stringify(productRowReport) ===
          JSON.stringify([
            `${sku} — ${product.name}`,
            "Rs. 100.00",
            "10 pcs",
            "Rs. 1,000.00",
            "5 pcs",
            "Rs. 600.00",
            "2 pcs",
            "Rs. 213.34",
            "0 pcs",
            "13 pcs",
            "Rs. 106.67",
            "Rs. 1,386.66",
          ]),
        JSON.stringify(productRowReport),
      );
      const reconTable = report.blocks.filter((b) => b.kind === "table")[1];
      const reconRetail =
        reconTable?.kind === "table" ? reconTable.rows.find((r) => r[0].startsWith("1200 ")) : undefined;
      const reconConsumables =
        reconTable?.kind === "table" ? reconTable.rows.find((r) => r[0].startsWith("1210 ")) : undefined;
      check(
        "accounting tie table has 1200/1210 rows with zero differences and total difference 0",
        reconTable?.kind === "table" &&
          reconTable.columns.length === 4 &&
          reconRetail?.[1] === "Rs. 1,386.66" &&
          reconRetail?.[2] === "Rs. 1,386.66" &&
          reconRetail?.[3] === "Rs. 0.00" &&
          reconConsumables?.[1] === "Rs. 1,000.00" &&
          reconConsumables?.[2] === "Rs. 1,000.00" &&
          reconConsumables?.[3] === "Rs. 0.00" &&
          reconTable.footer?.[0]?.[3] === "Rs. 0.00",
        JSON.stringify({ reconRetail, reconConsumables, footer: reconTable?.kind === "table" ? reconTable.footer : null }),
      );
      check(
        "report note explains categories and says the inventory accounts agree",
        report.blocks.some(
          (b) =>
            b.kind === "note" &&
            b.text.includes("Damaged includes wastage") &&
            b.text.includes("agree with Inventory - Retail Stock (1200)"),
        ),
      );

      const withOpeningPeriod = resolvePeriod({
        from: formatAdDate(openingDate),
        to: formatAdDate(today),
      });
      const withOpening = await buildReport(tx, "stock-ledger", withOpeningPeriod);
      const withOpeningTable = withOpening.blocks.find((b) => b.kind === "table");
      const productWithOpening =
        withOpeningTable?.kind === "table"
          ? withOpeningTable.rows.find((r) => r[0] === `${sku} — ${product.name}`)
          : undefined;
      check(
        "when the opening date is inside the period, opening entry qty/value show in Received",
        productWithOpening?.[2] === "0 pcs" &&
          productWithOpening?.[3] === "Rs. 0.00" &&
          productWithOpening?.[4] === "15 pcs" &&
          productWithOpening?.[5] === "Rs. 1,600.00" &&
          productWithOpening?.[9] === "13 pcs" &&
          productWithOpening?.[11] === "Rs. 1,386.66",
        JSON.stringify(productWithOpening),
      );

      const emptyReport = await buildReport(tx, "stock-ledger", resolvePeriod({ from: "2010-01-01", to: "2010-01-02" }));
      const emptyTable = emptyReport.blocks.find((b) => b.kind === "table");
      check(
        "empty period shows the 12 columns and an empty-state note",
        emptyTable?.kind === "table" &&
          emptyTable.columns.length === 12 &&
          emptyTable.rows.length === 0 &&
          emptyTable.emptyText?.includes("No stock movements") === true,
      );
      const csv = documentToCsv(report);
      const pdf = documentToPdf(report);
      check(
        "CSV and PDF export include the report and product row",
        csv.includes("Product SKU & Name") &&
          csv.includes("Closing Value (NPR)") &&
          csv.includes(`${sku} — ${product.name}`) &&
          pdf.length > 500 &&
          Buffer.from(pdf.slice(0, 5)).toString() === "%PDF-",
      );

      section("Adjustment, stocktake, returns and reversals keep ledger and GL tied");
      const adjustment = await adjustStock(tx, {
        itemId: product.id,
        type: "WASTAGE",
        qtyMilli: 1000, // 1 pc out at WAC = 10667
        note: "Broken bottle",
        adDate: today,
        userId: admin.id,
      });
      const adjustmentMove = await movementFor(adjustment.voucher.id, product.id, "STOCK_ADJUSTMENT");
      check(
        "wastage adjustment writes a DAMAGED movement and leaves 12 pcs, book value 127999 @ 10667",
        adjustmentMove.category === "DAMAGED" &&
          adjustmentMove.qtyMilli === -1000 &&
          adjustmentMove.valuePaisa === -10667 &&
          (await productRow()).stockQtyMilli === 12000 &&
          (await productRow()).stockValuePaisa === 127999 &&
          (await productRow()).avgCostPaisa === 10667,
      );

      const stocktake = await createStocktake(tx, {
        lines: [
          { itemId: product.id, countedQtyMilli: 11000 }, // shortage 1 pc = 10667
          { itemId: consumable.id, countedQtyMilli: 600000 }, // gain 100 ml @ 2 = 20000
        ],
        adDate: today,
        userId: admin.id,
      });
      if (!stocktake.voucher) throw new Error("Stocktake voucher was not posted.");
      const stVoucherId = stocktake.voucher.id;
      const stProduct = await movementFor(stVoucherId, product.id, "STOCKTAKE");
      const stConsumable = await movementFor(stVoucherId, consumable.id, "STOCKTAKE");
      check(
        "stocktake shortage is DAMAGED and gain is RECEIVED, with values matching the voucher",
        stProduct.category === "DAMAGED" &&
          stProduct.qtyMilli === -1000 &&
          stProduct.valuePaisa === -10667 &&
          stConsumable.category === "RECEIVED" &&
          stConsumable.qtyMilli === 100000 &&
          stConsumable.valuePaisa === 20000 &&
          stConsumable.sourceType === "STOCKTAKE" &&
          (await productRow()).stockQtyMilli === 11000 &&
          (await productRow()).stockValuePaisa === 117332 &&
          (await consumableRow()).stockQtyMilli === 600000 &&
          (await consumableRow()).stockValuePaisa === 120000,
        JSON.stringify({ stProduct, stConsumable }),
      );

      const salesReturn = await createSalesReturn(tx, {
        saleId: sale.id,
        lines: [{ saleItemId: saleLine.id, qtyMilli: 1000 }],
        refundMode: "CASH",
        adDate: today,
        userId: admin.id,
      });
      const salesReturnMove = await movementFor(salesReturn.voucherId, product.id, "SALES_RETURN");
      check(
        "sales return restocks 1 pc at the original sale cost 10667 as RECEIVED",
        salesReturnMove.category === "RECEIVED" &&
          salesReturnMove.qtyMilli === 1000 &&
          salesReturnMove.valuePaisa === 10667 &&
          (await productRow()).stockQtyMilli === 12000 &&
          (await productRow()).stockValuePaisa === 127999,
        JSON.stringify(salesReturnMove),
      );

      const purchaseLine = await tx.purchaseLine.findFirstOrThrow({ where: { purchaseId: purchase.purchase.id } });
      const purchaseReturn = await createPurchaseReturn(tx, {
        purchaseId: purchase.purchase.id,
        lines: [{ purchaseLineId: purchaseLine.id, qtyMilli: 1000 }], // 1 pc at purchase cost 12000
        adDate: today,
        userId: admin.id,
      });
      const purchaseReturnMove = await movementFor(purchaseReturn.voucherId, product.id, "PURCHASE_RETURN");
      check(
        "purchase return removes 1 pc at purchase cost 12000 as DELIVERED and restates WAC to 10545",
        purchaseReturnMove.category === "DELIVERED" &&
          purchaseReturnMove.qtyMilli === -1000 &&
          purchaseReturnMove.valuePaisa === -12000 &&
          (await productRow()).stockQtyMilli === 11000 &&
          (await productRow()).stockValuePaisa === 115999 &&
          (await productRow()).avgCostPaisa === 10545,
        JSON.stringify({ purchaseReturnMove, product: await productRow() }),
      );

      // Reverse the sales return, purchase return, stocktake, adjustment, purchase and sale.
      await reversePostedVoucher(tx, { voucherId: salesReturn.voucherId, userId: admin.id, adDate: today });
      const revSalesReturnMove = await tx.stockMovement.findFirstOrThrow({
        where: { itemId: product.id, type: "REVERSAL", sourceId: salesReturn.voucherId },
      });
      check(
        "sales return reversal removes restocked 1 pc as negative RECEIVED mirror",
        revSalesReturnMove.category === "RECEIVED" &&
          revSalesReturnMove.qtyMilli === -1000 &&
          revSalesReturnMove.valuePaisa === -10667 &&
          (await productRow()).stockQtyMilli === 10000,
        JSON.stringify(revSalesReturnMove),
      );

      await reversePostedVoucher(tx, { voucherId: purchaseReturn.voucherId, userId: admin.id, adDate: today });
      const revPurchaseReturnMove = await tx.stockMovement.findFirstOrThrow({
        where: { itemId: product.id, type: "REVERSAL", sourceId: purchaseReturn.voucherId },
      });
      check(
        "purchase return reversal restores 1 pc at 12000 as positive DELIVERED mirror",
        revPurchaseReturnMove.category === "DELIVERED" &&
          revPurchaseReturnMove.qtyMilli === 1000 &&
          revPurchaseReturnMove.valuePaisa === 12000 &&
          (await productRow()).stockQtyMilli === 11000 &&
          (await productRow()).stockValuePaisa === 117332,
        JSON.stringify(revPurchaseReturnMove),
      );

      await reversePostedVoucher(tx, { voucherId: stVoucherId, userId: admin.id, adDate: today });
      const revStocktakeProduct = await tx.stockMovement.findFirstOrThrow({
        where: { itemId: product.id, type: "REVERSAL", sourceId: stVoucherId },
      });
      const revStocktakeConsumable = await tx.stockMovement.findFirstOrThrow({
        where: { itemId: consumable.id, type: "REVERSAL", sourceId: stVoucherId },
      });
      check(
        "stocktake reversal mirrors shortage (DAMAGED in) and gain (RECEIVED out)",
        revStocktakeProduct.category === "DAMAGED" &&
          revStocktakeProduct.qtyMilli === 1000 &&
          revStocktakeProduct.valuePaisa === 10667 &&
          revStocktakeConsumable.category === "RECEIVED" &&
          revStocktakeConsumable.qtyMilli === -100000 &&
          revStocktakeConsumable.valuePaisa === -20000 &&
          (await consumableRow()).stockQtyMilli === 500000 &&
          (await consumableRow()).stockValuePaisa === 100000,
        JSON.stringify({ revStocktakeProduct, revStocktakeConsumable }),
      );

      await reversePostedVoucher(tx, { voucherId: adjustment.voucher.id, userId: admin.id, adDate: today });
      await reversePostedVoucher(tx, { voucherId: purchase.voucher.id, userId: admin.id, adDate: today });
      await reversePostedVoucher(tx, { voucherId: sale.voucherId, userId: admin.id, adDate: today });
      const productFinal = await productRow();
      const consumableFinal = await consumableRow();
      check(
        "after reversing all documents, stock and book value are back to the opening entry",
        productFinal.stockQtyMilli === 10000 &&
          productFinal.stockValuePaisa === 100000 &&
          productFinal.avgCostPaisa === 10000 &&
          consumableFinal.stockQtyMilli === 500000 &&
          consumableFinal.stockValuePaisa === 100000 &&
          consumableFinal.avgCostPaisa === 200,
        JSON.stringify({ productFinal, consumableFinal }),
      );

      const finalReport = await buildReport(tx, "stock-ledger", todayPeriod);
      const finalTable = finalReport.blocks.find((b) => b.kind === "table");
      const finalProductRow =
        finalTable?.kind === "table"
          ? finalTable.rows.find((r) => r[0] === `${sku} — ${product.name}`)
          : undefined;
      const finalRecon = finalReport.blocks.filter((b) => b.kind === "table")[1];
      check(
        "report nets reversed movements to zero activity and closing 10 pcs / Rs. 1,000.00 @ Rs. 100.00",
        finalProductRow?.[4] === "0 pcs" &&
          finalProductRow?.[5] === "Rs. 0.00" &&
          finalProductRow?.[6] === "0 pcs" &&
          finalProductRow?.[7] === "Rs. 0.00" &&
          finalProductRow?.[8] === "0 pcs" &&
          finalProductRow?.[9] === "10 pcs" &&
          finalProductRow?.[10] === "Rs. 100.00" &&
          finalProductRow?.[11] === "Rs. 1,000.00",
        JSON.stringify(finalProductRow),
      );
      check(
        "stock ledger still ties to Inventory 1200/1210 after all reversals",
        finalRecon?.kind === "table" &&
          finalRecon.rows.every((r) => r[3] === "Rs. 0.00") &&
          finalRecon.footer?.[0]?.[3] === "Rs. 0.00",
        JSON.stringify(finalRecon),
      );

      const movementSums = await tx.stockMovement.groupBy({
        by: ["itemId"],
        _sum: { qtyMilli: true, valuePaisa: true },
      });
      const sumByItem = new Map(
        movementSums.map((m) => [m.itemId, { qty: m._sum.qtyMilli ?? 0, value: m._sum.valuePaisa ?? 0 }]),
      );
      const stockItems = await tx.item.findMany({
        where: { kind: { in: ["RETAIL_PRODUCT", "SALON_CONSUMABLE"] } },
      });
      const allReconciled = stockItems.every((i) => {
        const s = sumByItem.get(i.id) ?? { qty: 0, value: 0 };
        return i.stockQtyMilli === s.qty && i.stockValuePaisa === s.value;
      });
      const allWac = stockItems.every((i) => {
        if (i.stockQtyMilli === 0) return i.avgCostPaisa === 0;
        return i.avgCostPaisa === Math.floor((i.stockValuePaisa * 1000 + Math.floor(i.stockQtyMilli / 2)) / i.stockQtyMilli);
      });
      check(
        "every stock item's quantity and book value equal the sum of its stock movements",
        allReconciled,
        JSON.stringify(stockItems.filter((i) => {
          const s = sumByItem.get(i.id) ?? { qty: 0, value: 0 };
          return i.stockQtyMilli !== s.qty || i.stockValuePaisa !== s.value;
        })),
      );
      check("every stock item's WAC equals book value divided by quantity", allWac);

      section("Cutover opening entry (idempotent)");
      const legacy = await tx.item.create({
        data: {
          kind: "RETAIL_PRODUCT",
          name: "Legacy Stock Item",
          unit: "pcs",
          salePricePaisa: 15000,
          purchasePricePaisa: 10000,
          stockQtyMilli: 5000,
          avgCostPaisa: 10000,
          stockValuePaisa: 50000,
        },
      });
      const cutover = await postStockLedgerOpeningEntries(tx, {
        userId: admin.id,
        adDate: today,
        note: "Cutover test",
      });
      const legacyAfter = await tx.item.findUniqueOrThrow({ where: { id: legacy.id } });
      const legacyMoves = await tx.stockMovement.findMany({ where: { itemId: legacy.id } });
      check(
        "cutover posts one OPENING / RECEIVED row with no voucher and does not change item stock",
        cutover.items === 1 &&
          cutover.skipped === 2 &&
          cutover.totalValuePaisa === 50000 &&
          legacyAfter.stockQtyMilli === 5000 &&
          legacyAfter.stockValuePaisa === 50000 &&
          legacyAfter.avgCostPaisa === 10000 &&
          legacyMoves.length === 1 &&
          legacyMoves[0].type === "OPENING" &&
          legacyMoves[0].category === "RECEIVED" &&
          legacyMoves[0].qtyMilli === 5000 &&
          legacyMoves[0].valuePaisa === 50000 &&
          legacyMoves[0].voucherId === null &&
          legacyMoves[0].sourceType === "OPENING_CUTOVER" &&
          legacyMoves[0].note === "Cutover test",
        JSON.stringify({ cutover, legacyAfter, legacyMoves }),
      );
      check(
        "cutover writes a STOCK_LEDGER_OPEN audit entry",
        (await tx.auditLog.count({ where: { action: "STOCK_LEDGER_OPEN" } })) >= 1,
      );
      const cutoverAgain = await postStockLedgerOpeningEntries(tx, { userId: admin.id, adDate: today });
      check(
        "running the cutover opening again skips every item (idempotent)",
        cutoverAgain.items === 0 &&
          cutoverAgain.skipped === 3 &&
          cutoverAgain.totalValuePaisa === 0 &&
          (await tx.stockMovement.count({ where: { itemId: legacy.id } })) === 1,
        JSON.stringify(cutoverAgain),
      );
      check("till fixture remains open for the transaction", till.status === "OPEN");

      throw new Rollback("rollback");
    });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }

  const after = await countAll();
  section("Rollback safety");
  check(
    "rolled-back stock ledger fixtures leave no data behind",
    JSON.stringify(before) === JSON.stringify(after),
    JSON.stringify({ before, after }),
  );

  await prisma.$disconnect();

  console.log(`\n${passed} checks passed, ${failures.length} failed.`);
  if (failures.length) {
    for (const f of failures) console.error(` - ${f}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
