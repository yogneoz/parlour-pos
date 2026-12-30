// Voucher reversal verification: reversePostedVoucher() side effects (stock, WAC,
// till), guards, and reports showing both the original and the reversal voucher.
// Everything runs inside one transaction that is rolled back, so no data is left behind.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { prisma, ensureWal } from "../src/lib/db";
import { CODES } from "../src/lib/coa";
import { openTill, closeTill } from "../src/lib/till-service";
import { expectedCashPaisa } from "../src/lib/till";
import { createSale } from "../src/lib/sales-service";
import { createPurchase, adjustStock } from "../src/lib/purchases-service";
import { averageCostFromValue } from "../src/lib/accounting/inventory";
import { isReversibleVoucher, reversePostedVoucher } from "../src/lib/reversal-service";
import { adToFiscalYear, nepalToday } from "../src/lib/dates";
import { resolvePeriod } from "../src/lib/reports/period";
import {
  buildBalanceSheet,
  buildCashFlow,
  buildDayBook,
  buildGeneralLedger,
  buildMis,
  buildProfitLoss,
  buildTrialBalance,
} from "../src/lib/reports/builders";
import { documentToCsv } from "../src/lib/reports/csv";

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
    return err instanceof Error && err.message.toLowerCase().includes(contains.toLowerCase());
  }
}

class Rollback extends Error {}

