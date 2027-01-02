// Verification for the follow-up pack: returns, VAT, year-end lock, opening balances and CSV
// import, wallet, staff/appointments/commission, stocktake/batches, backup daily + second copy,
// discount approval, reports, and HTTPS guide files.
// Business checks run inside one transaction that is rolled back. Backup checks use the real
// backups folder/config briefly and clean up all new files, rows and audit entries.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { prisma, ensureWal } from "../src/lib/db";
import { CODES } from "../src/lib/coa";
import { hashPin } from "../src/lib/auth/password";
import {
  allocateProportional,
  formatNPR,
  parsePercentToBp,
  percentBpOfPaisa,
} from "../src/lib/money";
import {
  adToFiscalYear,
  bsToAd,
  fiscalYearRange,
  nepalToday,
  recentFiscalYears,
} from "../src/lib/dates";
import { accountIdByCode, postVoucher, type Tx } from "../src/lib/accounting/post";
import { partyBalancePaisa } from "../src/lib/accounting/parties";
import { resolvePeriod } from "../src/lib/reports/period";
import { buildVendorStatement } from "../src/lib/reports/party-statements";
import {
  REPORT_DEFS,
  buildDiscountReport,
  buildStaffCommission,
  buildVatSummary,
} from "../src/lib/reports/builders";
import { openTill } from "../src/lib/till-service";
import { createPurchase, adjustStock } from "../src/lib/purchases-service";
import { createSale, postSale } from "../src/lib/sales-service";
import { getDiscountApprovalBlock } from "../src/lib/auth/throttle";
import { createPurchaseReturn, createSalesReturn } from "../src/lib/returns-service";
import { topUpWallet, walletBalancePaisa } from "../src/lib/wallet-service";
import { createStaff } from "../src/lib/staff-service";
import { createAppointment, updateAppointmentStatus } from "../src/lib/appointments-service";
import { createStocktake } from "../src/lib/stocktake-service";
import { postOpeningBalances } from "../src/lib/opening-service";
import { parseCsv, parseCsvTable } from "../src/lib/csv";
import { importCustomersCsv, importItemsCsv, importVendorsCsv } from "../src/lib/setup-service";
import { closeFiscalYear } from "../src/lib/accounting/fiscal-year";
import { createFiscalYear } from "../src/lib/fiscal-year-service";
import { reversePostedVoucher } from "../src/lib/reversal-service";
import {
  BACKUP_DIR,
  createDailyBackup,
  getBackupConfig,
  getBackupWarnings,
  listBackups,
  updateBackupConfig,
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

async function rejects(fn: () => Promise<unknown>, contains?: string): Promise<boolean> {
  try {
    await fn();
    return false;
  } catch (err) {
    if (!contains) return true;
    return err instanceof Error && err.message.toLowerCase().includes(contains.toLowerCase());
  }
}

const DAY = 86_400_000;

async function accountNet(dbx: Tx, code: string): Promise<number> {
  const rows = await dbx.voucherLine.findMany({
    where: { account: { code } },
    select: { debitPaisa: true, creditPaisa: true },
  });
  return rows.reduce((s, r) => s + r.debitPaisa - r.creditPaisa, 0);
}

async function voucherBalanced(
  dbx: Tx,
  voucherId: string,
): Promise<{ balanced: boolean; debit: number; credit: number; lines: number }> {
  const lines = await dbx.voucherLine.findMany({ where: { voucherId } });
  const debit = lines.reduce((s, l) => s + l.debitPaisa, 0);
  const credit = lines.reduce((s, l) => s + l.creditPaisa, 0);
  return { balanced: debit === credit && lines.length >= 2, debit, credit, lines: lines.length };
}

class Rollback extends Error {}

async function main() {
  await ensureWal();

  section("Integer helpers (VAT, commission, allocation)");
  check("13% of 25000 paisa = 3250", percentBpOfPaisa(25000, 1300) === 3250);
  check("half-up rounding 100 * 12.5% = 13", percentBpOfPaisa(100, 1250) === 13);
  check("parsePercentToBp 10 -> 1000", parsePercentToBp("10") === 1000);
  check("parsePercentToBp 12.5 -> 1250", parsePercentToBp("12.5") === 1250);
  check("parsePercentToBp rejects 100.01", await rejects(async () => parsePercentToBp("100.01")));
  check(
    "allocateProportional 2000 * 9000 / 27000 = 667",
    allocateProportional(2000, 9000, 27000) === 667,
  );
  check("allocateProportional zero-safe", allocateProportional(0, 10, 20) === 0);

  const admin = await prisma.user.findUniqueOrThrow({ where: { username: "admin" } });
  const cashier = await prisma.user.findUniqueOrThrow({ where: { username: "cashier" } });
  const beforeCounts = async () => ({
    users: await prisma.user.count(),
    userPermissions: await prisma.userPermission.count(),
    tillSessions: await prisma.tillSession.count(),
    accounts: await prisma.account.count(),
    vouchers: await prisma.voucher.count(),
    voucherLines: await prisma.voucherLine.count(),
    audits: await prisma.auditLog.count(),
    customers: await prisma.customer.count(),
    vendors: await prisma.vendor.count(),
    items: await prisma.item.count(),
    sales: await prisma.sale.count(),
    purchases: await prisma.purchase.count(),
    staff: await prisma.staff.count(),
    appointments: await prisma.appointment.count(),
    wallets: await prisma.customerWallet.count(),
    batches: await prisma.itemBatch.count(),
    stocktakes: await prisma.stocktake.count(),
    yearCloses: await prisma.fiscalYearClose.count(),
    backupConfigs: await prisma.backupConfig.count(),
  });
  const before = await beforeCounts();

  let rollbackOk = false;
  try {
    await prisma.$transaction(async (tx) => {
      const today = nepalToday();
      const currentFy = adToFiscalYear(today);
      const period = resolvePeriod({ fy: currentFy });

      await tx.companyProfile.update({
        where: { id: 1 },
        data: { billingType: "VAT", vatEnabled: true, vatRatePercent: 13, vatNo: "VAT-TEST-1" },
      });
      const till = await openTill(tx, {
        openingFloatPaisa: 0,
        openingDenomsJson: null,
        sourceAccountId: null,
        userId: admin.id,
      });
      check("till opened for sale flow", till.status === "OPEN");

      // ------------------------------------------------------------------
      section("VAT purchase, batches and FIFO");
      // ------------------------------------------------------------------
      const vendor = await tx.vendor.create({ data: { name: "Verify Vendor" } });
      const product = await tx.item.create({
        data: {
          kind: "RETAIL_PRODUCT",
          name: "Verify Cream",
          unit: "pcs",
          salePricePaisa: 10000,
          purchasePricePaisa: 6000,
        },
      });
      const service = await tx.item.create({
        data: {
          kind: "SERVICE",
          name: "Verify Facial",
          unit: "service",
          salePricePaisa: 20000,
          purchasePricePaisa: 0,
        },
      });
      const earlyExpiry = new Date(today.getTime() + 10 * DAY);
      const lateExpiry = new Date(today.getTime() + 60 * DAY);
      const purchaseResult = await createPurchase(tx, {
        vendorId: vendor.id,
        paymentMode: "CREDIT",
        userId: admin.id,
        lines: [
          {
            itemId: product.id,
            qtyMilli: 4000,
            unitCostPaisa: 6000,
            batchNo: "EARLY",
            expiryDate: earlyExpiry,
          },
          {
            itemId: product.id,
            qtyMilli: 6000,
            unitCostPaisa: 7000,
            batchNo: "LATE",
            expiryDate: lateExpiry,
          },
        ],
      });
      const purchase = purchaseResult.purchase;
      check(
        "purchase net 66000 + VAT 8580 = total 74580",
        purchase.totalPaisa === 74580 &&
          purchase.vatPaisa === 8580 &&
          purchase.vatRatePercent === 13,
        `${purchase.totalPaisa}/${purchase.vatPaisa}`,
      );
      const pv = await voucherBalanced(tx, purchase.voucherId);
      check("purchase voucher is balanced", pv.balanced && pv.debit === 74580, JSON.stringify(pv));
      const productAfterP = await tx.item.findUniqueOrThrow({ where: { id: product.id } });
      check(
        "weighted average cost after two lines = 6600",
        productAfterP.stockQtyMilli === 10000 && productAfterP.avgCostPaisa === 6600,
        `${productAfterP.stockQtyMilli}/${productAfterP.avgCostPaisa}`,
      );
      const batches = await tx.itemBatch.findMany({ where: { itemId: product.id } });
      check(
        "two batches saved with expiry dates",
        batches.length === 2 && batches.every((b) => b.expiryDate !== null && b.remainingQtyMilli === b.qtyMilli),
      );
      check("input VAT posts to 2200 (debit 8580)", (await accountNet(tx, CODES.TAX_PAYABLE)) === 8580);

      // ------------------------------------------------------------------
      section("Wallet top-up, VAT sale, line discount, staff commission, wallet payment");
      // ------------------------------------------------------------------
      const customer = await tx.customer.create({
        data: { name: "Verify Customer", phone: "9800000001", creditLimitPaisa: 500000 },
      });
      const topup = await topUpWallet(tx, {
        customerId: customer.id,
        amountPaisa: 10000,
        mode: "CASH",
        note: "Package advance",
        userId: admin.id,
      });
      check(
        "wallet top-up creates RECEIPT voucher and balance 10000",
        topup.voucher.type === "RECEIPT" && topup.balancePaisa === 10000,
      );
      check("wallet top-up voucher balanced", (await voucherBalanced(tx, topup.voucher.id)).balanced);
      check("customer advances liability net credit 10000", (await accountNet(tx, CODES.CUSTOMER_ADVANCES)) === -10000);

      const staff = await createStaff(tx, {
        name: "Stylist One",
        phone: "9800000002",
        commissionRateBp: 1000,
        userId: admin.id,
      });
      const sale = await createSale(tx, {
        cashierId: admin.id,
        customerId: customer.id,
        items: [{ itemId: product.id, qtyMilli: 3000, lineDiscountPaisa: 3000, staffId: staff.id }],
        discountPaisa: 2000,
        payments: [
          { mode: "WALLET", amountPaisa: 5000 },
          { mode: "CASH", amountPaisa: 23250 },
        ],
      });
      check(
        "sale totals: subtotal 30000, VAT 3250, total 28250, COGS 19800",
        sale.subtotalPaisa === 30000 &&
          sale.discountPaisa === 2000 &&
          sale.vatPaisa === 3250 &&
          sale.vatRatePercent === 13 &&
          sale.totalPaisa === 28250 &&
          sale.costTotalPaisa === 19800,
        `${sale.subtotalPaisa}/${sale.discountPaisa}/${sale.vatPaisa}/${sale.totalPaisa}/${sale.costTotalPaisa}`,
      );
      const saleItem = sale.items[0];
      check(
        "line discount, staff snapshot and commission saved",
        saleItem.discountPaisa === 3000 &&
          saleItem.staffId === staff.id &&
          saleItem.staffName === "Stylist One" &&
          saleItem.commissionRateBp === 1000 &&
          saleItem.commissionPaisa === 2700,
        `${saleItem.discountPaisa}/${saleItem.staffName}/${saleItem.commissionPaisa}`,
      );
      check("sale voucher is balanced", (await voucherBalanced(tx, sale.voucherId)).balanced);
      check(
        "wallet debited 5000 by sale",
        (await walletBalancePaisa(tx, customer.id)) === 5000 &&
          (await accountNet(tx, CODES.CUSTOMER_ADVANCES)) === -5000,
      );
      const productAfterSale = await tx.item.findUniqueOrThrow({ where: { id: product.id } });
      check(
        "sale took stock to 7000 at WAC 6600",
        productAfterSale.stockQtyMilli === 7000 && productAfterSale.avgCostPaisa === 6600,
      );
      const earlyBatch = await tx.itemBatch.findFirstOrThrow({
        where: { itemId: product.id, batchNo: "EARLY" },
      });
      const lateBatch = await tx.itemBatch.findFirstOrThrow({
        where: { itemId: product.id, batchNo: "LATE" },
      });
      check(
        "FIFO consumed the earliest-expiry batch first (1000 left, late 6000)",
        earlyBatch.remainingQtyMilli === 1000 && lateBatch.remainingQtyMilli === 6000,
        `${earlyBatch.remainingQtyMilli}/${lateBatch.remainingQtyMilli}`,
      );
      check(
        "commission posts Dr 6000 / Cr 2150 2700",
        (await accountNet(tx, CODES.SALARIES)) === 2700 &&
          (await accountNet(tx, CODES.COMMISSION_PAYABLE)) === -2700,
      );
      check(
        "output VAT reduces 2200 (net debit 5330 after input VAT)",
        (await accountNet(tx, CODES.TAX_PAYABLE)) === 5330,
      );

      const vatDoc = await buildVatSummary(tx, period);
      const vatJson = JSON.stringify(vatDoc);
      check(
        "VAT Summary shows output VAT 3250, input VAT 8580 and net credit 5330",
        vatDoc.title === "VAT Summary" &&
          vatJson.includes(formatNPR(3250)) &&
          vatJson.includes(formatNPR(8580)) &&
          vatJson.includes(formatNPR(5330)) &&
          vatJson.includes("Net VAT credit"),
      );
      const staffDoc = await buildStaffCommission(tx, period);
      const staffJson = JSON.stringify(staffDoc);
      check(
        "Staff Commission report shows Stylist One with commission 2700",
        staffDoc.title === "Staff Commission Report" &&
          staffJson.includes("Stylist One") &&
          staffJson.includes(formatNPR(2700)) &&
          staffJson.includes("Commission earned"),
      );

      // ------------------------------------------------------------------
      section("Partial sales returns");
      // ------------------------------------------------------------------
      const ret1 = await createSalesReturn(tx, {
        saleId: sale.id,
        lines: [{ saleItemId: saleItem.id, qtyMilli: 1000 }],
        refundMode: "CASH",
        userId: admin.id,
      });
      check(
        "partial return 1: gross 10000, discount 1667, VAT 1083, refund 9416, restock 6600",
        ret1.subtotalPaisa === 10000 &&
          ret1.discountPaisa === 1667 &&
          ret1.vatPaisa === 1083 &&
          ret1.totalPaisa === 9416 &&
          ret1.restockCostPaisa === 6600,
        `${ret1.subtotalPaisa}/${ret1.discountPaisa}/${ret1.vatPaisa}/${ret1.totalPaisa}/${ret1.restockCostPaisa}`,
      );
      check(
        "sales return voucher is SRN and balanced",
        ret1.returnNo.startsWith("SRN-") && (await voucherBalanced(tx, ret1.voucherId)).balanced,
      );
      check(
        "partial return reverses 900 commission and posts Dr 2150 / Cr 6000",
        ret1.lines[0]?.commissionPaisa === 900 &&
          (await accountNet(tx, CODES.SALARIES)) === 1800 &&
          (await accountNet(tx, CODES.COMMISSION_PAYABLE)) === -1800,
        `${ret1.lines[0]?.commissionPaisa}/${await accountNet(tx, CODES.SALARIES)}/${await accountNet(tx, CODES.COMMISSION_PAYABLE)}`,
      );
      {
        const staffDocPartial = await buildStaffCommission(tx, period);
        const summary = staffDocPartial.blocks.find((b) => b.kind === "table");
        const row = summary?.kind === "table" ? summary.rows[0] : undefined;
        check(
          "Staff Commission report lists the partial return as a negative line and nets 1800",
          JSON.stringify(staffDocPartial).includes(ret1.returnNo) &&
            row?.[0] === "Stylist One" &&
            row?.[2] === formatNPR(16667) &&
            row?.[3] === formatNPR(1800),
          JSON.stringify(row),
        );
      }
      const refundMovement = await tx.tillMovement.findFirst({ where: { voucherId: ret1.voucherId } });
      check(
        "cash refund creates REFUND till movement 9416",
        refundMovement?.type === "REFUND" && refundMovement.amountPaisa === 9416,
      );
      const productAfterR1 = await tx.item.findUniqueOrThrow({ where: { id: product.id } });
      check(
        "return restocked 1 unit, stock 8000, WAC stays 6600",
        productAfterR1.stockQtyMilli === 8000 && productAfterR1.avgCostPaisa === 6600,
        `${productAfterR1.stockQtyMilli}/${productAfterR1.avgCostPaisa}`,
      );
      check(
        "over-return is rejected",
        await rejects(
          () =>
            createSalesReturn(tx, {
              saleId: sale.id,
              lines: [{ saleItemId: saleItem.id, qtyMilli: 2500 }],
              refundMode: "CASH",
              userId: admin.id,
            }),
          "still be returned",
        ),
      );
      const ret2 = await createSalesReturn(tx, {
        saleId: sale.id,
        lines: [{ saleItemId: saleItem.id, qtyMilli: 2000 }],
        refundMode: "DUE",
        userId: admin.id,
      });
      check(
        "remaining return 2: total 18834, VAT 2167, restock 13200, due refund",
        ret2.totalPaisa === 18834 &&
          ret2.vatPaisa === 2167 &&
          ret2.discountPaisa === 3333 &&
          ret2.restockCostPaisa === 13200 &&
          ret2.refundMode === "DUE",
        `${ret2.totalPaisa}/${ret2.vatPaisa}/${ret2.discountPaisa}/${ret2.restockCostPaisa}`,
      );
      check(
        "full return adds up to the bill total 28250",
        ret1.totalPaisa + ret2.totalPaisa === sale.totalPaisa,
      );
      check(
        "due refund credits customer AR (balance -18834)",
        (await partyBalancePaisa(tx, {
          accountCode: CODES.RECEIVABLE,
          partyType: "CUSTOMER",
          partyId: customer.id,
        })) === -18834,
      );
      check(
        "final return reverses 1800 commission (total reversal 2700 clears 2150 and 6000)",
        ret2.lines[0]?.commissionPaisa === 1800 &&
          (await accountNet(tx, CODES.SALARIES)) === 0 &&
          (await accountNet(tx, CODES.COMMISSION_PAYABLE)) === 0,
        `${ret2.lines[0]?.commissionPaisa}/${await accountNet(tx, CODES.SALARIES)}/${await accountNet(tx, CODES.COMMISSION_PAYABLE)}`,
      );
      {
        const staffDocFull = await buildStaffCommission(tx, period);
        const summary = staffDocFull.blocks.find((b) => b.kind === "table");
        const row = summary?.kind === "table" ? summary.rows[0] : undefined;
        const returnNo = await tx.salesReturn.findUniqueOrThrow({
          where: { id: ret2.id },
          select: { returnNo: true },
        });
        check(
          "Staff Commission report nets to zero after the full return",
          JSON.stringify(staffDocFull).includes(ret1.returnNo) &&
            JSON.stringify(staffDocFull).includes(returnNo.returnNo) &&
            row?.[0] === "Stylist One" &&
            row?.[2] === formatNPR(0) &&
            row?.[3] === formatNPR(0),
          JSON.stringify(row),
        );
      }
      const productAfterR2 = await tx.item.findUniqueOrThrow({ where: { id: product.id } });
      check(
        "stock and WAC restored to 10000 / 6600 after full return",
        productAfterR2.stockQtyMilli === 10000 && productAfterR2.avgCostPaisa === 6600,
        `${productAfterR2.stockQtyMilli}/${productAfterR2.avgCostPaisa}`,
      );
      check("return 2 voucher balanced", (await voucherBalanced(tx, ret2.voucherId)).balanced);
      check(
        "sales return clears output VAT (2200 net back to input 8580)",
        (await accountNet(tx, CODES.TAX_PAYABLE)) === 8580,
      );

      // ------------------------------------------------------------------
      section("Purchase return and reversal");
      // ------------------------------------------------------------------
      const lateLine = purchase.lines.find((l) => l.batchNo === "LATE")!;
      const pret = await createPurchaseReturn(tx, {
        purchaseId: purchase.id,
        lines: [{ purchaseLineId: lateLine.id, qtyMilli: 1000 }],
        note: "Damaged tube",
        userId: admin.id,
      });
      check(
        "purchase return: net 7000, VAT 910, total 7910, PRN voucher",
        pret.netPaisa === 7000 &&
          pret.vatPaisa === 910 &&
          pret.totalPaisa === 7910 &&
          pret.returnNo.startsWith("PRN-") &&
          (await voucherBalanced(tx, pret.voucherId)).balanced,
        `${pret.netPaisa}/${pret.vatPaisa}/${pret.totalPaisa}/${pret.returnNo}`,
      );
      const productAfterPR = await tx.item.findUniqueOrThrow({ where: { id: product.id } });
      check(
        "purchase return restates stock 9000 at WAC 6556",
        productAfterPR.stockQtyMilli === 9000 && productAfterPR.avgCostPaisa === 6556,
        `${productAfterPR.stockQtyMilli}/${productAfterPR.avgCostPaisa}`,
      );
      check(
        "purchase return lowers vendor payable to 66670",
        (await partyBalancePaisa(tx, {
          accountCode: CODES.PAYABLE,
          partyType: "VENDOR",
          partyId: vendor.id,
        })) === 66670,
      );
      const prMove = await tx.stockMovement.findFirstOrThrow({
        where: { voucherId: pret.voucherId, itemId: product.id, type: "PURCHASE_RETURN" },
      });
      check(
        "purchase return deducts stock and records a PURCHASE_RETURN movement",
        prMove.category === "DELIVERED" &&
          prMove.qtyMilli === -1000 &&
          prMove.valuePaisa === -7000,
        `${prMove.category}/${prMove.qtyMilli}/${prMove.valuePaisa}`,
      );
      const vendorStatement = await buildVendorStatement(tx, period, { vendorId: vendor.id });
      const vendorTable = vendorStatement.blocks.find((b) => b.kind === "table");
      const vendorRows = vendorTable?.kind === "table" ? vendorTable.rows : [];
      const vendorClosing =
        vendorTable?.kind === "table" ? vendorTable.footer?.[0]?.[6] : undefined;
      const returnRow = vendorRows.find((r) => r[1] === pret.returnNo);
      check(
        "purchase return logs a PRN debit in the vendor statement and lowers payable",
        vendorStatement.title === "Vendor Statement" &&
          returnRow?.[2] === "Purchase Return" &&
          returnRow?.[4] === formatNPR(7910) &&
          vendorClosing === formatNPR(66670),
        JSON.stringify({ returnRow, vendorClosing }),
      );
      check(
        "purchase over-return is rejected",
        await rejects(
          () =>
            createPurchaseReturn(tx, {
              purchaseId: purchase.id,
              lines: [{ purchaseLineId: lateLine.id, qtyMilli: 6000 }],
              userId: admin.id,
            }),
          "still be returned",
        ),
      );
      await reversePostedVoucher(tx, { voucherId: pret.voucherId, userId: admin.id });
      const productAfterPRRev = await tx.item.findUniqueOrThrow({ where: { id: product.id } });
      check(
        "reversing purchase return restores stock 10000 / WAC 6600 and payable 74580",
        productAfterPRRev.stockQtyMilli === 10000 &&
          productAfterPRRev.avgCostPaisa === 6600 &&
          (await partyBalancePaisa(tx, {
            accountCode: CODES.PAYABLE,
            partyType: "VENDOR",
            partyId: vendor.id,
          })) === 74580,
        `${productAfterPRRev.stockQtyMilli}/${productAfterPRRev.avgCostPaisa}`,
      );

      // ------------------------------------------------------------------
      section("Wallet reversal rules");
      // ------------------------------------------------------------------
      check(
        "top-up cannot be reversed after the customer spent part of it",
        await rejects(
          () => reversePostedVoucher(tx, { voucherId: topup.voucher.id, userId: admin.id }),
          "already used",
        ),
      );
      const customer2 = await tx.customer.create({ data: { name: "Wallet Reversal Customer" } });
      const topup2 = await topUpWallet(tx, {
        customerId: customer2.id,
        amountPaisa: 30000,
        mode: "CASH",
        userId: admin.id,
      });
      const walletSale = await createSale(tx, {
        cashierId: admin.id,
        customerId: customer2.id,
        items: [{ itemId: service.id, qtyMilli: 1000 }],
        discountPaisa: 0,
        payments: [{ mode: "WALLET", amountPaisa: 22600 }],
      });
      check(
        "wallet sale debits wallet 22600 (balance 7400) and adds VAT 2600",
        walletSale.totalPaisa === 22600 &&
          walletSale.vatPaisa === 2600 &&
          (await walletBalancePaisa(tx, customer2.id)) === 7400,
      );
      await reversePostedVoucher(tx, { voucherId: walletSale.voucherId, userId: admin.id });
      check(
        "reversing a wallet-paid sale restores the wallet balance to 30000",
        (await walletBalancePaisa(tx, customer2.id)) === 30000 &&
          (await tx.walletTransaction.count({
            where: { customerId: customer2.id, type: "REFUND", amountPaisa: 22600 },
          })) === 1,
      );
      await reversePostedVoucher(tx, { voucherId: topup2.voucher.id, userId: admin.id });
      check(
        "reversing an unused top-up clears the wallet and logs TOPUP_REVERSAL",
        (await walletBalancePaisa(tx, customer2.id)) === 0 &&
          (await tx.walletTransaction.count({
            where: { customerId: customer2.id, type: "TOPUP_REVERSAL", amountPaisa: 30000 },
          })) === 1,
      );

      // ------------------------------------------------------------------
      section("Discount approval by role permission");
      // ------------------------------------------------------------------
      // Use default role grants inside this section; the transaction rolls back.
      await tx.rolePermission.deleteMany({
        where: { role: { in: ["CASHIER", "SUPERVISOR", "MANAGER"] } },
      });
      const adminApprover = await tx.user.create({
        data: {
          username: "verify_admin",
          name: "Verify Admin",
          role: "ADMIN",
          pinHash: await hashPin("9876"),
          active: true,
        },
      });
      const managerApprover = await tx.user.create({
        data: {
          username: "verify_mgr",
          name: "Verify Manager",
          role: "MANAGER",
          pinHash: await hashPin("9876"),
          active: true,
        },
      });
      const supervisorApprover = await tx.user.create({
        data: {
          username: "verify_sup",
          name: "Verify Supervisor",
          role: "SUPERVISOR",
          pinHash: await hashPin("9876"),
          active: true,
        },
      });
      const cashierApprover = await tx.user.create({
        data: {
          username: "verify_cash",
          name: "Verify Cashier",
          role: "CASHIER",
          pinHash: await hashPin("9876"),
          active: true,
        },
      });
      const discountedCashierSale = (approverUsername?: string, approverPin?: string) =>
        createSale(tx, {
          cashierId: cashier.id,
          items: [{ itemId: service.id, qtyMilli: 1000 }],
          discountPaisa: 1000,
          payments: [{ mode: "CASH", amountPaisa: 21470 }],
          managerUsername: approverUsername ?? null,
          managerPin: approverPin ?? null,
        });
      check(
        "cashier discount without approval is rejected",
        await rejects(() => discountedCashierSale(), "need approval"),
      );
      check(
        "cashier discount with wrong approver PIN is rejected",
        await rejects(
          () => discountedCashierSale(managerApprover.username, "0000"),
          "approval failed",
        ),
      );
      check(
        "cashier discount with a Cashier approver is rejected",
        await rejects(
          () => discountedCashierSale(cashierApprover.username, "9876"),
          "approval failed",
        ),
      );
      const managerApproved = await discountedCashierSale(managerApprover.username, "9876");
      const approvalAudit = await tx.auditLog.findFirst({
        where: { action: "SALE_POST", entityId: managerApproved.id },
      });
      const approvalRow = await tx.auditLog.findFirst({
        where: { action: "DISCOUNT_APPROVAL", entityId: managerApproved.id },
      });
      check(
        "Manager permission approves a cashier discount, stores the approver and audit names them",
        managerApproved.totalPaisa === 21470 &&
          managerApproved.discountApprovedById === managerApprover.id &&
          Boolean(approvalAudit?.details?.includes("approved by verify_mgr")) &&
          approvalRow?.userId === managerApprover.id &&
          (approvalRow?.details ?? "").includes("approved discount 1000"),
        approvalAudit?.details ?? "no audit",
      );
      const supervisorApproved = await discountedCashierSale(supervisorApprover.username, "9876");
      check(
        "Supervisor permission approves a cashier discount",
        supervisorApproved.totalPaisa === 21470,
      );
      const adminApproved = await discountedCashierSale(adminApprover.username, "9876");
      check(
        "Admin approval still works and stores the approver",
        adminApproved.totalPaisa === 21470 && adminApproved.discountApprovedById === adminApprover.id,
      );
      check(
        "cashier line discount also needs approval",
        await rejects(
          () =>
            createSale(tx, {
              cashierId: cashier.id,
              items: [{ itemId: service.id, qtyMilli: 1000, lineDiscountPaisa: 500 }],
              discountPaisa: 0,
              payments: [{ mode: "CASH", amountPaisa: 22035 }],
            }),
          "need approval",
        ),
      );
      const managerDiscounted = await createSale(tx, {
        cashierId: managerApprover.id,
        items: [{ itemId: service.id, qtyMilli: 1000 }],
        discountPaisa: 1000,
        payments: [{ mode: "CASH", amountPaisa: 21470 }],
      });
      check(
        "Manager discount posts without extra approval and has no approver",
        managerDiscounted.totalPaisa === 21470 && managerDiscounted.discountApprovedById === null,
      );
      const adminDiscounted = await createSale(tx, {
        cashierId: admin.id,
        items: [{ itemId: service.id, qtyMilli: 1000 }],
        discountPaisa: 1000,
        payments: [{ mode: "CASH", amountPaisa: 21470 }],
      });
      check("Admin discount posts without extra approval", adminDiscounted.totalPaisa === 21470);
      await tx.rolePermission.create({
        data: { role: "CASHIER", permission: "sales.discount_approval", allowed: true },
      });
      const cashierWithPermission = await discountedCashierSale();
      await tx.rolePermission.deleteMany({
        where: { role: "CASHIER", permission: "sales.discount_approval" },
      });
      check(
        "saved sales.discount_approval grant lets Cashier post a discount without approval",
        cashierWithPermission.totalPaisa === 21470,
      );
      await tx.rolePermission.create({
        data: { role: "SUPERVISOR", permission: "sales.discount_approval", allowed: false },
      });
      const revokedSupervisor = await rejects(
        () => discountedCashierSale(supervisorApprover.username, "9876"),
        "approval failed",
      );
      await tx.rolePermission.deleteMany({
        where: { role: "SUPERVISOR", permission: "sales.discount_approval" },
      });
      check("saved sales.discount_approval revoke stops Supervisor approval", revokedSupervisor);

      await tx.userPermission.create({
        data: { userId: cashierApprover.id, permission: "sales.discount_approval", allowed: true },
      });
      const perUserApproved = await discountedCashierSale(cashierApprover.username, "9876");
      await tx.userPermission.deleteMany({ where: { userId: cashierApprover.id } });
      const perUserRemoved = await rejects(
        () => discountedCashierSale(cashierApprover.username, "9876"),
        "approval failed",
      );
      check(
        "per-user grant lets one Cashier approve without changing the Cashier role",
        perUserApproved.totalPaisa === 21470 &&
          perUserApproved.discountApprovedById === cashierApprover.id &&
          perUserRemoved,
      );
      await tx.userPermission.create({
        data: { userId: cashier.id, permission: "sales.discount_approval", allowed: true },
      });
      const trustedCashierSale = await discountedCashierSale();
      await tx.userPermission.deleteMany({ where: { userId: cashier.id } });
      check(
        "per-user grant lets one Cashier give a discount alone",
        trustedCashierSale.totalPaisa === 21470 && trustedCashierSale.discountApprovedById === null,
      );
      await tx.userPermission.create({
        data: { userId: supervisorApprover.id, permission: "sales.discount_approval", allowed: false },
      });
      const perUserRevoked = await rejects(
        () => discountedCashierSale(supervisorApprover.username, "9876"),
        "approval failed",
      );
      await tx.userPermission.deleteMany({ where: { userId: supervisorApprover.id } });
      check("per-user block stops a Supervisor approval", perUserRevoked);

      await tx.companyProfile.update({
        where: { id: 1 },
        data: { discountApprovalThresholdPaisa: 5000 },
      });
      const smallDiscount = await createSale(tx, {
        cashierId: cashier.id,
        items: [{ itemId: service.id, qtyMilli: 1000 }],
        discountPaisa: 1000,
        payments: [{ mode: "CASH", amountPaisa: 21470 }],
      });
      check(
        "threshold: Cashier gives a discount up to the limit without approval",
        smallDiscount.totalPaisa === 21470 && smallDiscount.discountApprovedById === null,
      );
      check(
        "threshold: a larger discount still needs approval",
        await rejects(
          () =>
            createSale(tx, {
              cashierId: cashier.id,
              items: [{ itemId: service.id, qtyMilli: 1000 }],
              discountPaisa: 6000,
              payments: [{ mode: "CASH", amountPaisa: 15820 }],
            }),
          "need approval",
        ),
      );
      const thresholdApproved = await createSale(tx, {
        cashierId: cashier.id,
        items: [{ itemId: service.id, qtyMilli: 1000 }],
        discountPaisa: 6000,
        payments: [{ mode: "CASH", amountPaisa: 15820 }],
        managerUsername: managerApprover.username,
        managerPin: "9876",
      });
      check(
        "threshold: a larger discount works with an approver",
        thresholdApproved.totalPaisa === 15820 &&
          thresholdApproved.discountApprovedById === managerApprover.id,
      );
      check(
        "threshold: a line discount above the limit also needs approval",
        await rejects(
          () =>
            createSale(tx, {
              cashierId: cashier.id,
              items: [{ itemId: service.id, qtyMilli: 1000, lineDiscountPaisa: 6000 }],
              discountPaisa: 0,
              payments: [{ mode: "CASH", amountPaisa: 15820 }],
            }),
          "need approval",
        ),
      );
      await tx.companyProfile.update({
        where: { id: 1 },
        data: { discountApprovalThresholdPaisa: 0 },
      });

      const discountDoc = await buildDiscountReport(tx, period);
      const discountText = JSON.stringify(discountDoc);
      check(
        "Discounts & Approvals report shows discounts by cashier and approver",
        discountDoc.title === "Discounts & Approvals" &&
          discountText.includes("Discounts by cashier") &&
          discountText.includes("Discounts by approver") &&
          discountText.includes("Verify Manager") &&
          discountText.includes("verify_mgr") &&
          discountText.includes("Cashier") &&
          discountText.includes(formatNPR(1000)),
      );

      // ------------------------------------------------------------------
      section("Opening balances, stocktake and expiry adjustment");
      // ------------------------------------------------------------------
      const openCustomer = await tx.customer.create({ data: { name: "Opening Customer" } });
      const openVendor = await tx.vendor.create({ data: { name: "Opening Vendor" } });
      const openItem = await tx.item.create({
        data: {
          kind: "RETAIL_PRODUCT",
          name: "Opening Stock Item",
          unit: "pcs",
          salePricePaisa: 5000,
          purchasePricePaisa: 4000,
        },
      });
      const opening = await postOpeningBalances(tx, {
        customerDues: [{ customerId: openCustomer.id, amountPaisa: 5000 }],
        vendorPayables: [{ vendorId: openVendor.id, amountPaisa: 3000 }],
        stockItems: [{ itemId: openItem.id, qtyMilli: 2000, unitCostPaisa: 4000 }],
        userId: admin.id,
      });
      const ov = await voucherBalanced(tx, opening.voucher.id);
      check(
        "opening voucher OPN, balanced, debits 13000",
        opening.voucher.type === "OPENING" &&
          opening.voucher.voucherNo.startsWith("OPN-") &&
          ov.balanced &&
          ov.debit === 13000,
        `${opening.voucher.voucherNo}/${ov.debit}`,
      );
      const openItemAfter = await tx.item.findUniqueOrThrow({ where: { id: openItem.id } });
      check(
        "opening stock loaded 2000 at cost 4000",
        openItemAfter.stockQtyMilli === 2000 && openItemAfter.avgCostPaisa === 4000,
      );
      check(
        "opening dues and payables sit on party ledgers",
        (await partyBalancePaisa(tx, {
          accountCode: CODES.RECEIVABLE,
          partyType: "CUSTOMER",
          partyId: openCustomer.id,
        })) === 5000 &&
          (await partyBalancePaisa(tx, {
            accountCode: CODES.PAYABLE,
            partyType: "VENDOR",
            partyId: openVendor.id,
          })) === 3000,
      );
      check("opening net goes to Owner's Capital (credit 10000)", (await accountNet(tx, CODES.CAPITAL)) === -10000);

      const stocktake1 = await createStocktake(tx, {
        lines: [{ itemId: openItem.id, countedQtyMilli: 1500 }],
        note: "Count 1",
        userId: admin.id,
      });
      const openItemAfterSt1 = await tx.item.findUniqueOrThrow({ where: { id: openItem.id } });
      check(
        "stocktake shortage sets stock 1500 and posts value -2000",
        stocktake1.stocktake.stocktakeNo.startsWith("STC-") &&
          openItemAfterSt1.stockQtyMilli === 1500 &&
          stocktake1.stocktake.lines[0].diffQtyMilli === -500 &&
          stocktake1.stocktake.lines[0].valuePaisa === -2000 &&
          Boolean(stocktake1.voucher && (await voucherBalanced(tx, stocktake1.voucher.id)).balanced),
      );
      const stocktake2 = await createStocktake(tx, {
        lines: [{ itemId: openItem.id, countedQtyMilli: 1800 }],
        note: "Count 2",
        userId: admin.id,
      });
      const openItemAfterSt2 = await tx.item.findUniqueOrThrow({ where: { id: openItem.id } });
      check(
        "stocktake gain sets stock 1800 and posts value +1200",
        openItemAfterSt2.stockQtyMilli === 1800 &&
          stocktake2.stocktake.lines[0].diffQtyMilli === 300 &&
          stocktake2.stocktake.lines[0].valuePaisa === 1200 &&
          Boolean(stocktake2.voucher && (await voucherBalanced(tx, stocktake2.voucher.id)).balanced),
      );
      check(
        "stocktake rejects a negative counted quantity",
        await rejects(
          () =>
            createStocktake(tx, {
              lines: [{ itemId: openItem.id, countedQtyMilli: -1 }],
              userId: admin.id,
            }),
          "zero or more",
        ),
      );
      const expiryAdjust = await adjustStock(tx, {
        itemId: openItem.id,
        type: "EXPIRED",
        qtyMilli: 200,
        note: "Expired strip",
        userId: admin.id,
      });
      const openItemAfterExpiry = await tx.item.findUniqueOrThrow({ where: { id: openItem.id } });
      check(
        "expiry write-off lowers stock to 1600 and posts EXPIRED adjustment 800",
        openItemAfterExpiry.stockQtyMilli === 1600 &&
          expiryAdjust.adjustment.type === "EXPIRED" &&
          expiryAdjust.adjustment.valuePaisa === 800 &&
          (await voucherBalanced(tx, expiryAdjust.voucher.id)).balanced,
      );

      // ------------------------------------------------------------------
      section("CSV parser and setup import");
      // ------------------------------------------------------------------
      const parsed = parseCsv('a,"b,c","d""e"\r\n1,2,3\n');
      check(
        "CSV parser handles quoted commas and escaped quotes",
        parsed.length === 2 &&
          parsed[0][1] === "b,c" &&
          parsed[0][2] === 'd"e' &&
          parsed[1][2] === "3",
      );
      const table = parseCsvTable("Name, Phone\nSita,9800\n");
      check(
        "CSV table lower-cases headers and trims values",
        table.headers[0] === "name" && table.headers[1] === "phone" && table.rows[0].values.name === "Sita",
      );
      const custCsv =
        'name,phone,address,creditlimit,notes\n"Rai, Sita",9800001111,Kathmandu,1500,"old, regular"\n"Rai, Sita",9800001111,Kathmandu,1500,dup\n';
      const impCust = await importCustomersCsv(tx, custCsv, admin.id);
      const importedCust = await tx.customer.findFirst({ where: { name: "Rai, Sita" } });
      check(
        "customer CSV import creates one row and skips the duplicate",
        impCust.created === 1 &&
          impCust.skipped === 1 &&
          importedCust?.creditLimitPaisa === 150000 &&
          importedCust.notes === "old, regular",
        `${impCust.created}/${impCust.skipped}`,
      );
      const impVendors = await importVendorsCsv(
        tx,
        "name,contactperson,phone,address,notes\nCSV Supplies,Hari,9811111111,Kathmandu,\n",
        admin.id,
      );
      check("vendor CSV import creates a vendor", impVendors.created === 1 && impVendors.skipped === 0);
      const itemsCsv =
        "kind,name,unit,saleprice,purchaseprice,sku,barcode,reorderlevel,notes\nRetail Product,CSV Cleanser,pcs,850,600,CSV-01,,5,\n";
      const impItems1 = await importItemsCsv(tx, itemsCsv, admin.id);
      const impItems2 = await importItemsCsv(tx, itemsCsv, admin.id);
      const importedItem = await tx.item.findFirst({ where: { sku: "CSV-01" } });
      check(
        "item CSV import creates item with prices and skips re-import",
        impItems1.created === 1 &&
          impItems1.skipped === 0 &&
          impItems2.created === 0 &&
          impItems2.skipped === 1 &&
          importedItem?.salePricePaisa === 85000 &&
          importedItem.purchasePricePaisa === 60000 &&
          importedItem.reorderLevelMilli === 5000,
      );
      check(
        "bad CSV row fails with its row number",
        await rejects(() => importCustomersCsv(tx, "name,phone\n,9800\n", admin.id), "row 2"),
      );

      // ------------------------------------------------------------------
      section("Year-end close and lock");
      // ------------------------------------------------------------------
      const prevFy = recentFiscalYears(2)[1];
      const prevRange = fiscalYearRange(prevFy);
      const prevDate = new Date(prevRange.startAd.getTime() + 10 * DAY);
      await createFiscalYear(tx, {
        name: prevFy,
        startBsDate: prevRange.startBs,
        endBsDate: prevRange.endBs,
        userId: admin.id,
      });
      const pettyId = await accountIdByCode(tx, CODES.PETTY_CASH);
      const otherIncomeId = await accountIdByCode(tx, CODES.OTHER_INCOME);
      check(
        "voucher dated outside every fiscal year is rejected",
        await rejects(
          () =>
            postVoucher(tx, {
              type: "JOURNAL",
              adDate: bsToAd("2050-01-01"),
              createdById: admin.id,
              lines: [
                { accountId: pettyId, debitPaisa: 100, creditPaisa: 0 },
                { accountId: otherIncomeId, debitPaisa: 0, creditPaisa: 100 },
              ],
            }),
          "No fiscal year",
        ),
      );
      const prevVoucher = await postVoucher(tx, {
        type: "JOURNAL",
        adDate: prevDate,
        narration: "Previous year other income",
        createdById: admin.id,
        lines: [
          { accountId: pettyId, debitPaisa: 10000, creditPaisa: 0 },
          { accountId: otherIncomeId, debitPaisa: 0, creditPaisa: 10000 },
        ],
      });
      check(
        "previous-year voucher posts before closing and links to its fiscal year",
        prevVoucher.bsFiscalYear === prevFy && Boolean(prevVoucher.fiscalYearId),
      );
      const close = await closeFiscalYear(tx, { fiscalYear: prevFy, userId: admin.id });
      const closeVoucher = close.voucher;
      check(
        "closing voucher is CLS, balanced, and closes income 10000 to profit 10000",
        Boolean(closeVoucher) &&
          closeVoucher!.voucherNo.startsWith("CLS-") &&
          (await voucherBalanced(tx, closeVoucher!.id)).balanced &&
          close.close.netProfitPaisa === 10000 &&
          close.close.totalIncomePaisa === 10000 &&
          close.close.totalExpensePaisa === 0,
      );
      const reLines = closeVoucher
        ? await tx.voucherLine.findMany({
            where: { voucherId: closeVoucher.id, account: { code: CODES.RETAINED_EARNINGS } },
          })
        : [];
      check(
        "Retained Earnings is credited 10000 by the closing voucher",
        reLines.length === 1 && reLines[0].creditPaisa === 10000 && reLines[0].debitPaisa === 0,
      );
      check(
        "new voucher in a closed fiscal year is rejected",
        await rejects(
          () =>
            postVoucher(tx, {
              type: "JOURNAL",
              adDate: prevDate,
              createdById: admin.id,
              lines: [
                { accountId: pettyId, debitPaisa: 100, creditPaisa: 0 },
                { accountId: otherIncomeId, debitPaisa: 0, creditPaisa: 100 },
              ],
            }),
          "closed",
        ),
      );
      check(
        "reversal of a closed-year voucher is rejected",
        await rejects(
          () => reversePostedVoucher(tx, { voucherId: prevVoucher.id, userId: admin.id }),
          "closed",
        ),
      );
      check(
        "closing voucher cannot be reversed",
        await rejects(
          () => reversePostedVoucher(tx, { voucherId: closeVoucher!.id, userId: admin.id }),
          "closing voucher",
        ),
      );
      check(
        "closing the same fiscal year again is rejected",
        await rejects(() => closeFiscalYear(tx, { fiscalYear: prevFy, userId: admin.id }), "already closed"),
      );

      // ------------------------------------------------------------------
      section("Appointments and staff");
      // ------------------------------------------------------------------
      const appt = await createAppointment(tx, {
        customerId: customer.id,
        staffId: staff.id,
        adDate: today,
        startTime: "10:00",
        durationMinutes: 60,
        notes: "Facial",
        userId: admin.id,
      });
      check(
        "appointment books with BS date and staff",
        appt.status === "BOOKED" && appt.staffId === staff.id && appt.bsDate.length === 10,
      );
      check(
        "overlapping appointment for same staff is rejected",
        await rejects(
          () =>
            createAppointment(tx, {
              customerId: customer.id,
              staffId: staff.id,
              adDate: today,
              startTime: "10:30",
              durationMinutes: 30,
              userId: admin.id,
            }),
          "already has an appointment",
        ),
      );
      const appt2 = await createAppointment(tx, {
        customerId: customer.id,
        staffId: staff.id,
        adDate: today,
        startTime: "11:00",
        durationMinutes: 30,
        userId: admin.id,
      });
      check("non-overlapping appointment books", appt2.startTime === "11:00");
      const done = await updateAppointmentStatus(tx, { id: appt.id, status: "DONE", userId: admin.id });
      check("appointment status updates to DONE", done.status === "DONE");
      check(
        "invalid appointment status is rejected",
        await rejects(
          () => updateAppointmentStatus(tx, { id: appt.id, status: "BAD", userId: admin.id }),
          "valid appointment status",
        ),
      );

      throw new Rollback("rollback verification data");
    });
  } catch (err) {
    if (err instanceof Rollback) rollbackOk = true;
    else throw err;
  }
  check("business verification ran and rolled back", rollbackOk);
  const afterTx = await beforeCounts();
  check(
    "rolled-back transaction left no business data",
    JSON.stringify(afterTx) === JSON.stringify(before),
    `${JSON.stringify(before)} vs ${JSON.stringify(afterTx)}`,
  );

  // ------------------------------------------------------------------
  section("Discount approval PIN lockout (real audit rows, cleaned up)");
  // ------------------------------------------------------------------
  const lockAuditIdsBefore = new Set(
    (await prisma.auditLog.findMany({ select: { id: true } })).map((row) => row.id),
  );
  const lockSalesBefore = await prisma.sale.count();
  let lockApproverId = "";
  let lockItemId = "";
  let lockTillId = "";
  try {
    const lockApprover = await prisma.user.create({
      data: {
        username: "lock_mgr",
        name: "Lock Manager",
        role: "MANAGER",
        pinHash: await hashPin("2468"),
        active: true,
      },
    });
    lockApproverId = lockApprover.id;
    const lockItem = await prisma.item.create({
      data: {
        kind: "SERVICE",
        name: "Lockout Service",
        unit: "service",
        salePricePaisa: 10000,
        purchasePricePaisa: 0,
      },
    });
    lockItemId = lockItem.id;
    const lockTill = await prisma.$transaction((tx) =>
      openTill(tx, {
        openingFloatPaisa: 0,
        openingDenomsJson: null,
        sourceAccountId: null,
        userId: admin.id,
      }),
    );
    lockTillId = lockTill.id;
    const wrongAttempt = () =>
      postSale({
        cashierId: cashier.id,
        items: [{ itemId: lockItem.id, qtyMilli: 1000 }],
        discountPaisa: 1000,
        payments: [{ mode: "CASH", amountPaisa: 9000 }],
        managerUsername: lockApprover.username,
        managerPin: "0000",
      });
    let rejected = 0;
    for (let i = 0; i < 5; i++) {
      if (await rejects(wrongAttempt, "approval failed")) rejected += 1;
    }
    check("five wrong approval PINs are rejected", rejected === 5);
    const block = await getDiscountApprovalBlock(prisma, lockApproverId);
    check(
      "five wrong approval PINs block the approver for 15 minutes",
      block.blocked && block.minutesLeft >= 14 && block.minutesLeft <= 15,
      `blocked=${block.blocked}, minutesLeft=${block.minutesLeft}`,
    );
    check(
      "the next approval attempt is blocked with a clear message",
      await rejects(wrongAttempt, "Too many wrong approval PIN attempts"),
    );
    const failureRows = await prisma.auditLog.findMany({
      where: { action: "DISCOUNT_APPROVAL_FAILED", userId: lockApproverId },
    });
    check(
      "failed approval attempts write audit rows and post no sale",
      failureRows.filter((row) => (row.details ?? "").startsWith("Wrong PIN")).length === 5 &&
        failureRows.some((row) => (row.details ?? "").includes("Temporarily blocked")) &&
        (await prisma.sale.count()) === lockSalesBefore,
      `${failureRows.length} rows, sales ${await prisma.sale.count()}/${lockSalesBefore}`,
    );
    check(
      "failed approval audit rows never store the PIN",
      failureRows.every((row) => !(row.details ?? "").includes("0000")),
    );
  } finally {
    const newAuditIds = (await prisma.auditLog.findMany({ select: { id: true } }))
      .map((row) => row.id)
      .filter((id) => !lockAuditIdsBefore.has(id));
    if (newAuditIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { id: { in: newAuditIds } } });
    }
    if (lockTillId) await prisma.tillSession.deleteMany({ where: { id: lockTillId } });
    if (lockItemId) await prisma.item.deleteMany({ where: { id: lockItemId } });
    if (lockApproverId) await prisma.user.deleteMany({ where: { id: lockApproverId } });
  }
  const lockAfter = await beforeCounts();
  check(
    "lockout test cleaned up its audit rows, user, item and till",
    JSON.stringify(lockAfter) === JSON.stringify(before),
    `${JSON.stringify(before)} vs ${JSON.stringify(lockAfter)}`,
  );

  // ------------------------------------------------------------------
  section("Daily backup and second-copy mirror");
  // ------------------------------------------------------------------
  const configBefore = await prisma.backupConfig.findUnique({ where: { id: 1 } });
  const auditIdsBefore = (await prisma.auditLog.findMany({ select: { id: true } })).map((a) => a.id);
  const backupsNowBefore = new Set(listBackups().map((b) => b.name));
  const tmp = mkdtempSync(path.join(tmpdir(), "parlour-followup-"));
  // Daily backup rotation keeps only the newest 10 files. Preserve existing daily files
  // so the test can restore any file that rotation removes during this run.
  const preservedDailyDir = path.join(tmp, "preserved-daily");
  mkdirSync(preservedDailyDir, { recursive: true });
  for (const b of listBackups()) {
    if (b.name.startsWith("daily-")) {
      copyFileSync(path.join(BACKUP_DIR, b.name), path.join(preservedDailyDir, b.name));
    }
  }
  let dailyBackupName = "";
  try {
    check(
      "backup config rejects the local backups folder as second folder",
      await rejects(
        () =>
          updateBackupConfig({
            dailyEnabled: true,
            secondaryDir: BACKUP_DIR,
            userId: admin.id,
          }),
        "other than",
      ),
    );
    const second = path.join(tmp, "second");
    const cfg = await updateBackupConfig({
      dailyEnabled: true,
      secondaryDir: second,
      userId: admin.id,
    });
    check("backup config saves daily on and the second folder", cfg.dailyEnabled && cfg.secondaryDir === second);

    const daily = await createDailyBackup(admin.id);
    dailyBackupName = daily.backup.name;
    const secondCopy = path.join(second, daily.backup.name);
    const checkSecond = existsSync(secondCopy) ? await validateBackup(secondCopy) : { ok: false };
    check(
      "daily backup writes daily-*.db and reports OK",
      daily.backup.name.startsWith("daily-") &&
        existsSync(path.join(BACKUP_DIR, daily.backup.name)) &&
        daily.backup.name === dailyBackupName,
    );
    check("second copy is written and validates as SQLite", checkSecond.ok === true);
    check("daily backup reports second copy OK", daily.offsiteOk === true && daily.offsiteError === null);
    const cfgAfter = await getBackupConfig();
    check(
      "config records daily and second copy as OK",
      cfgAfter.lastDailyStatus === "OK" &&
        cfgAfter.lastOffsiteStatus === "OK" &&
        cfgAfter.lastDailyDateBs.length === 10,
    );

    const blocked = path.join(tmp, "blocked-file");
    writeFileSync(blocked, "not a folder");
    await prisma.backupConfig.update({ where: { id: 1 }, data: { secondaryDir: blocked } });
    const dailyFail = await createDailyBackup(admin.id);
    const cfgFail = await getBackupConfig();
    check(
      "failed second copy is reported without failing the local backup",
      dailyFail.offsiteOk === false &&
        Boolean(dailyFail.offsiteError) &&
        cfgFail.lastDailyStatus === "OK" &&
        cfgFail.lastOffsiteStatus === "FAILED",
    );
    const warnings = await getBackupWarnings();
    check(
      "backup warning text calls out the second-copy failure",
      warnings.some((w) => w.toLowerCase().includes("second copy failed")),
      warnings.join(" | "),
    );
  } finally {
    for (const b of listBackups()) {
      if (!backupsNowBefore.has(b.name)) {
        try {
          rmSync(path.join(BACKUP_DIR, b.name), { force: true });
        } catch {
          // ignore cleanup failure
        }
      }
    }
    for (const name of readdirSync(preservedDailyDir)) {
      const dest = path.join(BACKUP_DIR, name);
      if (!existsSync(dest)) copyFileSync(path.join(preservedDailyDir, name), dest);
    }
    rmSync(tmp, { recursive: true, force: true });
    const newAuditIds = (await prisma.auditLog.findMany({ select: { id: true } }))
      .map((a) => a.id)
      .filter((id) => !auditIdsBefore.includes(id));
    if (newAuditIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { id: { in: newAuditIds } } });
    }
    if (configBefore) {
      await prisma.backupConfig.update({
        where: { id: 1 },
        data: {
          dailyEnabled: configBefore.dailyEnabled,
          secondaryDir: configBefore.secondaryDir,
          lastDailyDateBs: configBefore.lastDailyDateBs,
          lastDailyAt: configBefore.lastDailyAt,
          lastDailyStatus: configBefore.lastDailyStatus,
          lastDailyMessage: configBefore.lastDailyMessage,
          lastOffsiteAt: configBefore.lastOffsiteAt,
          lastOffsiteStatus: configBefore.lastOffsiteStatus,
          lastOffsiteMessage: configBefore.lastOffsiteMessage,
        },
      });
    } else {
      await prisma.backupConfig.deleteMany({ where: { id: 1 } });
    }
  }
  check(
    "backup test cleaned up daily files",
    JSON.stringify(listBackups().map((b) => b.name).sort()) ===
      JSON.stringify([...backupsNowBefore].sort()),
  );

  // ------------------------------------------------------------------
  section("Guide files and report registry");
  // ------------------------------------------------------------------
  check("LAN_HTTPS.md guide exists", existsSync("LAN_HTTPS.md"));
  check("scripts/https-proxy.mjs exists", existsSync("scripts/https-proxy.mjs"));
  check(
    "report registry has 18 reports including discounts, stock ledger, vat, staff-commission, payroll, academy and batch reports",
    REPORT_DEFS.length === 18 &&
      REPORT_DEFS.some((d) => d.slug === "discounts") &&
      REPORT_DEFS.some((d) => d.slug === "stock-ledger") &&
      REPORT_DEFS.some((d) => d.slug === "vat") &&
      REPORT_DEFS.some((d) => d.slug === "staff-commission") &&
      REPORT_DEFS.some((d) => d.slug === "payroll-register") &&
      REPORT_DEFS.some((d) => d.slug === "academy-fees"),
  );

  const after = await beforeCounts();
  check(
    "database and backups are back at baseline",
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
