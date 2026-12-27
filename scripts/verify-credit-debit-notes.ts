// Credit note (CRN) and debit note (DBN) verification: balanced vouchers, optional party
// tagging on AR/AP lines, credit/debit note numbering, validation, reversal, reports and
// rollback safety.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { prisma, ensureWal } from "../src/lib/db";
import { CODES } from "../src/lib/coa";
import { adToFiscalYear, formatAdDate, nepalToday } from "../src/lib/dates";
import { postManualVoucher } from "../src/lib/manual-voucher-service";
import { partyBalancePaisa } from "../src/lib/accounting/parties";
import { isReversibleVoucher, reversePostedVoucher } from "../src/lib/reversal-service";
import { resolvePeriod } from "../src/lib/reports/period";
import { buildTrialBalance } from "../src/lib/reports/builders";
import { voucherTypeLabel } from "../src/lib/reports/types";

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
  await ensureWal();
  const counts = async () => ({
    accounts: await prisma.account.count(),
    vouchers: await prisma.voucher.count(),
    lines: await prisma.voucherLine.count(),
    audits: await prisma.auditLog.count(),
    customers: await prisma.customer.count(),
    vendors: await prisma.vendor.count(),
    tills: await prisma.tillSession.count(),
  });
  const before = await counts();

  try {
    await prisma.$transaction(async (tx) => {
      const admin = await tx.user.findUniqueOrThrow({ where: { username: "admin" } });
      const byCode = new Map((await tx.account.findMany()).map((a) => [a.code, a.id]));
      const acc = (code: string) => byCode.get(code)!;
      const tillId = acc(CODES.CASH_TILL);
      const pettyId = acc(CODES.PETTY_CASH);
      const receivableId = acc(CODES.RECEIVABLE);
      const payableId = acc(CODES.PAYABLE);
      const inventoryId = acc(CODES.INVENTORY_RETAIL);
      const productSalesId = acc(CODES.PRODUCT_SALES);
      const serviceRevenueId = acc(CODES.SERVICE_REVENUE);
      const utilitiesId = acc(CODES.UTILITIES);
      const bankGroupId = acc(CODES.BANK_GROUP);
      const expenseRow = await tx.account.findUniqueOrThrow({ where: { code: CODES.OTHER_EXPENSES } });

      const customer = await tx.customer.create({
        data: { name: "Note Test Customer", phone: "9800000051", creditLimitPaisa: 0 },
      });
      const inactiveCustomer = await tx.customer.create({
        data: { name: "Inactive Note Customer", active: false },
      });
      const vendor = await tx.vendor.create({ data: { name: "Note Test Vendor" } });
      const inactiveVendor = await tx.vendor.create({
        data: { name: "Inactive Note Vendor", active: false },
      });
      const inactiveAccount = await tx.account.create({
        data: {
          code: "6997",
          name: "Inactive Note Expense",
          type: expenseRow.type,
          classification: expenseRow.classification,
          normalBalance: expenseRow.normalBalance,
          active: false,
        },
      });

      const date = nepalToday();
      const voucherOf = async (id: string) =>
        tx.voucher.findUniqueOrThrow({ where: { id }, include: { lines: true } });
      const balance = async (accountId: string) =>
        (await tx.voucherLine.findMany({ where: { accountId } })).reduce(
          (s, l) => s + l.debitPaisa - l.creditPaisa,
          0,
        );
      const balanced = (lines: { debitPaisa: number; creditPaisa: number }[]) =>
        lines.reduce((s, l) => s + l.debitPaisa, 0) === lines.reduce((s, l) => s + l.creditPaisa, 0);

      // ------------------------------------------------------------------
      section("Credit note vouchers");
      const cn1 = await postManualVoucher(tx, {
        kind: "CREDIT_NOTE",
        adDate: date,
        narration: "Customer allowance paid from petty cash",
        lines: [
          { accountId: serviceRevenueId, debitPaisa: 15000, creditPaisa: 0 },
          { accountId: pettyId, debitPaisa: 0, creditPaisa: 15000 },
        ],
        userId: admin.id,
      });
      {
        check(
          "credit note posts a CREDIT_NOTE voucher with CRN prefix",
          cn1.type === "CREDIT_NOTE" && /^CRN-\d{4}-0001$/.test(cn1.voucherNo),
          `${cn1.type} ${cn1.voucherNo}`,
        );
        check(
          "credit note stores dual date, narration and balanced lines",
          formatAdDate(cn1.adDate) === formatAdDate(date) &&
            cn1.bsDate.length === 10 &&
            /^\d{4}\/\d{2}$/.test(cn1.bsFiscalYear) &&
            cn1.narration === "Customer allowance paid from petty cash" &&
            cn1.lines.length === 2 &&
            balanced(cn1.lines) &&
            cn1.totalPaisa === 15000 &&
            cn1.lines.every((l) => l.partyType === null && l.partyId === null),
        );
        check(
          "credit note without party debits Revenue 15000 and credits Petty Cash 15000",
          (await balance(serviceRevenueId)) === 15000 && (await balance(pettyId)) === -15000,
        );
        const audit = await tx.auditLog.findFirst({
          where: { action: "VOUCHER_POST", entityId: cn1.id },
        });
        check(
          "credit note audit names the voucher, Credit Note kind and amount",
          audit?.entity === "Voucher" &&
            (audit?.details ?? "").includes(cn1.voucherNo) &&
            (audit?.details ?? "").includes("Credit Note") &&
            (audit?.details ?? "").includes("15000 paisa"),
        );
      }

      const cn2 = await postManualVoucher(tx, {
        kind: "CREDIT_NOTE",
        adDate: date,
        narration: "Retail product returned by customer",
        party: { type: "CUSTOMER", id: customer.id },
        lines: [
          { accountId: productSalesId, debitPaisa: 8000, creditPaisa: 0 },
          { accountId: receivableId, debitPaisa: 0, creditPaisa: 8000 },
        ],
        userId: admin.id,
      });
      check(
        "credit note with customer party tags only the Accounts Receivable line and increments CRN",
        /^CRN-\d{4}-0002$/.test(cn2.voucherNo) &&
          cn2.lines.some(
            (l) =>
              l.accountId === productSalesId &&
              l.debitPaisa === 8000 &&
              l.partyType === null &&
              l.partyId === null,
          ) &&
          cn2.lines.some(
            (l) =>
              l.accountId === receivableId &&
              l.creditPaisa === 8000 &&
              l.partyType === "CUSTOMER" &&
              l.partyId === customer.id,
          ),
        cn2.voucherNo,
      );
      check(
        "customer receivable sub-ledger is -8000 after the credit note",
        (await partyBalancePaisa(tx, {
          accountCode: CODES.RECEIVABLE,
          partyType: "CUSTOMER",
          partyId: customer.id,
        })) === -8000,
      );
      const cn2Audit = await tx.auditLog.findFirst({
        where: { action: "VOUCHER_POST", entityId: cn2.id },
      });
      check(
        "credit note audit includes the customer party name",
        (cn2Audit?.details ?? "").includes(customer.name) &&
          (cn2Audit?.details ?? "").includes("Credit Note"),
      );

      // ------------------------------------------------------------------
      section("Debit note vouchers");
      const dn1 = await postManualVoucher(tx, {
        kind: "DEBIT_NOTE",
        adDate: date,
        narration: "Retail stock returned to vendor",
        party: { type: "VENDOR", id: vendor.id },
        lines: [
          { accountId: payableId, debitPaisa: 10000, creditPaisa: 0 },
          { accountId: inventoryId, debitPaisa: 0, creditPaisa: 10000 },
        ],
        userId: admin.id,
      });
      {
        check(
          "debit note posts a DEBIT_NOTE voucher with DBN prefix",
          dn1.type === "DEBIT_NOTE" && /^DBN-\d{4}-0001$/.test(dn1.voucherNo),
          `${dn1.type} ${dn1.voucherNo}`,
        );
        check(
          "debit note with vendor party tags only the Accounts Payable line",
          dn1.lines.some(
            (l) =>
              l.accountId === payableId &&
              l.debitPaisa === 10000 &&
              l.partyType === "VENDOR" &&
              l.partyId === vendor.id,
          ) &&
            dn1.lines.some(
              (l) =>
                l.accountId === inventoryId &&
                l.creditPaisa === 10000 &&
                l.partyType === null &&
                l.partyId === null,
            ) &&
            balanced(dn1.lines) &&
            dn1.totalPaisa === 10000,
        );
        check(
          "vendor payable sub-ledger is -10000 (debited) after the debit note",
          (await partyBalancePaisa(tx, {
            accountCode: CODES.PAYABLE,
            partyType: "VENDOR",
            partyId: vendor.id,
          })) === -10000,
        );
        const audit = await tx.auditLog.findFirst({
          where: { action: "VOUCHER_POST", entityId: dn1.id },
        });
        check(
          "debit note audit names the Debit Note kind, amount and vendor party",
          (audit?.details ?? "").includes(dn1.voucherNo) &&
            (audit?.details ?? "").includes("Debit Note") &&
            (audit?.details ?? "").includes("10000 paisa") &&
            (audit?.details ?? "").includes(vendor.name),
        );
      }

      const dn2 = await postManualVoucher(tx, {
        kind: "DEBIT_NOTE",
        adDate: date,
        narration: "Price adjustment with supplier",
        lines: [
          { accountId: utilitiesId, debitPaisa: 5000, creditPaisa: 0 },
          { accountId: pettyId, debitPaisa: 0, creditPaisa: 5000 },
        ],
        userId: admin.id,
      });
      check(
        "debit note without party posts DBN-0002 and leaves all lines untagged",
        dn2.type === "DEBIT_NOTE" &&
          /^DBN-\d{4}-0002$/.test(dn2.voucherNo) &&
          dn2.totalPaisa === 5000 &&
          dn2.lines.every((l) => l.partyType === null && l.partyId === null),
        dn2.voucherNo,
      );

      // ------------------------------------------------------------------
      section("Credit and debit note validation");
      {
        const vouchersBefore = await tx.voucher.count();
        check(
          "unbalanced credit note is rejected",
          await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "CREDIT_NOTE",
                adDate: date,
                narration: "Unbalanced credit note",
                lines: [
                  { accountId: serviceRevenueId, debitPaisa: 1000, creditPaisa: 0 },
                  { accountId: receivableId, debitPaisa: 0, creditPaisa: 900 },
                ],
                userId: admin.id,
              }),
            "not balanced",
          ),
        );
        check(
          "unbalanced debit note is rejected",
          await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "DEBIT_NOTE",
                adDate: date,
                narration: "Unbalanced debit note",
                lines: [
                  { accountId: payableId, debitPaisa: 900, creditPaisa: 0 },
                  { accountId: inventoryId, debitPaisa: 0, creditPaisa: 1000 },
                ],
                userId: admin.id,
              }),
            "not balanced",
          ),
        );
        check(
          "single-line note and line with both debit and credit are rejected",
          (await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "CREDIT_NOTE",
                adDate: date,
                narration: "One line",
                lines: [{ accountId: serviceRevenueId, debitPaisa: 1000, creditPaisa: 0 }],
                userId: admin.id,
              }),
            "at least two lines",
          )) &&
            (await rejects(
              () =>
                postManualVoucher(tx, {
                  kind: "DEBIT_NOTE",
                  adDate: date,
                  narration: "Both sides",
                  lines: [
                    { accountId: payableId, debitPaisa: 1000, creditPaisa: 1000 },
                    { accountId: inventoryId, debitPaisa: 0, creditPaisa: 1000 },
                  ],
                  userId: admin.id,
                }),
              "not both",
            )),
        );
        check(
          "Cash in Till is rejected on credit and debit notes",
          (await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "CREDIT_NOTE",
                adDate: date,
                narration: "Cash in till credit note",
                lines: [
                  { accountId: serviceRevenueId, debitPaisa: 1000, creditPaisa: 0 },
                  { accountId: tillId, debitPaisa: 0, creditPaisa: 1000 },
                ],
                userId: admin.id,
              }),
            "Cash in Till",
          )) &&
            (await rejects(
              () =>
                postManualVoucher(tx, {
                  kind: "DEBIT_NOTE",
                  adDate: date,
                  narration: "Cash in till debit note",
                  lines: [
                    { accountId: inventoryId, debitPaisa: 1000, creditPaisa: 0 },
                    { accountId: tillId, debitPaisa: 0, creditPaisa: 1000 },
                  ],
                  userId: admin.id,
                }),
              "Cash in Till",
            )),
        );
        check(
          "group and inactive accounts are rejected on notes",
          (await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "CREDIT_NOTE",
                adDate: date,
                narration: "Group account",
                lines: [
                  { accountId: bankGroupId, debitPaisa: 1000, creditPaisa: 0 },
                  { accountId: payableId, debitPaisa: 0, creditPaisa: 1000 },
                ],
                userId: admin.id,
              }),
            "group account",
          )) &&
            (await rejects(
              () =>
                postManualVoucher(tx, {
                  kind: "DEBIT_NOTE",
                  adDate: date,
                  narration: "Inactive account",
                  lines: [
                    { accountId: inactiveAccount.id, debitPaisa: 1000, creditPaisa: 0 },
                    { accountId: payableId, debitPaisa: 0, creditPaisa: 1000 },
                  ],
                  userId: admin.id,
                }),
              "inactive account",
            )),
        );
        check(
          "customer party on a credit note needs an Accounts Receivable line",
          await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "CREDIT_NOTE",
                adDate: date,
                narration: "Customer without AR",
                party: { type: "CUSTOMER", id: customer.id },
                lines: [
                  { accountId: serviceRevenueId, debitPaisa: 1000, creditPaisa: 0 },
                  { accountId: pettyId, debitPaisa: 0, creditPaisa: 1000 },
                ],
                userId: admin.id,
              }),
            "Accounts Receivable (1100)",
          ),
        );
        check(
          "vendor party on a debit note needs an Accounts Payable line",
          await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "DEBIT_NOTE",
                adDate: date,
                narration: "Vendor without AP",
                party: { type: "VENDOR", id: vendor.id },
                lines: [
                  { accountId: utilitiesId, debitPaisa: 1000, creditPaisa: 0 },
                  { accountId: pettyId, debitPaisa: 0, creditPaisa: 1000 },
                ],
                userId: admin.id,
              }),
            "Accounts Payable (2000)",
          ),
        );
        check(
          "inactive customer and vendor parties are rejected on notes",
          (await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "CREDIT_NOTE",
                adDate: date,
                narration: "Inactive customer",
                party: { type: "CUSTOMER", id: inactiveCustomer.id },
                lines: [
                  { accountId: productSalesId, debitPaisa: 1000, creditPaisa: 0 },
                  { accountId: receivableId, debitPaisa: 0, creditPaisa: 1000 },
                ],
                userId: admin.id,
              }),
            "active customer",
          )) &&
            (await rejects(
              () =>
                postManualVoucher(tx, {
                  kind: "DEBIT_NOTE",
                  adDate: date,
                  narration: "Inactive vendor",
                  party: { type: "VENDOR", id: inactiveVendor.id },
                  lines: [
                    { accountId: payableId, debitPaisa: 1000, creditPaisa: 0 },
                    { accountId: inventoryId, debitPaisa: 0, creditPaisa: 1000 },
                  ],
                  userId: admin.id,
                }),
              "active vendor",
            )),
        );
        check(
          "missing narration and invalid kind are rejected on notes",
          (await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "CREDIT_NOTE",
                adDate: date,
                narration: "   ",
                lines: [
                  { accountId: serviceRevenueId, debitPaisa: 1000, creditPaisa: 0 },
                  { accountId: pettyId, debitPaisa: 0, creditPaisa: 1000 },
                ],
                userId: admin.id,
              }),
            "Narration is required",
          )) &&
            (await rejects(
              () =>
                postManualVoucher(tx, {
                  kind: "BOGUS" as "JOURNAL",
                  adDate: date,
                  narration: "Bad kind",
                  lines: [
                    { accountId: serviceRevenueId, debitPaisa: 1000, creditPaisa: 0 },
                    { accountId: pettyId, debitPaisa: 0, creditPaisa: 1000 },
                  ],
                  userId: admin.id,
                }),
              "Choose Journal",
            )),
        );
        check(
          "failed note validation writes no vouchers",
          (await tx.voucher.count()) === vouchersBefore,
        );
      }

      // ------------------------------------------------------------------
      section("Reversal and reports");
      {
        const cn1Row = await voucherOf(cn1.id);
        check(
          "credit note and debit note labels are set for reports",
          voucherTypeLabel("CREDIT_NOTE") === "Credit Note" &&
            voucherTypeLabel("DEBIT_NOTE") === "Debit Note" &&
            isReversibleVoucher({
              ...cn1Row,
              tillSession: null,
              openingTillSession: null,
              handoverTillSession: null,
            }),
        );

        const revCn2 = await reversePostedVoucher(tx, { voucherId: cn2.id, userId: admin.id });
        check(
          "reversing the customer credit note marks it REVERSED and keeps the party on the swapped AR line",
          (await voucherOf(cn2.id)).status === "REVERSED" &&
            revCn2.reversal.type === "REVERSAL" &&
            balanced(revCn2.reversal.lines) &&
            revCn2.reversal.lines.some(
              (l) =>
                l.accountId === receivableId &&
                l.debitPaisa === 8000 &&
                l.partyType === "CUSTOMER" &&
                l.partyId === customer.id,
            ) &&
            revCn2.reversal.lines.some(
              (l) =>
                l.accountId === productSalesId &&
                l.creditPaisa === 8000 &&
                l.partyType === null,
            ),
        );
        check(
          "customer receivable sub-ledger returns to 0 after reversing the credit note",
          (await partyBalancePaisa(tx, {
            accountCode: CODES.RECEIVABLE,
            partyType: "CUSTOMER",
            partyId: customer.id,
          })) === 0,
        );

        const revDn1 = await reversePostedVoucher(tx, { voucherId: dn1.id, userId: admin.id });
        check(
          "reversing the vendor debit note marks it REVERSED and keeps the party on the swapped AP line",
          (await voucherOf(dn1.id)).status === "REVERSED" &&
            revDn1.reversal.type === "REVERSAL" &&
            revDn1.reversal.lines.some(
              (l) =>
                l.accountId === payableId &&
                l.creditPaisa === 10000 &&
                l.partyType === "VENDOR" &&
                l.partyId === vendor.id,
            ) &&
            revDn1.reversal.lines.some(
              (l) => l.accountId === inventoryId && l.debitPaisa === 10000 && l.partyType === null,
            ),
        );
        check(
          "vendor payable sub-ledger returns to 0 after reversing the debit note",
          (await partyBalancePaisa(tx, {
            accountCode: CODES.PAYABLE,
            partyType: "VENDOR",
            partyId: vendor.id,
          })) === 0,
        );

        const allVouchers = await tx.voucher.findMany({ include: { lines: true } });
        check(
          "every voucher posted in this test is balanced",
          allVouchers.length > 0 && allVouchers.every((v) => balanced(v.lines)),
        );

        const period = resolvePeriod({ fy: adToFiscalYear(date) });
        const tb = await buildTrialBalance(tx, period);
        const tbTable = tb.blocks.find((b) => b.kind === "table");
        const footer = tbTable?.kind === "table" ? tbTable.footer?.[0] : undefined;
        check(
          "trial balance stays balanced after credit notes, debit notes and reversals",
          !!footer && footer[2] === footer[3] && footer[2] !== "Rs. 0.00",
          JSON.stringify(footer),
        );
      }

      throw new Rollback();
    });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }

  const after = await counts();
  check(
    "database unchanged after rollback",
    JSON.stringify(after) === JSON.stringify(before),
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
