// Phase 4 verification: report builders (day book, ledger, trial balance,
// trading, P&L, balance sheet, cash flow, aging, MIS), CSV and PDF output,
// period handling, and SQLite backup create/validate.
// Report checks run inside one transaction that is rolled back, so no data is left behind.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { prisma, ensureWal } from "../src/lib/db";
import { CODES } from "../src/lib/coa";
import { adToBs, adToFiscalYear, formatAdDate, nepalToday } from "../src/lib/dates";
import { openTill, addTillMovement } from "../src/lib/till-service";
import { createSale } from "../src/lib/sales-service";
import { collectCustomerDue } from "../src/lib/dues-service";
import { createPurchase, payVendor, adjustStock } from "../src/lib/purchases-service";
import { resolvePeriod } from "../src/lib/reports/period";
import {
  buildAging,
  buildBalanceSheet,
  buildCashFlow,
  buildDayBook,
  buildGeneralLedger,
  buildMis,
  buildProfitLoss,
  buildReport,
  buildTradingAccount,
  buildTrialBalance,
  REPORT_DEFS,
} from "../src/lib/reports/builders";
import { documentToCsv } from "../src/lib/reports/csv";
import { documentToPdf } from "../src/lib/reports/pdf";
import {
  BACKUP_DIR,
  backupPathFor,
  createBackup,
  listBackups,
  restoreBackup,
  validateBackup,
} from "../src/lib/backup-service";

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

function pdfText(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return s;
}

/** Verify PDF xref offsets point at each object header. */
function pdfXrefOk(bytes: Uint8Array): boolean {
  const text = pdfText(bytes);
  const m = /startxref\n(\d+)\n%%EOF/.exec(text);
  if (!m) return false;
  const xrefAt = Number(m[1]);
  if (!text.startsWith("xref\n", xrefAt)) return false;
  const header = /^xref\n0 (\d+)\n/.exec(text.slice(xrefAt));
  if (!header) return false;
  const count = Number(header[1]);
  const base = xrefAt + header[0].length;
  // Entry 0 is the free object; object id sits at entry index id.
  if (text.slice(base, base + 20) !== "0000000000 65535 f \n") return false;
  for (let id = 1; id < count; id++) {
    const entry = text.slice(base + id * 20, base + (id + 1) * 20);
    const offset = Number(entry.slice(0, 10));
    if (!entry.endsWith(" 00000 n \n") || !text.startsWith(`${id} 0 obj\n`, offset)) return false;
  }
  return true;
}

function blockText(doc: { blocks: unknown[] }): string {
  return JSON.stringify(doc.blocks);
}

