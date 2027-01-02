// Whole-project data integrity verification.
// 1. Checks the baseline database with collectDataIntegrityIssues().
// 2. Rejects untagged party lines and unsafe manual / QR bank use.
// 3. Runs real sale, purchase, return, wallet, staff, receipt, payment, QR settlement
//    and manual reversal operations inside one rolled-back transaction.
// 4. Re-runs collectDataIntegrityIssues() after the synthetic operations.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { prisma, ensureWal } from "../src/lib/db";
import { CODES } from "../src/lib/coa";
import { adToBs, nepalToday } from "../src/lib/dates";
import { collectDataIntegrityIssues } from "../src/lib/data-integrity";
import { accountIdByCode, postVoucher } from "../src/lib/accounting/post";
import { postManualVoucher } from "../src/lib/manual-voucher-service";
import { reversePostedVoucher } from "../src/lib/reversal-service";
import { topUpWallet } from "../src/lib/wallet-service";
import { giveStaffAdvance, payStaff, repayStaffAdvance } from "../src/lib/payroll-service";
import { createPurchase, payVendor } from "../src/lib/purchases-service";
import { addTillMovement, openTill } from "../src/lib/till-service";
import { createPurchaseReturn, createSalesReturn } from "../src/lib/returns-service";
import { createSale } from "../src/lib/sales-service";
import { collectCustomerDue } from "../src/lib/dues-service";
import { listPendingQrCollections, recordSettlement } from "../src/lib/settlement-service";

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

function issueText(issues: Array<{ code: string; message: string; ref?: string }>): string {
  return issues
    .slice(0, 8)
    .map((i) => `${i.code}: ${i.message}${i.ref ? ` [${i.ref}]` : ""}`)
    .join("; ");
}