async function main() {
  section("Average cost helper (integer, round half up)");
  check("value 100005 paisa over 10 units gives avg 10001", averageCostFromValue(100005, 10000) === 10001);
  check("value 0 over 5 units gives avg 0", averageCostFromValue(0, 5000) === 0);

  await ensureWal();
  const counts = async () => ({
    sales: await prisma.sale.count(),
    purchases: await prisma.purchase.count(),
    customers: await prisma.customer.count(),
    vendors: await prisma.vendor.count(),
    items: await prisma.item.count(),
    banks: await prisma.bankAccount.count(),
    vouchers: await prisma.voucher.count(),
    tills: await prisma.tillSession.count(),
    audits: await prisma.auditLog.count(),
  });
  const before = await counts();

  try {
    await prisma.$transaction(async (tx) => {
      section("Fixtures and sale reversal (rolled back)");
      const admin = await tx.user.findUniqueOrThrow({ where: { username: "admin" } });
      const byCode = new Map((await tx.account.findMany()).map((a) => [a.code, a.id]));
      const acc = (code: string) => byCode.get(code)!;

      const bankGroup = await tx.account.findUniqueOrThrow({ where: { code: CODES.BANK_GROUP } });
      const childCodes = (await tx.account.findMany({ where: { parentId: bankGroup.id }, select: { code: true } }))
        .map((c) => Number(c.code))
        .filter((n) => Number.isInteger(n));
      const bankCode = String((childCodes.length ? Math.max(...childCodes) : 1020) + 1);
      const bankLedger = await tx.account.create({
        data: {
          code: bankCode,
          name: "Reversal Test Bank",
          type: "ASSET",
          classification: "CURRENT_ASSET",
          normalBalance: "DEBIT",
          parentId: bankGroup.id,
          isBank: true,
        },
      });
      const bank = await tx.bankAccount.create({
        data: {
          name: "Reversal Test Bank",
          bankName: "Test Bank",
          accountNumber: "333444",
          type: "CURRENT",
          accountId: bankLedger.id,
        },
      });
      const customer = await tx.customer.create({
        data: { name: "Reversal Test Customer", phone: "9800000020", creditLimitPaisa: 200000 },
      });
      const vendor = await tx.vendor.create({ data: { name: "Reversal Test Vendor" } });
      const service = await tx.item.create({
        data: { kind: "SERVICE", name: "Reversal Hair Cut", unit: "service", salePricePaisa: 20000 },
      });
      const product = await tx.item.create({
        data: { kind: "RETAIL_PRODUCT", name: "Reversal Shampoo", unit: "pcs", salePricePaisa: 30000, purchasePricePaisa: 10000 },
      });
      const consumable = await tx.item.create({
        data: { kind: "SALON_CONSUMABLE", name: "Reversal Colour", unit: "ml", salePricePaisa: 0, purchasePricePaisa: 200 },
      });

      const tillMoves = (sessionId: string) => tx.tillMovement.findMany({ where: { tillSessionId: sessionId } });
      const productRow = () => tx.item.findUniqueOrThrow({ where: { id: product.id } });
      const consumableRow = () => tx.item.findUniqueOrThrow({ where: { id: consumable.id } });
      const arBalance = async (customerId: string) =>
        (await tx.voucherLine.findMany({
          where: { partyType: "CUSTOMER", partyId: customerId, accountId: acc(CODES.RECEIVABLE) },
        })).reduce((s, l) => s + l.debitPaisa - l.creditPaisa, 0);
      const apBalance = async (vendorId: string) =>
        (await tx.voucherLine.findMany({
          where: { partyType: "VENDOR", partyId: vendorId, accountId: acc(CODES.PAYABLE) },
        })).reduce((s, l) => s + l.creditPaisa - l.debitPaisa, 0);

      const till = await openTill(tx, {
        openingFloatPaisa: 100000,
        openingDenomsJson: null,
        sourceAccountId: acc(CODES.PETTY_CASH),
        userId: admin.id,
      });
      const p1 = await createPurchase(tx, {
        vendorId: vendor.id,
        supplierBillNo: "REV-1",
        paymentMode: "CREDIT",
        lines: [
          { itemId: product.id, qtyMilli: 10000, unitCostPaisa: 10000 }, // 10 pcs @ Rs 100
          { itemId: consumable.id, qtyMilli: 500000, unitCostPaisa: 200 }, // 500 ml @ Rs 2
        ],
        userId: admin.id,
      });
      const p2 = await createPurchase(tx, {
        vendorId: vendor.id,
        paymentMode: "CASH",
        lines: [{ itemId: product.id, qtyMilli: 5000, unitCostPaisa: 12000 }], // 5 pcs @ Rs 120
        userId: admin.id,
      });
      const sale = await createSale(tx, {
        cashierId: admin.id,
        customerId: customer.id,
        items: [
          { itemId: service.id, qtyMilli: 1000 }, // 20000
          { itemId: product.id, qtyMilli: 2000 }, // 60000
        ],
        discountPaisa: 5000,
        payments: [
          { mode: "CASH", amountPaisa: 25000 },
          { mode: "BANK", amountPaisa: 20000, bankAccountId: bank.id },
          { mode: "CREDIT", amountPaisa: 30000 },
        ],
      });
      const productAfterSale = await productRow();
      check(
        "fixture: split sale posted with stock 13 pcs @ 10667 and expected cash 65000",
        sale.voucher.type === "SALES" &&
          productAfterSale.stockQtyMilli === 13000 &&
          productAfterSale.avgCostPaisa === 10667 &&
          expectedCashPaisa(till.openingFloatPaisa, await tillMoves(till.id)) === 65000,
        JSON.stringify({ productAfterSale, cash: expectedCashPaisa(till.openingFloatPaisa, await tillMoves(till.id)) }),
      );

      // ---- Reverse the sale ----
      const revSale = await reversePostedVoucher(tx, {
        voucherId: sale.voucherId,
        userId: admin.id,
        reason: "Wrong customer bill",
      });
      check(
        "sale reversal posts a REVERSAL voucher with REV prefix",
        revSale.reversal.type === "REVERSAL" && /^REV-\d{4}-0001$/.test(revSale.reversal.voucherNo),
        revSale.reversal.voucherNo,
      );
      check(
        "reversal narration names the original voucher and reason",
        revSale.reversal.narration === `Reversal of ${sale.invoiceNo} - Wrong customer bill`,
        String(revSale.reversal.narration),
      );
      const rl = revSale.reversal.lines;
      check(
        "sale reversal swaps every line: Cr Cash 25000, Cr Bank 20000, Cr AR 30000 (customer), Cr Discount 5000, Dr Service 20000, Dr Product Sales 60000, Cr COGS 21334, Dr Inventory 21334",
        rl.some((l) => l.accountId === acc(CODES.CASH_TILL) && l.creditPaisa === 25000 && l.debitPaisa === 0) &&
          rl.some((l) => l.accountId === bankLedger.id && l.creditPaisa === 20000) &&
          rl.some((l) => l.accountId === acc(CODES.RECEIVABLE) && l.creditPaisa === 30000 && l.partyType === "CUSTOMER" && l.partyId === customer.id) &&
          rl.some((l) => l.accountId === acc(CODES.DISCOUNT_ALLOWED) && l.creditPaisa === 5000) &&
          rl.some((l) => l.accountId === acc(CODES.SERVICE_REVENUE) && l.debitPaisa === 20000) &&
          rl.some((l) => l.accountId === acc(CODES.PRODUCT_SALES) && l.debitPaisa === 60000) &&
          rl.some((l) => l.accountId === acc(CODES.COGS_RETAIL) && l.creditPaisa === 21334) &&
          rl.some((l) => l.accountId === acc(CODES.INVENTORY_RETAIL) && l.debitPaisa === 21334),
      );
      const originalSale = await tx.voucher.findUniqueOrThrow({ where: { id: sale.voucherId } });
      check(
        "original sale voucher is marked REVERSED and linked to its reversal",
        originalSale.status === "REVERSED" && originalSale.reversedById === revSale.reversal.id,
      );
      const productAfterSaleRev = await productRow();
      check(
        "sale reversal puts 2 retail pcs back in stock (15 pcs, avg cost stays 10667)",
        productAfterSaleRev.stockQtyMilli === 15000 && productAfterSaleRev.avgCostPaisa === 10667,
        JSON.stringify(productAfterSaleRev),
      );
      const movesAfterSaleRev = await tillMoves(till.id);
      check(
        "sale reversal adds a REFUND till movement linked to the reversal voucher",
        movesAfterSaleRev.some(
          (m) =>
            m.type === "REFUND" &&
            m.amountPaisa === 25000 &&
            m.voucherId === revSale.reversal.id &&
            m.note === `Reversal of ${sale.invoiceNo}`,
        ),
      );
      const expectedAfterSaleRev = expectedCashPaisa(till.openingFloatPaisa, movesAfterSaleRev);
      check(
        "expected cash after sale reversal is 40000 (100000 - 60000 cash purchase + 25000 sale - 25000 refund)",
        expectedAfterSaleRev === 40000,
        String(expectedAfterSaleRev),
      );
      check("customer due is zero after the sale reversal", (await arBalance(customer.id)) === 0);
      check(
        "reversal writes one VOUCHER_REVERSE audit entry",
        (await tx.auditLog.count({ where: { action: "VOUCHER_REVERSE", entityId: sale.voucherId } })) === 1,
      );
      check(
        "reversing the same sale again is rejected",
        await rejects(() => reversePostedVoucher(tx, { voucherId: sale.voucherId, userId: admin.id }), "already reversed"),
      );
      check(
        "reversing a reversal voucher is rejected",
        await rejects(() => reversePostedVoucher(tx, { voucherId: revSale.reversal.id, userId: admin.id }), "cannot be reversed"),
      );

      // ---- Reports show both vouchers ----
      section("Reports show the original and the reversal");
      const period = resolvePeriod({ fy: adToFiscalYear(nepalToday()) });
      const dayBook = await buildDayBook(tx, period);
      const dayTable = dayBook.blocks.find((b) => b.kind === "table");
      const dayRows = dayTable?.kind === "table" ? dayTable.rows : [];
      const dayFooter = dayTable?.kind === "table" ? dayTable.footer?.[0] : undefined;
      check(
        "day book has a Status column at the end",
        dayTable?.kind === "table" && dayTable.columns.length === 8 && dayTable.columns[7].label === "Status",
      );
      const dayInvRow = dayRows.find((r) => r[1] === sale.invoiceNo);
      const dayRevRow = dayRows.find((r) => r[1] === revSale.reversal.voucherNo);
      check(
        "day book lists the original sale as Reversed and the reversal voucher as Reversal",
        dayInvRow?.[2] === "Sales" && dayInvRow?.[7] === "Reversed" && dayRevRow?.[2] === "Reversal" && dayRevRow?.[7] === "Reversal",
        JSON.stringify({ dayInvRow, dayRevRow }),
      );
      check(
        "day book stays balanced and notes that reversals are both listed and net to zero",
        dayFooter?.[5] === dayFooter?.[6] && JSON.stringify(dayBook.blocks).includes("both listed and net to zero"),
        JSON.stringify(dayFooter),
      );
      const dayCsv = documentToCsv(dayBook);
      check(
        "day book CSV carries both vouchers and their status",
        dayCsv.includes(sale.invoiceNo) &&
          dayCsv.includes("Reversed") &&
          dayCsv.includes(revSale.reversal.voucherNo) &&
          dayCsv.includes("Reversal"),
      );

      const gl = await buildGeneralLedger(tx, period, { accountId: acc(CODES.CASH_TILL) });
      const glTable = gl.blocks.find((b) => b.kind === "table");
      const glRows = glTable?.kind === "table" ? glTable.rows : [];
      const glInv = glRows.find((r) => r[1] === sale.invoiceNo);
      const glRev = glRows.find((r) => r[1] === revSale.reversal.voucherNo);
      check(
        "general ledger marks the original voucher Sales (reversed) and the reversal as Reversal",
        glInv?.[2] === "Sales (reversed)" && glRev?.[2] === "Reversal",
        JSON.stringify({ glInv, glRev }),
      );
      check(
        "general ledger lists both cash lines and notes that reversals net to zero",
        glInv?.[4] === "Rs. 250.00" && glRev?.[5] === "Rs. 250.00" && JSON.stringify(gl.blocks).includes("both listed and net to zero"),
      );

      const pl = await buildProfitLoss(tx, period);
      const plText = JSON.stringify(pl.blocks);
      check(
        "P&L nets the reversed sale to zero",
        plText.includes('"Net sales","value":"Rs. 0.00"') && plText.includes('"Net profit / (loss)","value":"Rs. 0.00"'),
        plText.slice(0, 400),
      );

      const mis = await buildMis(tx, period);
      const misText = JSON.stringify(mis.blocks);
      check(
        "MIS excludes the reversed bill and its items",
        misText.includes('"Bills (sales count)","value":"0"') &&
          misText.includes('"Net sales","value":"Rs. 0.00"') &&
          misText.includes("No items sold in this period."),
        misText.slice(0, 400),
      );

      const cf = await buildCashFlow(tx, period);
      const cfText = JSON.stringify(cf.blocks);
      check(
        "cash flow lists the sale as (reversed) and the reversal as (reversal), netting to the cash purchase only",
        cfText.includes(`${sale.invoiceNo} (reversed)`) &&
          cfText.includes(`${revSale.reversal.voucherNo} (reversal)`) &&
          cfText.includes('"Net cash from operating activities","-Rs. 600.00"'),
        cfText.slice(0, 900),
      );

      const tb = await buildTrialBalance(tx, period);
      const tbTable = tb.blocks.find((b) => b.kind === "table");
      const tbFooter = tbTable?.kind === "table" ? tbTable.footer?.[0] : undefined;
      check(
        "trial balance is balanced after the sale reversal (Rs. 3,000.00 each side)",
        tbFooter?.[2] === "Rs. 3,000.00" && tbFooter?.[3] === "Rs. 3,000.00",
        JSON.stringify(tbFooter),
      );
      const bs = await buildBalanceSheet(tx, period);
      const bsText = JSON.stringify(bs.blocks);
      check(
        "balance sheet stays balanced after the sale reversal",
        bsText.includes('"Difference","value":"Rs. 0.00"') && bsText.includes("The balance sheet is balanced"),
      );

      // ---- Reverse purchases and a stock adjustment ----
      section("Purchase, stock adjustment and till side effects");
      const revP2 = await reversePostedVoucher(tx, { voucherId: p2.voucher.id, userId: admin.id });
      const productAfterP2Rev = await productRow();
      check(
        "cash purchase reversal takes 5 pcs out of stock and restates average cost to 10000",
        productAfterP2Rev.stockQtyMilli === 10000 && productAfterP2Rev.avgCostPaisa === 10000,
        JSON.stringify(productAfterP2Rev),
      );
      check(
        "purchase reversal swaps lines: Dr Cash in Till 60000, Cr Inventory Retail 60000",
        revP2.reversal.lines.some((l) => l.accountId === acc(CODES.CASH_TILL) && l.debitPaisa === 60000) &&
          revP2.reversal.lines.some((l) => l.accountId === acc(CODES.INVENTORY_RETAIL) && l.creditPaisa === 60000),
      );
      const movesAfterP2Rev = await tillMoves(till.id);
      const expectedAfterP2Rev = expectedCashPaisa(till.openingFloatPaisa, movesAfterP2Rev);
      check(
        "purchase reversal adds a CASH_IN till movement and expected cash returns to 100000",
        movesAfterP2Rev.some((m) => m.type === "CASH_IN" && m.amountPaisa === 60000 && m.voucherId === revP2.reversal.id) &&
          expectedAfterP2Rev === 100000,
        String(expectedAfterP2Rev),
      );

      const p3 = await createPurchase(tx, {
        vendorId: vendor.id,
        paymentMode: "CASH",
        lines: [{ itemId: product.id, qtyMilli: 2000, unitCostPaisa: 5000 }], // 2 pcs @ Rs 50
        userId: admin.id,
      });
      const adj = await adjustStock(tx, {
        itemId: product.id,
        type: "WASTAGE",
        qtyMilli: 11000, // 11 pcs, leaves 1 pc
        note: "Damaged bottles",
        userId: admin.id,
      });
      check(
        "fixture: 12 pcs on hand @ avg 9167, 11 pcs wastage leaves 1 pc (book value 9163)",
        (await productRow()).stockQtyMilli === 1000 &&
          (await productRow()).avgCostPaisa === 9163 &&
          (await productRow()).stockValuePaisa === 9163,
        JSON.stringify({ product: await productRow(), p3: p3.purchase.purchaseNo, adj: adj.adjustment.adjustmentNo }),
      );
      check(
        "reversing a purchase whose stock is already used is rejected",
        await rejects(() => reversePostedVoucher(tx, { voucherId: p3.voucher.id, userId: admin.id }), "less stock"),
      );
      const revAdj = await reversePostedVoucher(tx, { voucherId: adj.voucher.id, userId: admin.id });
      check(
        "stock adjustment reversal posts a REVERSAL voucher and puts 11 pcs back",
        revAdj.reversal.type === "REVERSAL" && (await productRow()).stockQtyMilli === 12000,
        JSON.stringify(await productRow()),
      );
      const revP3 = await reversePostedVoucher(tx, { voucherId: p3.voucher.id, userId: admin.id });
      const productAfterP3Rev = await productRow();
      check(
        "purchase reversal works once stock is back (10 pcs, avg restated to 10000)",
        revP3.reversal.type === "REVERSAL" && productAfterP3Rev.stockQtyMilli === 10000 && productAfterP3Rev.avgCostPaisa === 10000,
        JSON.stringify(productAfterP3Rev),
      );
      const expectedAfterP3Rev = expectedCashPaisa(till.openingFloatPaisa, await tillMoves(till.id));
      check(
        "cash returns to the till after the cash purchase reversal (expected 100000)",
        expectedAfterP3Rev === 100000,
        String(expectedAfterP3Rev),
      );

      const revP1 = await reversePostedVoucher(tx, { voucherId: p1.voucher.id, userId: admin.id });
      const productAfterP1Rev = await productRow();
      const consumableAfterP1Rev = await consumableRow();
      check(
        "credit purchase reversal clears product and consumable stock and average cost",
        productAfterP1Rev.stockQtyMilli === 0 &&
          productAfterP1Rev.avgCostPaisa === 0 &&
          consumableAfterP1Rev.stockQtyMilli === 0 &&
          consumableAfterP1Rev.avgCostPaisa === 0,
        JSON.stringify({ productAfterP1Rev, consumableAfterP1Rev }),
      );
      check(
        "credit purchase reversal swaps lines: Dr Accounts Payable (vendor) 200000, Cr Inventory Retail 100000, Cr Inventory Consumables 100000",
        revP1.reversal.lines.some(
          (l) => l.accountId === acc(CODES.PAYABLE) && l.debitPaisa === 200000 && l.partyType === "VENDOR" && l.partyId === vendor.id,
        ) &&
          revP1.reversal.lines.some((l) => l.accountId === acc(CODES.INVENTORY_RETAIL) && l.creditPaisa === 100000) &&
          revP1.reversal.lines.some((l) => l.accountId === acc(CODES.INVENTORY_CONSUMABLES) && l.creditPaisa === 100000),
      );
      check("vendor payable is zero after the purchase reversal", (await apBalance(vendor.id)) === 0);

      const tbZero = await buildTrialBalance(tx, period);
      const tbZeroTable = tbZero.blocks.find((b) => b.kind === "table");
      const tbZeroFooter = tbZeroTable?.kind === "table" ? tbZeroTable.footer?.[0] : undefined;
      const tbZeroRows = tbZeroTable?.kind === "table" ? tbZeroTable.rows : [];
      check(
        "trial balance after all reversals holds only the opening float transfer (Rs. 1,000.00 each side)",
        tbZeroFooter?.[2] === "Rs. 1,000.00" &&
          tbZeroFooter?.[3] === "Rs. 1,000.00" &&
          tbZeroRows.find((r) => r[0] === CODES.CASH_TILL)?.[2] === "Rs. 1,000.00" &&
          tbZeroRows.find((r) => r[0] === CODES.PETTY_CASH)?.[3] === "Rs. 1,000.00",
        JSON.stringify({ tbZeroFooter, tbZeroRows }),
      );

      // ---- Guards ----
      section("Till guards and locked vouchers");
      const cashSale = await createSale(tx, {
        cashierId: admin.id,
        items: [{ itemId: service.id, qtyMilli: 1000 }],
        discountPaisa: 0,
        payments: [{ mode: "CASH", amountPaisa: 20000 }],
      });
      check(
        "fixture: cash sale adds 20000 to the till (expected 120000)",
        expectedCashPaisa(till.openingFloatPaisa, await tillMoves(till.id)) === 120000,
      );
      const closed = await closeTill(tx, {
        sessionId: till.id,
        actualCashPaisa: 120000,
        closingDenomsJson: null,
        destinationAccountId: acc(CODES.PETTY_CASH),
        userId: admin.id,
      });
      check(
        "fixture: till closes with no over/short (no TILL_CLOSE voucher), cash handed over",
        closed.session.status === "CLOSED" &&
          closed.closeVoucherId === null &&
          closed.differencePaisa === 0 &&
          closed.handoverVoucherId !== null,
      );
      const tillOpeningVoucher = till.openingVoucherId
        ? await tx.voucher.findUnique({
            where: { id: till.openingVoucherId },
            include: { openingTillSession: true, tillSession: true, handoverTillSession: true },
          })
        : null;
      check(
        "opening float voucher is linked to the till and marked not reversible",
        tillOpeningVoucher !== null &&
          tillOpeningVoucher.openingTillSession?.id === till.id &&
          !isReversibleVoucher(tillOpeningVoucher),
      );
      check(
        "reversing an opening float voucher is rejected",
        await rejects(
          () => reversePostedVoucher(tx, { voucherId: till.openingVoucherId as string, userId: admin.id }),
          "till",
        ),
      );
      check(
        "reversing a cash handover voucher is rejected",
        await rejects(
          () => reversePostedVoucher(tx, { voucherId: closed.handoverVoucherId as string, userId: admin.id }),
          "till",
        ),
      );
      check(
        "reversing a cash voucher with no open till is rejected",
        await rejects(() => reversePostedVoucher(tx, { voucherId: cashSale.voucherId, userId: admin.id }), "open the till"),
      );

      const till2 = await openTill(tx, {
        openingFloatPaisa: 50000,
        openingDenomsJson: null,
        sourceAccountId: acc(CODES.PETTY_CASH),
        userId: admin.id,
      });
      const till2Close = await closeTill(tx, {
        sessionId: till2.id,
        actualCashPaisa: 45000,
        closingDenomsJson: null,
        destinationAccountId: acc(CODES.PETTY_CASH),
        userId: admin.id,
      });
      check(
        "fixture: short till close posts a TILL_CLOSE voucher",
        till2Close.closeVoucherId !== null && till2Close.differencePaisa === -5000,
      );
      check(
        "till close vouchers cannot be reversed",
        await rejects(
          () => reversePostedVoucher(tx, { voucherId: till2Close.closeVoucherId as string, userId: admin.id }),
          "till close",
        ),
      );

      const till3 = await openTill(tx, {
        openingFloatPaisa: 50000,
        openingDenomsJson: null,
        sourceAccountId: acc(CODES.PETTY_CASH),
        userId: admin.id,
      });
      const revCashSale = await reversePostedVoucher(tx, { voucherId: cashSale.voucherId, userId: admin.id });
      const till3Moves = await tillMoves(till3.id);
      const expectedTill3 = expectedCashPaisa(till3.openingFloatPaisa, till3Moves);
      check(
        "with a new till open, the cash sale reverses with a REFUND in that till (expected 30000)",
        revCashSale.reversal.type === "REVERSAL" &&
          till3Moves.some((m) => m.type === "REFUND" && m.amountPaisa === 20000 && m.voucherId === revCashSale.reversal.id) &&
          expectedTill3 === 30000,
        JSON.stringify({ expectedTill3, till3Moves }),
      );
      const till3Close = await closeTill(tx, {
        sessionId: till3.id,
        actualCashPaisa: 30000,
        closingDenomsJson: null,
        destinationAccountId: acc(CODES.PETTY_CASH),
        userId: admin.id,
      });
      check("fixture: third till closes with expected 30000", till3Close.differencePaisa === 0);

      const p4 = await createPurchase(tx, {
        vendorId: vendor.id,
        paymentMode: "CREDIT",
        lines: [{ itemId: consumable.id, qtyMilli: 100000, unitCostPaisa: 200 }], // 100 ml @ Rs 2
        userId: admin.id,
      });
      const revP4 = await reversePostedVoucher(tx, { voucherId: p4.voucher.id, userId: admin.id });
      const consumableAfterP4Rev = await consumableRow();
      check(
        "a voucher with no till effect reverses without an open till",
        revP4.reversal.type === "REVERSAL" &&
          consumableAfterP4Rev.stockQtyMilli === 0 &&
          consumableAfterP4Rev.avgCostPaisa === 0 &&
          (await apBalance(vendor.id)) === 0,
        JSON.stringify(consumableAfterP4Rev),
      );

      section("Global invariants");
      const vouchers = await tx.voucher.findMany({ include: { lines: true } });
      const allBalanced = vouchers.every((v) => {
        const dr = v.lines.reduce((s, l) => s + l.debitPaisa, 0);
        const cr = v.lines.reduce((s, l) => s + l.creditPaisa, 0);
        return dr === cr && dr === v.totalPaisa && dr > 0;
      });
      check("every voucher posted in the reversal cycle is balanced", allBalanced, `count=${vouchers.length}`);
      check("voucher numbers are unique", new Set(vouchers.map((v) => v.voucherNo)).size === vouchers.length);
      const reversals = vouchers.filter((v) => v.type === "REVERSAL");
      check(
        "all 7 reversal vouchers stay POSTED and each links to a REVERSED original",
        reversals.length === 7 &&
          reversals.every(
            (r) => r.status === "POSTED" && vouchers.some((o) => o.reversedById === r.id && o.status === "REVERSED"),
          ),
        `reversals=${reversals.length}`,
      );

      throw new Rollback("rollback");
    });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }

  const after = await counts();
  section("Rollback safety");
  check(
    "rolled-back reversal fixtures leave no data behind",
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