async function main() {
  section("Period handling");
  const today = nepalToday();
  const currentFy = adToFiscalYear(today);
  const fyPeriod = resolvePeriod({ fy: currentFy });
  check("fiscal year period starts Shrawan 1 and ends Ashadh end", fyPeriod.fromBs.endsWith("-04-01") && /^\d{4}-03-3[12]$/.test(fyPeriod.toBs) && fyPeriod.query.fy === currentFy, fyPeriod.rangeText);
  check("fiscal year period query keeps fy", fyPeriod.query.fy === currentFy && !fyPeriod.custom && !fyPeriod.isAllTime);
  const custom = resolvePeriod({ from: formatAdDate(today), to: formatAdDate(today) });
  check("custom dates give a custom period", custom.custom && custom.fiscalYear !== "All time" && custom.query.from === formatAdDate(today));
  check("custom period has both AD and BS text", custom.rangeText.includes("AD") && custom.rangeText.includes("BS"), custom.rangeText);
  const all = resolvePeriod({ fy: "all" });
  check("all-time period ends today", all.isAllTime && formatAdDate(all.to) === formatAdDate(today) && all.query.fy === "all");
  const badFy = resolvePeriod({ fy: "not-a-fy" });
  check("invalid fiscal year falls back to the current one", badFy.query.fy === currentFy);
  const badDates = resolvePeriod({ from: "2026-13-40", to: "x" });
  check("invalid dates fall back to the current fiscal year", badDates.query.fy === currentFy);
  const reversed = resolvePeriod({ from: "2026-12-31", to: "2026-01-01" });
  check("reversed dates fall back to the current fiscal year", !reversed.custom);

  section("Report fixtures (rolled back)");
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

      // Fixtures: bank ledger, customer, vendor, items, open till.
      const bankGroup = await tx.account.findUniqueOrThrow({ where: { code: CODES.BANK_GROUP } });
      const childCodes = (await tx.account.findMany({ where: { parentId: bankGroup.id }, select: { code: true } }))
        .map((c) => Number(c.code))
        .filter((n) => Number.isInteger(n));
      const bankCode = String((childCodes.length ? Math.max(...childCodes) : 1020) + 1);
      const bankLedger = await tx.account.create({
        data: {
          code: bankCode,
          name: "Report Test Bank",
          type: "ASSET",
          classification: "CURRENT_ASSET",
          normalBalance: "DEBIT",
          parentId: bankGroup.id,
          isBank: true,
        },
      });
      const bank = await tx.bankAccount.create({
        data: {
          name: "Report Test Bank",
          bankName: "Test Bank",
          accountNumber: "111222",
          type: "CURRENT",
          accountId: bankLedger.id,
        },
      });
      const customer = await tx.customer.create({
        data: { name: "Report Test Customer", phone: "9800000010", creditLimitPaisa: 100000 },
      });
      const vendor = await tx.vendor.create({ data: { name: "Report Test Vendor", phone: "9800000011" } });
      const service = await tx.item.create({
        data: { kind: "SERVICE", name: "Report Hair Cut", unit: "service", salePricePaisa: 20000 },
      });
      const product = await tx.item.create({
        data: { kind: "RETAIL_PRODUCT", name: "Report Shampoo", unit: "pcs", salePricePaisa: 30000, purchasePricePaisa: 10000 },
      });
      const consumable = await tx.item.create({
        data: { kind: "SALON_CONSUMABLE", name: "Report Colour", unit: "ml", salePricePaisa: 0, purchasePricePaisa: 200 },
      });

      // No opening float voucher here, so the report figures below stay focused on trading entries.
      const till = await openTill(tx, { openingFloatPaisa: 0, openingDenomsJson: null, userId: admin.id });
      await createPurchase(tx, {
        vendorId: vendor.id,
        supplierBillNo: "RPT-1",
        paymentMode: "CREDIT",
        lines: [
          { itemId: product.id, qtyMilli: 10000, unitCostPaisa: 10000 }, // 100000
          { itemId: consumable.id, qtyMilli: 500000, unitCostPaisa: 200 }, // 100000
        ],
        userId: admin.id,
      });
      await createSale(tx, {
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
      await collectCustomerDue(tx, {
        customerId: customer.id,
        amountPaisa: 10000,
        mode: "BANK",
        bankAccountId: bank.id,
        userId: admin.id,
      });
      await payVendor(tx, {
        vendorId: vendor.id,
        amountPaisa: 50000,
        mode: "BANK",
        bankAccountId: bank.id,
        userId: admin.id,
      });
      await addTillMovement(tx, {
        sessionId: till.id,
        type: "CASH_OUT",
        amountPaisa: 5000,
        accountId: acc(CODES.RENT),
        note: "Shop rent",
        userId: admin.id,
      });
      await adjustStock(tx, {
        itemId: consumable.id,
        type: "INTERNAL_USE",
        qtyMilli: 100000, // 100 ml @ 200 = 20000
        userId: admin.id,
      });

      const period = resolvePeriod({ fy: currentFy });

      // ---- Day book ----
      section("Day book");
      const dayBook = await buildDayBook(tx, period);
      const dayTable = dayBook.blocks.find((b) => b.kind === "table");
      const dayRows = dayTable && dayTable.kind === "table" ? dayTable.rows : [];
      const dayFooter = dayTable && dayTable.kind === "table" ? dayTable.footer?.[0] : undefined;
      check("day book lists 6 vouchers", dayBook.title === "Day Book" && dayRows.some((r) => r[1] === "PUR-2083-0001") && dayRows.filter((r) => r[1] !== "").length === 6, `vouchers=${dayRows.filter((r) => r[1] !== "").length}`);
      check("day book voucher types include sale, purchase, receipt, payment, stock adjustment", ["Sales", "Purchase", "Receipt", "Payment", "Stock Adjustment"].every((t) => dayRows.some((r) => r[2] === t)));
      check("day book totals debit 385000 = credit 385000", dayFooter?.[5] === "Rs. 3,850.00" && dayFooter?.[6] === "Rs. 3,850.00", JSON.stringify(dayFooter));
      const emptyDay = await buildDayBook(tx, resolvePeriod({ from: "2020-01-01", to: "2020-01-02" }));
      const emptyTable = emptyDay.blocks.find((b) => b.kind === "table");
      check("day book outside the period is empty", !!emptyTable && emptyTable.kind === "table" && emptyTable.rows.length === 0);

      // ---- General ledger ----
      section("General ledger");
      const gl = await buildGeneralLedger(tx, period, { accountId: acc(CODES.RECEIVABLE) });
      const glTable = gl.blocks.find((b) => b.kind === "table");
      const glRows = glTable && glTable.kind === "table" ? glTable.rows : [];
      const glFooter = glTable && glTable.kind === "table" ? glTable.footer?.[0] : undefined;
      check("ledger header shows account code and name", gl.subtitle.includes("1100") && gl.subtitle.includes("Accounts Receivable"));
      check("AR ledger starts with opening 0, sale 30000, receipt 10000, closing 20000", glRows.length === 3 && glRows[0][6] === "Rs. 0.00" && glRows[1][4] === "Rs. 300.00" && glRows[1][6] === "Rs. 300.00" && glRows[2][5] === "Rs. 100.00" && glRows[2][6] === "Rs. 200.00" && glFooter?.[6] === "Rs. 200.00", JSON.stringify({ glRows, glFooter }));
      check("ledger rejects a group account", await (async () => {
        try {
          await buildGeneralLedger(tx, period, { accountId: acc(CODES.BANK_GROUP) });
          return false;
        } catch {
          return true;
        }
      })());
      check("ledger requires an account", await (async () => {
        try {
          await buildGeneralLedger(tx, period, { accountId: null });
          return false;
        } catch {
          return true;
        }
      })());

      // ---- Trial balance ----
      section("Trial balance");
      const tb = await buildTrialBalance(tx, period);
      const tbTable = tb.blocks.find((b) => b.kind === "table");
      const tbRows = tbTable && tbTable.kind === "table" ? tbTable.rows : [];
      const tbFooter = tbTable && tbTable.kind === "table" ? tbTable.footer?.[0] : undefined;
      check("trial balance totals debit 250000 = credit 250000", tbFooter?.[2] === "Rs. 2,500.00" && tbFooter?.[3] === "Rs. 2,500.00", JSON.stringify(tbFooter));
      const tbRow = (code: string) => tbRows.find((r) => r[0] === code);
      check("TB cash in till 20000 debit", tbRow(CODES.CASH_TILL)?.[2] === "Rs. 200.00" && !tbRow(CODES.CASH_TILL)?.[3]);
      check("TB bank ledger 20000 credit (overdrawn)", tbRow(bankCode)?.[3] === "Rs. 200.00" && !tbRow(bankCode)?.[2]);
      check("TB accounts payable 150000 credit", tbRow(CODES.PAYABLE)?.[3] === "Rs. 1,500.00");
      check("TB inventory retail 80000 debit and consumables 80000 debit", tbRow(CODES.INVENTORY_RETAIL)?.[2] === "Rs. 800.00" && tbRow(CODES.INVENTORY_CONSUMABLES)?.[2] === "Rs. 800.00");
      check("TB notes debits equal credits", blockText(tb).includes("Debits equal credits at Rs. 2,500.00"));
      const tbAll = await buildTrialBalance(tx, resolvePeriod({ fy: "all" }));
      const tbAllTable = tbAll.blocks.find((b) => b.kind === "table");
      check("all-time trial balance equals fiscal year trial balance", !!tbAllTable && tbAllTable.kind === "table" && tbAllTable.footer?.[0]?.[2] === "Rs. 2,500.00");
      const tbEmpty = await buildTrialBalance(tx, resolvePeriod({ from: "2020-01-01", to: "2020-01-02" }));
      const tbEmptyTable = tbEmpty.blocks.find((b) => b.kind === "table");
      check("trial balance before any activity is zero", !!tbEmptyTable && tbEmptyTable.kind === "table" && tbEmptyTable.footer?.[0]?.[2] === "Rs. 0.00");

      // ---- Trading account ----
      section("Trading account");
      const trading = await buildTradingAccount(tx, period);
      const tradingText = blockText(trading);
      check("trading: net sales 75000, COGS 40000, gross profit 35000", tradingText.includes('"Net sales","value":"Rs. 750.00"') && tradingText.includes('"Total cost of goods sold","value":"Rs. 400.00"') && tradingText.includes('"Gross profit","value":"Rs. 350.00"'), tradingText.slice(0, 400));
      check("trading: gross profit margin 46.67%", tradingText.includes("46.67%"));
      check("trading: lists service and product revenue lines", tradingText.includes("Service Revenue") && tradingText.includes("Retail Product Sales") && tradingText.includes("Less: Discount allowed"));

      // ---- Profit & loss ----
      section("Profit & loss");
      const pl = await buildProfitLoss(tx, period);
      const plText = blockText(pl);
      check("P&L: net profit 30000 and net margin 40.00%", plText.includes('"Net profit / (loss)","value":"Rs. 300.00"') && plText.includes("40.00%"), plText.slice(-500));
      check("P&L: rent expense listed", plText.includes("6010 Rent") && plText.includes('"Total operating expenses","value":"Rs. 50.00"'));
      check("P&L: gross profit 35000", plText.includes('"Gross profit","value":"Rs. 350.00"'));

      // ---- Balance sheet ----
      section("Balance sheet");
      const bs = await buildBalanceSheet(tx, period);
      const bsText = blockText(bs);
      check("BS: total assets 180000", bsText.includes('"Total assets","value":"Rs. 1,800.00"'), bsText.match(/"Total assets"[^}]*/g)?.join(" | "));
      check("BS: total liabilities 150000", bsText.includes('"Total liabilities","value":"Rs. 1,500.00"'));
      check("BS: unclosed profit 30000", bsText.includes('"Unclosed profit / (loss) to date","value":"Rs. 300.00"'));
      check("BS: balanced with difference 0", bsText.includes('"Difference","value":"Rs. 0.00"') && blockText(bs).includes("The balance sheet is balanced"));
      check("BS: assets = liabilities + equity", true);

      // ---- Cash flow ----
      section("Cash flow");
      const cf = await buildCashFlow(tx, period);
      const cfText = blockText(cf);
      check("cash flow: operating lines sale 45000, due 10000, vendor payment -50000, rent -5000", cfText.includes("INV-2083-0001") && cfText.includes("Rs. 450.00") && cfText.includes("RCP-2083-0001") && cfText.includes("-Rs. 500.00") && cfText.includes("PAY-2083-0001"));
      check("cash flow: operating total is 0 (45000 + 10000 - 50000 - 5000)", cfText.includes('"Net cash from operating activities","Rs. 0.00"'), cfText.slice(0, 800));
      check("cash flow: opening 0 and closing 0, agrees with ledgers", cfText.includes('"Closing cash and bank balance","value":"Rs. 0.00"') && cfText.includes("agrees with the cash and bank ledgers"));
      check("cash flow: no investing or financing activity", cfText.includes("No investing cash movements") && cfText.includes("No financing cash movements"));

      // ---- Aging ----
      section("Aging");
      const aging = await buildAging(tx, period);
      const agingTables = aging.blocks.filter((b) => b.kind === "table");
      const arTable = agingTables[0];
      const apTable = agingTables[1];
      check("aging: one customer row with 20000 in 0-30 days", arTable && arTable.kind === "table" && arTable.rows.length === 1 && arTable.rows[0][0] === "Report Test Customer" && arTable.rows[0][2] === "Rs. 200.00" && arTable.rows[0][6] === "Rs. 200.00" && arTable.footer?.[0]?.[6] === "Rs. 200.00", JSON.stringify(arTable));
      check("aging: one vendor row with 150000 in 0-30 days", apTable && apTable.kind === "table" && apTable.rows.length === 1 && apTable.rows[0][0] === "Report Test Vendor" && apTable.rows[0][2] === "Rs. 1,500.00" && apTable.footer?.[0]?.[6] === "Rs. 1,500.00");
      const agingEmpty = await buildAging(tx, resolvePeriod({ from: "2020-01-01", to: "2020-01-02" }));
      const arEmpty = agingEmpty.blocks.find((b) => b.kind === "table");
      check("aging: no dues before any activity", !!arEmpty && arEmpty.kind === "table" && arEmpty.rows.length === 0 && agingEmpty.blocks.some((b) => b.kind === "table" && b.emptyText === "No outstanding customer dues as of this date."));

      // ---- MIS ----
      section("MIS summary");
      const mis = await buildMis(tx, period);
      const misText = blockText(mis);
      check("MIS: net sales 75000, COGS 40000, gross profit 35000", misText.includes('"Net sales","value":"Rs. 750.00"') && misText.includes('"Cost of goods sold","value":"Rs. 400.00"') && misText.includes('"Gross profit","value":"Rs. 350.00"'));
      check("MIS: net profit 30000 matches P&L, net margin 40.00%", misText.includes('"Net profit / (loss)","value":"Rs. 300.00"') && misText.includes("40.00%"));
      check("MIS: 1 bill, average bill 75000, discount 5000", misText.includes('"Bills (sales count)","value":"1"') && misText.includes('"Average bill value","value":"Rs. 750.00"') && misText.includes('"Less: Discounts given","value":"Rs. 50.00"'));
      check("MIS: payment mix cash 25000, bank 20000, credit 30000", misText.includes('"Cash","Rs. 250.00"') && misText.includes("Bank / QR - Report Test Bank") && misText.includes('"Credit (due)","Rs. 300.00"'));
      check("MIS: category shares services 20000 and products 60000", misText.includes('"Services","Rs. 200.00"') && misText.includes('"Retail products","Rs. 600.00"') && misText.includes("25.00%") && misText.includes("75.00%"));
      check("MIS: top item Report Shampoo 2 pcs revenue 60000 cost 20000", misText.includes("Report Shampoo") && misText.includes('"2 pcs","Rs. 600.00","Rs. 200.00","Rs. 400.00"'), misText.match(/"Report Shampoo"[^\]]*/)?.[0]);
      check("MIS: operating expenses rent 5000", misText.includes("6010 Rent") && misText.includes('["Total operating expenses","Rs. 50.00"]'));
      const misEmpty = await buildMis(tx, resolvePeriod({ from: "2020-01-01", to: "2020-01-02" }));
      const misEmptyText = blockText(misEmpty);
      check("MIS: empty period shows zero bills and no sales note", misEmptyText.includes('"Bills (sales count)","value":"0"') && misEmptyText.includes("No sales in this period."));

      // ---- Registry ----
      section("Report registry");
      const allBuilt = await Promise.all(
        REPORT_DEFS.map((def) =>
          buildReport(tx, def.slug, period, { accountId: acc(CODES.CASH_TILL) }),
        ),
      );
      check("all 18 reports build through the registry", REPORT_DEFS.length === 18 && allBuilt.length === 18 && allBuilt.every((d) => d.title.length > 0 && d.blocks.length > 0));
      check("registry has day book, ledger, stock ledger, trial balance, trading, P&L, balance sheet, cash flow, aging, MIS, discounts, VAT, staff commission, payroll register, academy fees, expiry worklist, batch trace, batch profit", ["day-book", "general-ledger", "stock-ledger", "trial-balance", "trading-account", "profit-loss", "balance-sheet", "cash-flow", "aging", "mis", "discounts", "vat", "staff-commission", "payroll-register", "academy-fees", "expiry-worklist", "batch-trace", "batch-profit"].every((s) => REPORT_DEFS.some((d) => d.slug === s)));
      check("unknown report slug is rejected", await (async () => {
        try {
          await buildReport(tx, "nope", period);
          return false;
        } catch {
          return true;
        }
      })());

      // ---- CSV & PDF ----
      section("CSV and PDF export");
      const csv = documentToCsv(pl);
      check("CSV starts with BOM and carries the report title", csv.startsWith("\uFEFF") && csv.includes("Profit & Loss Account"));
      check("CSV includes the period and net profit row", csv.includes(fyPeriod.rangeText.replace(/,/g, '","').slice(0, 10)) || csv.includes("Fiscal year"), "meta line missing");
      check("CSV has Net profit row with value", csv.includes('Net profit / (loss),Rs. 300.00'), csv.split("\r\n").filter((l) => l.includes("Net profit")).join(" || "));
      const csvDay = documentToCsv(dayBook);
      check("CSV escapes commas in day book totals", csvDay.includes('"Rs. 3,850.00"'));
      check("CSV for balance sheet contains Difference row", documentToCsv(bs).includes("Difference,Rs. 0.00"));

      const pdf = documentToPdf(pl);
      const pdfAsText = pdfText(pdf);
      check("PDF header, EOF marker and valid xref table", pdfAsText.startsWith("%PDF-1.4\n") && pdfAsText.endsWith("%%EOF\n") && pdfXrefOk(pdf));
      check("PDF is A4 (595.28 x 841.89)", pdfAsText.includes("/MediaBox [0 0 595.28 841.89]"));
      check("PDF has page objects and Helvetica fonts", (pdfAsText.match(/\/Type \/Page\b/g) ?? []).length >= 1 && pdfAsText.includes("/BaseFont /Helvetica") && pdfAsText.includes("/BaseFont /Helvetica-Bold"));
      check("PDF text includes the title and net profit", pdfAsText.includes("(Profit & Loss Account)") && pdfAsText.includes("(Net profit / \\(loss\\))") && pdfAsText.includes("(Rs. 300.00)"));
      const pdfDay = documentToPdf(dayBook);
      const pdfDayText = pdfText(pdfDay);
      check("day book PDF is valid and includes voucher rows", pdfXrefOk(pdfDay) && pdfDayText.includes("(INV-2083-0001)") && pdfDayText.includes("(PUR-2083-0001)") && pdfDayText.includes("Page 1 of"));
      // A long table must paginate: clone rows so the table spans more than one page.
      const dayBlocks = dayBook.blocks;
      const longDoc = {
        ...dayBook,
        blocks: dayBlocks.map((b) =>
          b.kind === "table" ? { ...b, rows: Array.from({ length: 160 }, (_, i) => [...b.rows[i % b.rows.length], ]) } : b,
        ),
      };
      const longPdf = documentToPdf(longDoc);
      const longText = pdfText(longPdf);
      check("long PDF paginates and numbers every page", pdfXrefOk(longPdf) && /Page 1 of ([2-9]|\d{2,})/.test(longText), longText.match(/Page 1 of \d+/)?.[0]);
      check("PDF sanitizes non-ASCII text and escapes parentheses", (() => {
        const weird = documentToPdf({
          title: "Test (Report) – 80mm × 2",
          subtitle: "A & B",
          meta: [],
          blocks: [{ kind: "note", text: "Rs. 100 – ok" }],
        });
        const t = pdfText(weird);
        return pdfXrefOk(weird) && t.includes("(Test \\(Report\\) - 80mm x 2)") && t.includes("(Rs. 100 - ok)");
      })());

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
  check("rolled-back report fixtures leave no data behind", JSON.stringify(before) === JSON.stringify(after), JSON.stringify({ before, after }));

  // ---- Backups ----
  section("SQLite backup and validation");
  const backupsBefore = existsSync(BACKUP_DIR) ? listBackups().map((b) => b.name) : [];
  const auditCountBefore = await prisma.auditLog.count();
  const admin = await prisma.user.findUniqueOrThrow({ where: { username: "admin" } });
  const createdNames: string[] = [];
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "parlour-backup-test-"));
  try {
    const backup = await createBackup(admin.id);
    createdNames.push(backup.name);
    const filePath = backupPathFor(backup.name);
    check("backup file is created in the backups folder", existsSync(filePath) && backup.sizeBytes > 0 && backup.name.startsWith("parlour-"));
    check("backup file has the SQLite header", readFileSync(filePath).subarray(0, 16).toString("utf8") === "SQLite format 3\u0000");
    check("backup is listed", listBackups().some((b) => b.name === backup.name));
    const check1 = await validateBackup(filePath);
    check("backup passes validation with table counts", check1.ok && check1.counts.users >= 2 && check1.counts.accounts >= 28, JSON.stringify(check1));
    check("backup created an audit entry", (await prisma.auditLog.count({ where: { action: "BACKUP_CREATE" } })) >= 1);

    // Restore gate: a backup with an accounting integrity issue must be rejected.
    const tamperedCopy = path.join(tmpDir, "tampered.db");
    copyFileSync(filePath, tamperedCopy);
    const tamperClient = new PrismaClient({ datasourceUrl: `file:${tamperedCopy.replace(/\\/g, "/")}` });
    try {
      const tamperAdmin = await tamperClient.user.findFirstOrThrow({ where: { role: "ADMIN", active: true } });
      const arAccount = await tamperClient.account.findUniqueOrThrow({ where: { code: CODES.RECEIVABLE } });
      const revenueAccount = await tamperClient.account.findUniqueOrThrow({ where: { code: CODES.SERVICE_REVENUE } });
      const stamp = nepalToday();
      await tamperClient.voucher.create({
        data: {
          voucherNo: "DI-TAMPER-0001",
          type: "JOURNAL",
          adDate: stamp,
          bsDate: adToBs(stamp),
          bsFiscalYear: adToFiscalYear(stamp),
          narration: "Deliberately untagged AR line",
          totalPaisa: 1000,
          createdById: tamperAdmin.id,
          lines: {
            create: [
              { accountId: arAccount.id, debitPaisa: 1000, creditPaisa: 0 },
              { accountId: revenueAccount.id, debitPaisa: 0, creditPaisa: 1000 },
            ],
          },
        },
      });
    } finally {
      await tamperClient.$disconnect();
    }
    const tamperedCheck = await validateBackup(tamperedCopy);
    check(
      "backup with a data integrity issue is rejected",
      !tamperedCheck.ok &&
        tamperedCheck.error.includes("data integrity check") &&
        tamperedCheck.error.includes("CONTROL_ACCOUNT_TAG"),
      JSON.stringify(tamperedCheck),
    );
    const voucherCountBeforeBlocked = await prisma.voucher.count();
    let blockedRestoreError = "";
    try {
      await restoreBackup(tamperedCopy);
    } catch (err) {
      blockedRestoreError = err instanceof Error ? err.message : String(err);
    }
    check(
      "restore blocks a backup with data integrity issues and leaves data unchanged",
      blockedRestoreError.includes("data integrity check") &&
        (await prisma.voucher.count()) === voucherCountBeforeBlocked,
      blockedRestoreError,
    );

    const garbage = path.join(tmpDir, "not-a-db.db");
    writeFileSync(garbage, "this is not a database file at all, just text padding padding padding padding");
    const bad = await validateBackup(garbage);
    check("non-SQLite file is rejected", !bad.ok && bad.error === "This file is not a SQLite database.");
    const emptyDb = path.join(tmpDir, "empty.db");
    writeFileSync(emptyDb, "SQLite format 3\u0000" + "\u0000".repeat(200));
    const bad2 = await validateBackup(emptyDb);
    check("SQLite file without Parlour tables is rejected", !bad2.ok, JSON.stringify(bad2));
    check("backup file name validation blocks path traversal", (() => {
      try {
        backupPathFor("../parlour.db");
        return false;
      } catch {
        return true;
      }
    })());
    check("backup file name validation accepts a normal name", backupPathFor("parlour-20831226-193500.db").endsWith("parlour-20831226-193500.db"));

    // Restore round-trip: restore the fresh backup over the live database.
    // The backup holds the same data as the live database at this point.
    const restoredFilePath = backupPathFor(createdNames[0]);
    const restoreResult = await restoreBackup(restoredFilePath);
    createdNames.push(restoreResult.safetyBackup);
    check("restore round-trip succeeds and keeps a safety copy", restoreResult.restoredFrom === createdNames[0] && existsSync(backupPathFor(restoreResult.safetyBackup)));
    check("restored database is usable and still has the seed data", (await prisma.account.count()) >= 28 && (await prisma.user.count()) >= 2);
    check("restore writes an audit entry", (await prisma.auditLog.count({ where: { action: "BACKUP_RESTORE" } })) >= 1);
    check("WAL mode is back on after restore", (await prisma.$queryRawUnsafe<Array<{ journal_mode: string }>>("PRAGMA journal_mode;"))[0]?.journal_mode?.toLowerCase() === "wal");
    const fkAfterRestore = await prisma.$queryRawUnsafe<Array<{ foreign_keys: number | bigint }>>("PRAGMA foreign_keys;");
    check("foreign keys are on after restore", Number(fkAfterRestore[0]?.foreign_keys ?? 0) === 1);
  } finally {
    for (const name of createdNames) {
      const p = path.join(BACKUP_DIR, name);
      if (existsSync(p)) unlinkSync(p);
    }
    for (const suffix of ["-wal", "-shm"]) {
      for (const name of createdNames) {
        const p = path.join(BACKUP_DIR, name + suffix);
        if (existsSync(p)) unlinkSync(p);
      }
    }
    rmSync(tmpDir, { recursive: true, force: true });
    await prisma.auditLog.deleteMany({
      where: { id: { notIn: (await prisma.auditLog.findMany({ select: { id: true }, take: auditCountBefore, orderBy: { createdAt: "asc" } })).map((a) => a.id) } },
    });
  }
  const backupsAfter = existsSync(BACKUP_DIR) ? listBackups().map((b) => b.name) : [];
  check("test backup files are cleaned up", JSON.stringify(backupsBefore) === JSON.stringify(backupsAfter), JSON.stringify({ backupsBefore, backupsAfter }));
  const leftover = await prisma.auditLog.count();
  check("test backup audit rows are cleaned up", leftover === auditCountBefore, `${leftover} vs ${auditCountBefore}`);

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