async function main() {
  await ensureWal();
  const counts = async () => ({
    accounts: await prisma.account.count(),
    vouchers: await prisma.voucher.count(),
    voucherLines: await prisma.voucherLine.count(),
    audits: await prisma.auditLog.count(),
    customers: await prisma.customer.count(),
    vendors: await prisma.vendor.count(),
    staff: await prisma.staff.count(),
    students: await prisma.student.count(),
    items: await prisma.item.count(),
    sales: await prisma.sale.count(),
    purchases: await prisma.purchase.count(),
    salesReturns: await prisma.salesReturn.count(),
    purchaseReturns: await prisma.purchaseReturn.count(),
    dueReceipts: await prisma.dueReceipt.count(),
    vendorPayments: await prisma.vendorPayment.count(),
    walletTransactions: await prisma.walletTransaction.count(),
    staffAdvances: await prisma.staffAdvance.count(),
    staffPayments: await prisma.staffPayment.count(),
    settlements: await prisma.paymentSettlement.count(),
    tillSessions: await prisma.tillSession.count(),
    tillMovements: await prisma.tillMovement.count(),
    stockMovements: await prisma.stockMovement.count(),
    bankAccounts: await prisma.bankAccount.count(),
  });
  const before = await counts();

  try {
    await prisma.$transaction(
      async (tx) => {
        const admin = await tx.user.findUniqueOrThrow({ where: { username: "admin" } });

        section("Baseline database");
        {
          const baseline = await collectDataIntegrityIssues(tx);
          check(
            "existing database passes all data integrity checks",
            baseline.ok,
            issueText(baseline.issues),
          );
        }

        // Ensure a till session exists for cash and till guard checks on a clean database.
        const existingOpen = await tx.tillSession.findFirst({ where: { status: "OPEN" } });
        if (!existingOpen) {
          await openTill(tx, {
            openingFloatPaisa: 0,
            openingDenomsJson: null,
            sourceAccountId: null,
            userId: admin.id,
          });
        }

        section("Party tags and unsafe account guards");
        {
          const revenueId = await accountIdByCode(tx, CODES.SERVICE_REVENUE);
          const receivableId = await accountIdByCode(tx, CODES.RECEIVABLE);
          const payableId = await accountIdByCode(tx, CODES.PAYABLE);
          const advancesId = await accountIdByCode(tx, CODES.CUSTOMER_ADVANCES);
          const pettyId = await accountIdByCode(tx, CODES.PETTY_CASH);
          const customer = await tx.customer.create({
            data: { name: "Integrity Guard Customer", phone: "9800099001" },
          });
          const vendor = await tx.vendor.create({ data: { name: "Integrity Guard Vendor" } });
          const bankGroup = await tx.account.findFirstOrThrow({
            where: { code: "1020", isGroup: true },
          });
          const qrLedger = await tx.account.create({
            data: {
              code: "1020-DI-QR",
              name: "Integrity QR Clearing",
              type: "ASSET",
              classification: "CURRENT_ASSET",
              normalBalance: "DEBIT",
              parentId: bankGroup.id,
              isBank: true,
            },
          });
          const qrBank = await tx.bankAccount.create({
            data: {
              name: "Integrity QR Account",
              bankName: "Integrity Provider",
              accountNumber: "DI-QR-001",
              type: "QR_SETTLEMENT",
              accountId: qrLedger.id,
            },
          });
          const date = nepalToday();

          check(
            "manual voucher rejects an untagged Accounts Receivable line",
            await rejects(
              () =>
                postManualVoucher(tx, {
                  kind: "JOURNAL",
                  adDate: date,
                  narration: "Untagged AR guard",
                  lines: [
                    { accountId: receivableId, debitPaisa: 1000, creditPaisa: 0 },
                    { accountId: revenueId, debitPaisa: 0, creditPaisa: 1000 },
                  ],
                  userId: admin.id,
                }),
              "Customer party",
            ),
          );
          check(
            "manual voucher rejects an untagged Accounts Payable line",
            await rejects(
              () =>
                postManualVoucher(tx, {
                  kind: "JOURNAL",
                  adDate: date,
                  narration: "Untagged AP guard",
                  lines: [
                    { accountId: pettyId, debitPaisa: 1000, creditPaisa: 0 },
                    { accountId: payableId, debitPaisa: 0, creditPaisa: 1000 },
                  ],
                  userId: admin.id,
                }),
              "Vendor party",
            ),
          );
          check(
            "manual voucher rejects mixing Accounts Receivable and Accounts Payable",
            await rejects(
              () =>
                postManualVoucher(tx, {
                  kind: "JOURNAL",
                  adDate: date,
                  narration: "Mixed AR/AP guard",
                  lines: [
                    { accountId: receivableId, debitPaisa: 1000, creditPaisa: 0 },
                    { accountId: payableId, debitPaisa: 0, creditPaisa: 1000 },
                  ],
                  userId: admin.id,
                }),
              "cannot mix",
            ),
          );
          check(
            "manual voucher rejects customer advances (2100) direct posting",
            await rejects(
              () =>
                postManualVoucher(tx, {
                  kind: "JOURNAL",
                  adDate: date,
                  narration: "Blocked control account",
                  lines: [
                    { accountId: pettyId, debitPaisa: 1000, creditPaisa: 0 },
                    { accountId: advancesId, debitPaisa: 0, creditPaisa: 1000 },
                  ],
                  userId: admin.id,
                }),
              "own transaction screen",
            ),
          );
          check(
            "manual voucher rejects posting to a QR settlement account",
            await rejects(
              () =>
                postManualVoucher(tx, {
                  kind: "JOURNAL",
                  adDate: date,
                  narration: "Blocked QR account",
                  lines: [
                    { accountId: pettyId, debitPaisa: 1000, creditPaisa: 0 },
                    { accountId: qrLedger.id, debitPaisa: 0, creditPaisa: 1000 },
                  ],
                  userId: admin.id,
                }),
              "QR settlement",
            ),
          );
          check(
            "postVoucher rejects an untagged control account line",
            await rejects(
              () =>
                postVoucher(tx, {
                  type: "JOURNAL",
                  adDate: date,
                  narration: "Central tag guard",
                  createdById: admin.id,
                  lines: [
                    { accountId: receivableId, debitPaisa: 1000, creditPaisa: 0 },
                    { accountId: revenueId, debitPaisa: 0, creditPaisa: 1000 },
                  ],
                }),
              "needs a CUSTOMER party tag",
            ),
          );
          check(
            "postVoucher rejects a missing customer party",
            await rejects(
              () =>
                postVoucher(tx, {
                  type: "JOURNAL",
                  adDate: date,
                  narration: "Missing party guard",
                  createdById: admin.id,
                  lines: [
                    {
                      accountId: receivableId,
                      debitPaisa: 1000,
                      creditPaisa: 0,
                      partyType: "CUSTOMER",
                      partyId: "missing-customer-id",
                    },
                    { accountId: revenueId, debitPaisa: 0, creditPaisa: 1000 },
                  ],
                }),
              "does not exist",
            ),
          );
          check(
            "postVoucher rejects a partial party tag",
            await rejects(
              () =>
                postVoucher(tx, {
                  type: "JOURNAL",
                  adDate: date,
                  narration: "Partial party guard",
                  createdById: admin.id,
                  lines: [
                    {
                      accountId: receivableId,
                      debitPaisa: 1000,
                      creditPaisa: 0,
                      partyType: "CUSTOMER",
                    },
                    { accountId: revenueId, debitPaisa: 0, creditPaisa: 1000 },
                  ],
                }),
              "both a party type",
            ),
          );

          const manual = await postManualVoucher(tx, {
            kind: "JOURNAL",
            adDate: date,
            narration: "Tagged manual journal guard",
            party: { type: "CUSTOMER", id: customer.id },
            lines: [
              { accountId: receivableId, debitPaisa: 2500, creditPaisa: 0 },
              { accountId: revenueId, debitPaisa: 0, creditPaisa: 2500 },
            ],
            userId: admin.id,
          });
          const reversed = await reversePostedVoucher(tx, { voucherId: manual.id, userId: admin.id });
          check(
            "reversing a tagged manual journal keeps the customer tag on the AR credit",
            reversed.reversal.lines.some(
              (l) =>
                l.accountId === receivableId &&
                l.creditPaisa === 2500 &&
                l.partyType === "CUSTOMER" &&
                l.partyId === customer.id,
            ),
          );

          // Guard direct QR bank account use in other services.
          check(
            "wallet top-up rejects a QR settlement bank account",
            await rejects(
              () =>
                topUpWallet(tx, {
                  customerId: customer.id,
                  amountPaisa: 5000,
                  mode: "BANK",
                  bankAccountId: qrBank.id,
                  userId: admin.id,
                }),
              "QR settlement",
            ),
          );
          const staff = await tx.staff.create({
            data: { name: "Integrity Staff", phone: "9800099002", commissionRateBp: 1000 },
          });
          check(
            "staff advance rejects a QR settlement bank account",
            await rejects(
              () =>
                giveStaffAdvance(tx, {
                  staffId: staff.id,
                  amountPaisa: 10000,
                  mode: "BANK",
                  bankAccountId: qrBank.id,
                  userId: admin.id,
                }),
              "QR settlement",
            ),
          );
          const product = await tx.item.create({
            data: {
              kind: "RETAIL_PRODUCT",
              name: "Integrity Product",
              unit: "pcs",
              salePricePaisa: 100000,
              purchasePricePaisa: 60000,
            },
          });
          check(
            "purchase rejects a QR settlement bank account",
            await rejects(
              () =>
                createPurchase(tx, {
                  vendorId: vendor.id,
                  paymentMode: "BANK",
                  bankAccountId: qrBank.id,
                  lines: [{ itemId: product.id, qtyMilli: 1000, unitCostPaisa: 60000 }],
                  userId: admin.id,
                }),
              "QR settlement",
            ),
          );
          await postManualVoucher(tx, {
            kind: "JOURNAL",
            adDate: date,
            narration: "Vendor payable for guard check",
            party: { type: "VENDOR", id: vendor.id },
            lines: [
              { accountId: pettyId, debitPaisa: 10000, creditPaisa: 0 },
              { accountId: payableId, debitPaisa: 0, creditPaisa: 10000 },
            ],
            userId: admin.id,
          });
          check(
            "vendor payment rejects a QR settlement bank account",
            await rejects(
              () =>
                payVendor(tx, {
                  vendorId: vendor.id,
                  amountPaisa: 5000,
                  mode: "BANK",
                  bankAccountId: qrBank.id,
                  userId: admin.id,
                }),
              "QR settlement",
            ),
          );
          check(
            "till cash movement rejects a QR settlement account",
            await rejects(
              () =>
                addTillMovement(tx, {
                  type: "CASH_IN",
                  amountPaisa: 1000,
                  accountId: qrLedger.id,
                  userId: admin.id,
                }),
              "QR settlement",
            ),
          );
        }

        section("Synthetic operations through every core accounting flow");
        {
          const today = nepalToday();
          const todayBs = adToBs(today);
          await tx.companyProfile.update({
            where: { id: 1 },
            data: { billingType: "VAT", vatEnabled: true, vatRatePercent: 13 },
          });

          let openSession = await tx.tillSession.findFirst({ where: { status: "OPEN" } });
          if (!openSession) {
            openSession = await openTill(tx, {
              openingFloatPaisa: 0,
              openingDenomsJson: null,
              sourceAccountId: null,
              userId: admin.id,
            });
          }

          const customer = await tx.customer.create({
            data: { name: "Integrity Customer", phone: "9800099010", creditLimitPaisa: 1000000 },
          });
          const vendor = await tx.vendor.create({
            data: { name: "Integrity Vendor", phone: "9800099011" },
          });
          const staff = await tx.staff.create({
            data: { name: "Integrity Staff", phone: "9800099012", commissionRateBp: 1000 },
          });
          const product = await tx.item.create({
            data: {
              kind: "RETAIL_PRODUCT",
              name: "Integrity Products",
              unit: "pcs",
              salePricePaisa: 100000,
              purchasePricePaisa: 60000,
            },
          });
          const service = await tx.item.create({
            data: {
              kind: "SERVICE",
              name: "Integrity Service",
              unit: "service",
              salePricePaisa: 50000,
              purchasePricePaisa: 0,
            },
          });
          const bankGroup = await tx.account.findFirstOrThrow({
            where: { code: "1020", isGroup: true },
          });
          const bankLedger = await tx.account.create({
            data: {
              code: "1020-DI-BANK",
              name: "Integrity Bank",
              type: "ASSET",
              classification: "CURRENT_ASSET",
              normalBalance: "DEBIT",
              parentId: bankGroup.id,
              isBank: true,
            },
          });
          const bank = await tx.bankAccount.create({
            data: {
              name: "Integrity Bank Account",
              bankName: "Integrity Bank",
              accountNumber: "DI-BANK-001",
              type: "CURRENT",
              accountId: bankLedger.id,
            },
          });
          const qrLedger = await tx.account.create({
            data: {
              code: "1020-DI-QRX",
              name: "Integrity QR Clearing 2",
              type: "ASSET",
              classification: "CURRENT_ASSET",
              normalBalance: "DEBIT",
              parentId: bankGroup.id,
              isBank: true,
            },
          });
          const qrBank = await tx.bankAccount.create({
            data: {
              name: "Integrity QR Account 2",
              bankName: "Integrity Provider",
              accountNumber: "DI-QR-002",
              type: "QR_SETTLEMENT",
              accountId: qrLedger.id,
            },
          });

          // Purchase on credit, then a partial purchase return.
          const purchaseResult = await createPurchase(tx, {
            vendorId: vendor.id,
            paymentMode: "CREDIT",
            lines: [
              {
                itemId: product.id,
                qtyMilli: 10000,
                unitCostPaisa: 60000,
                batchNo: "DI-BATCH",
              },
            ],
            userId: admin.id,
          });
          const purchase = purchaseResult.purchase;
          await createPurchaseReturn(tx, {
            purchaseId: purchase.id,
            lines: [{ purchaseLineId: purchase.lines[0].id, qtyMilli: 1000 }],
            userId: admin.id,
          });
          await payVendor(tx, {
            vendorId: vendor.id,
            amountPaisa: 50000,
            mode: "BANK",
            bankAccountId: bank.id,
            userId: admin.id,
          });

          // Wallet top-up, then a POS sale paid by wallet and cash with staff commission.
          await topUpWallet(tx, {
            customerId: customer.id,
            amountPaisa: 50000,
            mode: "CASH",
            userId: admin.id,
          });
          const sale1 = await createSale(tx, {
            cashierId: admin.id,
            customerId: customer.id,
            items: [
              { itemId: product.id, qtyMilli: 2000, lineDiscountPaisa: 5000, staffId: staff.id },
            ],
            discountPaisa: 0,
            payments: [
              { mode: "WALLET", amountPaisa: 50000 },
              { mode: "CASH", amountPaisa: 170350 },
            ],
          });
          // Credit service sale with staff commission.
          await createSale(tx, {
            cashierId: admin.id,
            customerId: customer.id,
            items: [{ itemId: service.id, qtyMilli: 1000, staffId: staff.id }],
            discountPaisa: 0,
            payments: [{ mode: "CREDIT", amountPaisa: 56500 }],
          });

          // Return one product line from sale1: rejects QR bank, then posts a cash refund.
          check(
            "sales return rejects a QR settlement bank refund account",
            await rejects(
              () =>
                createSalesReturn(tx, {
                  saleId: sale1.id,
                  lines: [{ saleItemId: sale1.items[0].id, qtyMilli: 1000 }],
                  refundMode: "BANK",
                  bankAccountId: qrBank.id,
                  userId: admin.id,
                }),
              "QR settlement",
            ),
          );
          const salesReturn = await createSalesReturn(tx, {
            saleId: sale1.id,
            lines: [{ saleItemId: sale1.items[0].id, qtyMilli: 1000 }],
            refundMode: "CASH",
            userId: admin.id,
          });
          check(
            "partial sales return stores and posts the reversed staff commission",
            salesReturn.lines[0]?.commissionPaisa === 9750,
            `${salesReturn.lines[0]?.commissionPaisa}`,
          );

          // Simulate an older partial return that stored no commission and posted no commission lines.
          // The final return must catch up the full missing commission for that staff member.
          {
            const commissionPayableId = await accountIdByCode(tx, CODES.COMMISSION_PAYABLE);
            const salariesId = await accountIdByCode(tx, CODES.SALARIES);
            await tx.voucherLine.deleteMany({
              where: {
                voucherId: salesReturn.voucherId,
                accountId: { in: [commissionPayableId, salariesId] },
              },
            });
            const legacyLines = await tx.voucherLine.aggregate({
              where: { voucherId: salesReturn.voucherId },
              _sum: { debitPaisa: true },
            });
            await tx.voucher.update({
              where: { id: salesReturn.voucherId },
              data: { totalPaisa: legacyLines._sum.debitPaisa ?? 0 },
            });
            await tx.salesReturnLine.updateMany({
              where: { salesReturnId: salesReturn.id },
              data: { commissionPaisa: 0 },
            });
            const legacyFinish = await createSalesReturn(tx, {
              saleId: sale1.id,
              lines: [{ saleItemId: sale1.items[0].id, qtyMilli: 1000 }],
              refundMode: "CASH",
              userId: admin.id,
            });
            check(
              "final return catches up commission missing from an older return",
              legacyFinish.lines[0]?.commissionPaisa === 19500,
              `${legacyFinish.lines[0]?.commissionPaisa}`,
            );
          }

          // Due receipt to regular bank, then QR collection and settlement.
          await collectCustomerDue(tx, {
            customerId: customer.id,
            amountPaisa: 20000,
            mode: "BANK",
            bankAccountId: bank.id,
            userId: admin.id,
          });
          const qrSale = await createSale(tx, {
            cashierId: admin.id,
            customerId: customer.id,
            items: [{ itemId: product.id, qtyMilli: 1000 }],
            discountPaisa: 0,
            payments: [
              {
                mode: "BANK",
                amountPaisa: 113000,
                bankAccountId: qrBank.id,
                provider: "ESEWA",
                providerTxnId: "DI-QR-TXN-1",
                feePaisa: 500,
              },
            ],
          });
          await collectCustomerDue(tx, {
            customerId: customer.id,
            amountPaisa: 30000,
            mode: "BANK",
            bankAccountId: qrBank.id,
            userId: admin.id,
          });
          const pending = await listPendingQrCollections(tx);
          check(
            "pending QR collections include the synthetic sale and due receipt",
            pending.some((g) => g.sourceBankAccountId === qrBank.id && g.salesCount === 1) &&
              pending.some((g) => g.sourceBankAccountId === qrBank.id && g.receiptsCount === 1),
            JSON.stringify(pending.filter((g) => g.sourceBankAccountId === qrBank.id)),
          );
          await recordSettlement(tx, {
            provider: "ESEWA",
            adDate: today,
            sourceBankAccountId: qrBank.id,
            collectionBsDate: todayBs,
            collectionProvider: "ESEWA",
            bankAccountId: bank.id,
            grossPaisa: qrSale.totalPaisa,
            feePaisa: 500,
            userId: admin.id,
          });
          await recordSettlement(tx, {
            provider: "FONEPAY",
            adDate: today,
            sourceBankAccountId: qrBank.id,
            collectionBsDate: todayBs,
            collectionProvider: null,
            bankAccountId: bank.id,
            grossPaisa: 30000,
            feePaisa: 300,
            userId: admin.id,
          });

          // Staff advance, repayment and commission payment.
          await giveStaffAdvance(tx, {
            staffId: staff.id,
            amountPaisa: 10000,
            mode: "CASH",
            userId: admin.id,
          });
          await repayStaffAdvance(tx, {
            staffId: staff.id,
            amountPaisa: 4000,
            mode: "CASH",
            userId: admin.id,
          });
          await payStaff(tx, {
            staffId: staff.id,
            salaryPaisa: 0,
            commissionPaisa: 4000,
            mode: "BANK",
            bankAccountId: bank.id,
            userId: admin.id,
          });

          // Re-check the whole database after all synthetic operations.
          const afterOps = await collectDataIntegrityIssues(tx);
          check(
            "all synthetic operations pass every data integrity check",
            afterOps.ok,
            issueText(afterOps.issues),
          );
        }

        throw new Rollback();
      },
      { timeout: 60_000 },
    );
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }

  section("Rollback safety");
  const after = await counts();
  check(
    "database unchanged after rollback",
    JSON.stringify(before) === JSON.stringify(after),
    JSON.stringify({ before, after }),
  );

  console.log(`\n${passed} checks passed, ${failures.length} failed`);
  if (failures.length > 0) {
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
