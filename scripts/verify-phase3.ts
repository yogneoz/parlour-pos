// Phase 3 verification: posting engine, weighted average cost, POS split sales,
// due collection, purchases, vendor payments, stock adjustments, reversal.
// Everything runs inside one transaction that is rolled back, so no data is left behind.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { prisma, ensureWal } from "../src/lib/db";
import { CODES } from "../src/lib/coa";
import { openTill } from "../src/lib/till-service";
import { expectedCashPaisa } from "../src/lib/till";
import { qtyValuePaisa, nextWeightedAverage } from "../src/lib/accounting/inventory";
import { reverseVoucher } from "../src/lib/accounting/post";
import { createSale } from "../src/lib/sales-service";
import { collectCustomerDue } from "../src/lib/dues-service";
import { createPurchase, payVendor, adjustStock } from "../src/lib/purchases-service";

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
  section("Inventory valuation maths (integer, no floats)");
  {
    check("10 units @ Rs 100 = 100000 paisa", qtyValuePaisa(10000, 10000) === 100000);
    check("2 units @ 10667 paisa = 21334 paisa", qtyValuePaisa(2000, 10667) === 21334);
    check("100 ml @ 200 paisa/100ml = 20000 paisa", qtyValuePaisa(100000, 200) === 20000);
    check("0.5 unit @ 3 paisa = 2 paisa (round half up)", qtyValuePaisa(500, 3) === 2);
    const wac = nextWeightedAverage({
      stockQtyMilli: 10000,
      avgCostPaisa: 10000,
      inQtyMilli: 5000,
      inValuePaisa: 60000,
    });
    check("WAC: 10 @ 100 + 5 @ 120 = 15 @ 106.67", wac.stockQtyMilli === 15000 && wac.avgCostPaisa === 10667, JSON.stringify(wac));
    const first = nextWeightedAverage({ stockQtyMilli: 0, avgCostPaisa: 0, inQtyMilli: 3000, inValuePaisa: 45000 });
    check("first purchase sets WAC (3 units, 45000 paisa -> 15000)", first.avgCostPaisa === 15000 && first.stockQtyMilli === 3000);
    const zeroStock = nextWeightedAverage({ stockQtyMilli: 2000, avgCostPaisa: 0, inQtyMilli: 1000, inValuePaisa: 20000 });
    check("uncosted stock spreads new value over total qty (3 units, 20000 -> 6667)", zeroStock.avgCostPaisa === 6667, String(zeroStock.avgCostPaisa));
  }

  section("Sale, purchase and payment cycle (rolled back)");
  await ensureWal();

  const before = {
    sales: await prisma.sale.count(),
    purchases: await prisma.purchase.count(),
    customers: await prisma.customer.count(),
    vendors: await prisma.vendor.count(),
    items: await prisma.item.count(),
    banks: await prisma.bankAccount.count(),
    vouchers: await prisma.voucher.count(),
    tills: await prisma.tillSession.count(),
    audits: await prisma.auditLog.count(),
  };

  try {
    await prisma.$transaction(async (tx) => {
      const admin = await tx.user.findUniqueOrThrow({ where: { username: "admin" } });
      const byCode = new Map((await tx.account.findMany()).map((a) => [a.code, a.id]));
      const acc = (code: string) => byCode.get(code)!;

      // ---- Fixtures ----
      const bankGroup = await tx.account.findUniqueOrThrow({ where: { code: CODES.BANK_GROUP } });
      const childCodes = (await tx.account.findMany({ where: { parentId: bankGroup.id }, select: { code: true } }))
        .map((c) => Number(c.code))
        .filter((n) => Number.isInteger(n));
      const bankCode = String((childCodes.length ? Math.max(...childCodes) : 1020) + 1);
      const bankLedger = await tx.account.create({
        data: {
          code: bankCode,
          name: "Test Bank - Current",
          type: "ASSET",
          classification: "CURRENT_ASSET",
          normalBalance: "DEBIT",
          parentId: bankGroup.id,
          isBank: true,
        },
      });
      const bank = await tx.bankAccount.create({
        data: {
          name: "Test Bank - Current",
          bankName: "Test Bank",
          accountNumber: "000111222",
          type: "CURRENT",
          accountId: bankLedger.id,
        },
      });
      const customer = await tx.customer.create({
        data: { name: "Test Customer", phone: "9800000000", creditLimitPaisa: 100000 },
      });
      const vendor = await tx.vendor.create({ data: { name: "Test Vendor" } });
      const service = await tx.item.create({
        data: { kind: "SERVICE", name: "Hair Cut", unit: "service", salePricePaisa: 20000 },
      });
      const product = await tx.item.create({
        data: { kind: "RETAIL_PRODUCT", name: "Shampoo", unit: "pcs", salePricePaisa: 30000, purchasePricePaisa: 10000 },
      });
      const consumable = await tx.item.create({
        data: { kind: "SALON_CONSUMABLE", name: "Hair Colour", unit: "ml", salePricePaisa: 0, purchasePricePaisa: 200 },
      });

      // POS before a till is open must fail.
      check(
        "sale rejected when no till is open",
        await rejects(
          () =>
            createSale(tx, {
              cashierId: admin.id,
              items: [{ itemId: service.id, qtyMilli: 1000 }],
              discountPaisa: 0,
              payments: [{ mode: "CASH", amountPaisa: 20000 }],
            }),
          "open the till",
        ),
      );

      const till = await openTill(tx, {
        openingFloatPaisa: 100000,
        openingDenomsJson: null,
        sourceAccountId: acc(CODES.PETTY_CASH),
        userId: admin.id,
      });

      // ---- Purchase 1: credit ----
      const p1 = await createPurchase(tx, {
        vendorId: vendor.id,
        supplierBillNo: "V-101",
        paymentMode: "CREDIT",
        lines: [
          { itemId: product.id, qtyMilli: 10000, unitCostPaisa: 10000 }, // 10 pcs @ Rs 100
          { itemId: consumable.id, qtyMilli: 500000, unitCostPaisa: 200 }, // 500 ml @ Rs 2
        ],
        userId: admin.id,
      });
      check("purchase 1 posts a PURCHASE voucher", p1.voucher.type === "PURCHASE" && /^PUR-\d{4}-\d{4}$/.test(p1.voucher.voucherNo), p1.voucher.voucherNo);
      check("purchase 1 total 200000 paisa", p1.purchase.totalPaisa === 200000);
      const p1Lines = p1.voucher.lines;
      check(
        "purchase 1: Dr Inventory Retail 100000, Dr Inventory Consumables 100000, Cr Accounts Payable 200000",
        p1Lines.some((l) => l.accountId === acc(CODES.INVENTORY_RETAIL) && l.debitPaisa === 100000) &&
          p1Lines.some((l) => l.accountId === acc(CODES.INVENTORY_CONSUMABLES) && l.debitPaisa === 100000) &&
          p1Lines.some((l) => l.accountId === acc(CODES.PAYABLE) && l.creditPaisa === 200000 && l.partyType === "VENDOR" && l.partyId === vendor.id),
      );
      const productAfter1 = await tx.item.findUniqueOrThrow({ where: { id: product.id } });
      const consumableAfter1 = await tx.item.findUniqueOrThrow({ where: { id: consumable.id } });
      check("purchase 1 sets product stock 10 and avg cost 10000", productAfter1.stockQtyMilli === 10000 && productAfter1.avgCostPaisa === 10000, JSON.stringify(productAfter1));
      check("purchase 1 sets consumable stock 500ml and avg cost 200", consumableAfter1.stockQtyMilli === 500000 && consumableAfter1.avgCostPaisa === 200);

      // ---- Purchase 2: cash, updates WAC ----
      const p2 = await createPurchase(tx, {
        vendorId: vendor.id,
        paymentMode: "CASH",
        lines: [{ itemId: product.id, qtyMilli: 5000, unitCostPaisa: 12000 }], // 5 pcs @ Rs 120
        userId: admin.id,
      });
      check("cash purchase credits Cash in Till", p2.voucher.lines.some((l) => l.accountId === acc(CODES.CASH_TILL) && l.creditPaisa === 60000 && l.debitPaisa === 0));
      const productAfter2 = await tx.item.findUniqueOrThrow({ where: { id: product.id } });
      check("purchase 2 moves product to 15 pcs @ 10667 WAC", productAfter2.stockQtyMilli === 15000 && productAfter2.avgCostPaisa === 10667, JSON.stringify(productAfter2));
      const tillAfterCashPurchase = await tx.tillMovement.findMany({ where: { tillSessionId: till.id } });
      check("cash purchase adds a CASH_OUT till movement", tillAfterCashPurchase.some((m) => m.type === "CASH_OUT" && m.amountPaisa === 60000 && m.voucherId === p2.voucher.id));
      check("expected cash after cash purchase = 40000", expectedCashPaisa(till.openingFloatPaisa, tillAfterCashPurchase) === 40000);

      // ---- Vendor payment by bank ----
      const vp = await payVendor(tx, { vendorId: vendor.id, amountPaisa: 50000, mode: "BANK", bankAccountId: bank.id, userId: admin.id });
      check("vendor payment posts a PAYMENT voucher", vp.voucher.type === "PAYMENT" && /^PAY-\d{4}-\d{4}$/.test(vp.voucher.voucherNo));
      check(
        "vendor payment lines: Dr Accounts Payable (vendor) 50000, Cr Bank 50000",
        vp.voucher.lines.some((l) => l.accountId === acc(CODES.PAYABLE) && l.debitPaisa === 50000 && l.partyType === "VENDOR" && l.partyId === vendor.id) &&
          vp.voucher.lines.some((l) => l.accountId === bankLedger.id && l.creditPaisa === 50000),
      );
      check("paying more than the vendor payable is rejected", await rejects(() => payVendor(tx, { vendorId: vendor.id, amountPaisa: 150001, mode: "BANK", bankAccountId: bank.id, userId: admin.id }), "more than"));

      // ---- POS Sale 1: split Cash + Bank + Credit with discount ----
      const sale = await createSale(tx, {
        cashierId: admin.id,
        customerId: customer.id,
        items: [
          { itemId: service.id, qtyMilli: 1000 },
          { itemId: product.id, qtyMilli: 2000 },
        ],
        discountPaisa: 5000,
        payments: [
          { mode: "CASH", amountPaisa: 25000 },
          { mode: "BANK", amountPaisa: 20000, bankAccountId: bank.id },
          { mode: "CREDIT", amountPaisa: 30000 },
        ],
      });
      check("sale invoice number is the SALES voucher number", sale.invoiceNo === sale.voucher.voucherNo && /^INV-\d{4}-0001$/.test(sale.invoiceNo), sale.invoiceNo);
      check("sale totals: subtotal 80000, discount 5000, total 75000", sale.subtotalPaisa === 80000 && sale.discountPaisa === 5000 && sale.totalPaisa === 75000);
      check("sale COGS: 2 x 10667 = 21334", sale.costTotalPaisa === 21334, String(sale.costTotalPaisa));
      const sl = sale.voucher.lines;
      check(
        "sale debits: Cash 25000, Bank 20000, AR 30000 (customer), Discount 5000",
        sl.some((l) => l.accountId === acc(CODES.CASH_TILL) && l.debitPaisa === 25000) &&
          sl.some((l) => l.accountId === bankLedger.id && l.debitPaisa === 20000) &&
          sl.some((l) => l.accountId === acc(CODES.RECEIVABLE) && l.debitPaisa === 30000 && l.partyType === "CUSTOMER" && l.partyId === customer.id) &&
          sl.some((l) => l.accountId === acc(CODES.DISCOUNT_ALLOWED) && l.debitPaisa === 5000),
      );
      check(
        "sale credits: Service revenue 20000, Product sales 60000",
        sl.some((l) => l.accountId === acc(CODES.SERVICE_REVENUE) && l.creditPaisa === 20000) &&
          sl.some((l) => l.accountId === acc(CODES.PRODUCT_SALES) && l.creditPaisa === 60000),
      );
      check(
        "sale COGS lines: Dr COGS 21334, Cr Inventory Retail 21334",
        sl.some((l) => l.accountId === acc(CODES.COGS_RETAIL) && l.debitPaisa === 21334) &&
          sl.some((l) => l.accountId === acc(CODES.INVENTORY_RETAIL) && l.creditPaisa === 21334),
      );
      const productAfterSale = await tx.item.findUniqueOrThrow({ where: { id: product.id } });
      check("sale reduces retail stock to 13 pcs, service stock untouched", productAfterSale.stockQtyMilli === 13000 && productAfterSale.avgCostPaisa === 10667);
      const serviceAfterSale = await tx.item.findUniqueOrThrow({ where: { id: service.id } });
      check("service item keeps zero stock", serviceAfterSale.stockQtyMilli === 0);
      check("sale payments stored as 3 rows", sale.payments.length === 3 && sale.payments.some((p) => p.mode === "CREDIT" && p.amountPaisa === 30000));

      const movesAfterSale = await tx.tillMovement.findMany({ where: { tillSessionId: till.id } });
      check("sale creates one CASH_SALE movement for the cash part only", movesAfterSale.filter((m) => m.type === "CASH_SALE").length === 1 && movesAfterSale.some((m) => m.type === "CASH_SALE" && m.amountPaisa === 25000));
      check("expected cash after sale = 65000", expectedCashPaisa(till.openingFloatPaisa, movesAfterSale) === 65000, String(expectedCashPaisa(till.openingFloatPaisa, movesAfterSale)));
      check("credit sale requires a customer", await rejects(() => createSale(tx, { cashierId: admin.id, items: [{ itemId: service.id, qtyMilli: 1000 }], discountPaisa: 0, payments: [{ mode: "CREDIT", amountPaisa: 20000 }] }), "customer"));
      check(
        "payments not adding up are rejected",
        await rejects(() => createSale(tx, { cashierId: admin.id, items: [{ itemId: service.id, qtyMilli: 1000 }], discountPaisa: 0, payments: [{ mode: "CASH", amountPaisa: 15000 }] }), "add up"),
      );
      check(
        "not enough stock is rejected",
        await rejects(() => createSale(tx, { cashierId: admin.id, items: [{ itemId: product.id, qtyMilli: 14000 }], discountPaisa: 0, payments: [{ mode: "CASH", amountPaisa: 420000 }] }), "not enough stock"),
      );
      check(
        "salon consumables cannot be sold at POS",
        await rejects(() => createSale(tx, { cashierId: admin.id, items: [{ itemId: consumable.id, qtyMilli: 1000 }], discountPaisa: 0, payments: [{ mode: "CASH", amountPaisa: 100 }] }), "consumable"),
      );
      check(
        "credit limit is enforced (due 30000 + credit 80000 > limit 100000)",
        await rejects(() => createSale(tx, { cashierId: admin.id, customerId: customer.id, items: [{ itemId: service.id, qtyMilli: 4000 }], discountPaisa: 0, payments: [{ mode: "CREDIT", amountPaisa: 80000 }] }), "credit limit"),
      );
      check(
        "fractional quantity for a service is rejected",
        await rejects(() => createSale(tx, { cashierId: admin.id, items: [{ itemId: service.id, qtyMilli: 1500 }], discountPaisa: 0, payments: [{ mode: "CASH", amountPaisa: 30000 }] }), "whole number"),
      );

      // ---- Bank-only sale (no cash movement) ----
      const saleBank = await createSale(tx, {
        cashierId: admin.id,
        items: [{ itemId: product.id, qtyMilli: 1000 }],
        discountPaisa: 0,
        payments: [{ mode: "BANK", amountPaisa: 30000, bankAccountId: bank.id }],
      });
      check("bank-only sale has no till movement", (await tx.tillMovement.count({ where: { voucherId: saleBank.voucherId } })) === 0);
      check("bank-only sale invoice number increments", /^INV-\d{4}-0002$/.test(saleBank.invoiceNo), saleBank.invoiceNo);

      // ---- Customer due collection ----
      check("customer due before collection is 30000", (await tx.voucherLine.findMany({ where: { partyType: "CUSTOMER", partyId: customer.id, accountId: acc(CODES.RECEIVABLE) } })).reduce((s, l) => s + l.debitPaisa - l.creditPaisa, 0) === 30000);

      const due1 = await collectCustomerDue(tx, { customerId: customer.id, amountPaisa: 10000, mode: "CASH", note: "Part payment", userId: admin.id });
      check("due collection posts a RECEIPT voucher", due1.voucher.type === "RECEIPT" && /^RCP-\d{4}-\d{4}$/.test(due1.voucher.voucherNo), due1.voucher.voucherNo);
      check(
        "cash due lines: Dr Cash in Till 10000, Cr AR (customer) 10000",
        due1.voucher.lines.some((l) => l.accountId === acc(CODES.CASH_TILL) && l.debitPaisa === 10000) &&
          due1.voucher.lines.some((l) => l.accountId === acc(CODES.RECEIVABLE) && l.creditPaisa === 10000 && l.partyType === "CUSTOMER" && l.partyId === customer.id),
      );
      const movesAfterDue1 = await tx.tillMovement.findMany({ where: { tillSessionId: till.id } });
      check("cash due adds a DUE_COLLECTION movement and expected cash = 75000", movesAfterDue1.some((m) => m.type === "DUE_COLLECTION" && m.amountPaisa === 10000) && expectedCashPaisa(till.openingFloatPaisa, movesAfterDue1) === 75000);

      check("over-collection is rejected (due 20000, pay 20001)", await rejects(() => collectCustomerDue(tx, { customerId: customer.id, amountPaisa: 20001, mode: "BANK", bankAccountId: bank.id, userId: admin.id }), "more than"));

      const due2 = await collectCustomerDue(tx, { customerId: customer.id, amountPaisa: 20000, mode: "BANK", bankAccountId: bank.id, userId: admin.id });
      check(
        "bank due lines: Dr Bank 20000, Cr AR (customer) 20000",
        due2.voucher.lines.some((l) => l.accountId === bankLedger.id && l.debitPaisa === 20000) &&
          due2.voucher.lines.some((l) => l.accountId === acc(CODES.RECEIVABLE) && l.creditPaisa === 20000),
      );
      const dueAfter = (await tx.voucherLine.findMany({ where: { partyType: "CUSTOMER", partyId: customer.id, accountId: acc(CODES.RECEIVABLE) } })).reduce((s, l) => s + l.debitPaisa - l.creditPaisa, 0);
      check("customer due is zero after full collection", dueAfter === 0, String(dueAfter));
      check("collecting when no due is rejected", await rejects(() => collectCustomerDue(tx, { customerId: customer.id, amountPaisa: 100, mode: "BANK", bankAccountId: bank.id, userId: admin.id }), "no outstanding"));

      // ---- Stock adjustment: internal salon use ----
      const adj = await adjustStock(tx, { itemId: consumable.id, type: "INTERNAL_USE", qtyMilli: 100000, note: "Colour used", userId: admin.id });
      check("stock adjustment posts a STOCK_ADJUSTMENT voucher", adj.voucher.type === "STOCK_ADJUSTMENT" && /^STK-\d{4}-\d{4}$/.test(adj.voucher.voucherNo), adj.voucher.voucherNo);
      check("100 ml of consumable @ 200 = 20000 paisa", adj.adjustment.valuePaisa === 20000);
      check(
        "adjustment lines: Dr Direct Salon Consumables 20000, Cr Inventory Consumables 20000",
        adj.voucher.lines.some((l) => l.accountId === acc(CODES.COGS_CONSUMABLES) && l.debitPaisa === 20000) &&
          adj.voucher.lines.some((l) => l.accountId === acc(CODES.INVENTORY_CONSUMABLES) && l.creditPaisa === 20000),
      );
      const consumableAfterAdj = await tx.item.findUniqueOrThrow({ where: { id: consumable.id } });
      check("consumable stock drops to 400 ml", consumableAfterAdj.stockQtyMilli === 400000);
      check("adjusting more than stock is rejected", await rejects(() => adjustStock(tx, { itemId: consumable.id, type: "WASTAGE", qtyMilli: 999000, userId: admin.id }), "not enough stock"));
      check("adjusting a service is rejected", await rejects(() => adjustStock(tx, { itemId: service.id, type: "WASTAGE", qtyMilli: 1000, userId: admin.id }), "do not keep stock"));

      // ---- Reversal voucher ----
      const reversal = await reverseVoucher(tx, { voucherId: due2.voucher.id, userId: admin.id });
      check("reversal voucher type REVERSAL with REV prefix", reversal.type === "REVERSAL" && /^REV-\d{4}-\d{4}$/.test(reversal.voucherNo), reversal.voucherNo);
      check(
        "reversal swaps lines: Dr AR (customer) 20000, Cr Bank 20000",
        reversal.lines.some((l) => l.accountId === acc(CODES.RECEIVABLE) && l.debitPaisa === 20000 && l.partyType === "CUSTOMER" && l.partyId === customer.id) &&
          reversal.lines.some((l) => l.accountId === bankLedger.id && l.creditPaisa === 20000),
      );
      const originalAfter = await tx.voucher.findUniqueOrThrow({ where: { id: due2.voucher.id } });
      check("original voucher marked REVERSED and linked to its reversal", originalAfter.status === "REVERSED" && originalAfter.reversedById === reversal.id);
      check("reversing the same voucher twice is rejected", await rejects(() => reverseVoucher(tx, { voucherId: due2.voucher.id, userId: admin.id }), "already reversed"));
      check("reversing a reversal voucher is rejected", await rejects(() => reverseVoucher(tx, { voucherId: reversal.id, userId: admin.id }), "cannot be reversed"));
      check(
        "customer due is 20000 again after reversal (posted lines net out)",
        (await tx.voucherLine.findMany({ where: { partyType: "CUSTOMER", partyId: customer.id, accountId: acc(CODES.RECEIVABLE) } })).reduce((s, l) => s + l.debitPaisa - l.creditPaisa, 0) === 20000,
      );

      // ---- Global checks ----
      const vouchers = await tx.voucher.findMany({ include: { lines: true } });
      const allBalanced = vouchers.every((v) => {
        const dr = v.lines.reduce((s, l) => s + l.debitPaisa, 0);
        const cr = v.lines.reduce((s, l) => s + l.creditPaisa, 0);
        return dr === cr && dr === v.totalPaisa && dr > 0;
      });
      check("every voucher posted in the cycle is balanced", allBalanced, `count=${vouchers.length}`);
      check("voucher numbers are unique", new Set(vouchers.map((v) => v.voucherNo)).size === vouchers.length);
      check("every voucher has AD and BS dates and a fiscal year", vouchers.every((v) => v.adDate instanceof Date && /^\d{4}-\d{2}-\d{2}$/.test(v.bsDate) && /^\d{4}\/\d{2}$/.test(v.bsFiscalYear)));
      check("every sale, purchase and payment stores dual dates", sale.bsDate.length === 10 && p1.purchase.bsDate.length === 10 && vp.payment.bsDate.length === 10 && adj.adjustment.bsDate.length === 10);

      throw new Rollback("rollback");
    });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }

  const after = {
    sales: await prisma.sale.count(),
    purchases: await prisma.purchase.count(),
    customers: await prisma.customer.count(),
    vendors: await prisma.vendor.count(),
    items: await prisma.item.count(),
    banks: await prisma.bankAccount.count(),
    vouchers: await prisma.voucher.count(),
    tills: await prisma.tillSession.count(),
    audits: await prisma.auditLog.count(),
  };
  section("Rollback safety");
  check("rolled-back test leaves no data behind", JSON.stringify(before) === JSON.stringify(after), JSON.stringify({ before, after }));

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
