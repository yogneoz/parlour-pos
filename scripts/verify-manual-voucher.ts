// Manual journal and expense voucher verification: posting, balance and account checks,
// optional customer/vendor party sub-ledger, expense rules, reversal and rollback safety.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { prisma, ensureWal } from "../src/lib/db";
import { CODES } from "../src/lib/coa";
import { formatAdDate, nepalToday } from "../src/lib/dates";
import { MAX_PAISA } from "../src/lib/money";
import { postManualVoucher, type ManualVoucherParty } from "../src/lib/manual-voucher-service";
import { partyBalancePaisa } from "../src/lib/accounting/parties";
import { isReversibleVoucher, reversePostedVoucher } from "../src/lib/reversal-service";
import { adToFiscalYear } from "../src/lib/dates";
import { resolvePeriod } from "../src/lib/reports/period";
import { buildTrialBalance } from "../src/lib/reports/builders";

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
      const capitalId = acc(CODES.CAPITAL);
      const revenueId = acc(CODES.SERVICE_REVENUE);
      const cogsRetailId = acc(CODES.COGS_RETAIL);
      const rentId = acc(CODES.RENT);
      const utilitiesId = acc(CODES.UTILITIES);
      const bankGroupId = acc(CODES.BANK_GROUP);
      const expenseRow = await tx.account.findUniqueOrThrow({ where: { code: CODES.OTHER_EXPENSES } });

      const customer = await tx.customer.create({
        data: { name: "Manual Voucher Customer", phone: "9800000031", creditLimitPaisa: 0 },
      });
      const inactiveCustomer = await tx.customer.create({
        data: { name: "Inactive Voucher Customer", active: false },
      });
      const vendor = await tx.vendor.create({ data: { name: "Manual Voucher Vendor" } });
      const inactiveVendor = await tx.vendor.create({
        data: { name: "Inactive Voucher Vendor", active: false },
      });
      const inactiveAccount = await tx.account.create({
        data: {
          code: "6998",
          name: "Inactive Manual Expense",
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
      section("Manual journal voucher");
      const j1 = await postManualVoucher(tx, {
        kind: "JOURNAL",
        adDate: date,
        narration: "Rent accrual correction",
        lines: [
          { accountId: rentId, debitPaisa: 50000, creditPaisa: 0 },
          { accountId: pettyId, debitPaisa: 0, creditPaisa: 50000 },
        ],
        userId: admin.id,
      });
      {
        check(
          "journal posts a JOURNAL voucher with JV prefix",
          j1.type === "JOURNAL" && /^JV-\d{4}-0001$/.test(j1.voucherNo),
          j1.voucherNo,
        );
        check(
          "journal stores dual date and narration",
          formatAdDate(j1.adDate) === formatAdDate(date) &&
            j1.bsDate.length === 10 &&
            /^\d{4}\/\d{2}$/.test(j1.bsFiscalYear) &&
            j1.narration === "Rent accrual correction" &&
            j1.createdById === admin.id,
        );
        check(
          "journal lines are Dr Rent 50000 / Cr Petty Cash 50000 with no party",
          j1.lines.length === 2 &&
            balanced(j1.lines) &&
            j1.totalPaisa === 50000 &&
            j1.lines.some(
              (l) =>
                l.accountId === rentId &&
                l.debitPaisa === 50000 &&
                l.creditPaisa === 0 &&
                l.partyType === null &&
                l.partyId === null,
            ) &&
            j1.lines.some(
              (l) =>
                l.accountId === pettyId &&
                l.creditPaisa === 50000 &&
                l.debitPaisa === 0 &&
                l.partyType === null,
            ),
        );
        const postAudit = await tx.auditLog.findFirst({
          where: { action: "VOUCHER_POST", entityId: j1.id },
        });
        check(
          "VOUCHER_POST audit names the voucher, Journal kind and amount",
          postAudit?.entity === "Voucher" &&
            (postAudit?.details ?? "").includes(j1.voucherNo) &&
            (postAudit?.details ?? "").includes("Journal") &&
            (postAudit?.details ?? "").includes("50000 paisa"),
        );
        check(
          "journal updates ledger balances: Rent +50000, Petty Cash -50000",
          (await balance(rentId)) === 50000 && (await balance(pettyId)) === -50000,
        );
      }

      const j2 = await postManualVoucher(tx, {
        kind: "JOURNAL",
        adDate: date,
        narration: "Rent and utilities split",
        lines: [
          { accountId: rentId, debitPaisa: 30000, creditPaisa: 0 },
          { accountId: utilitiesId, debitPaisa: 10000, creditPaisa: 0 },
          { accountId: capitalId, debitPaisa: 0, creditPaisa: 40000 },
        ],
        userId: admin.id,
      });
      check(
        "multi-line journal posts 3 balanced lines and increments JV number",
        j2.type === "JOURNAL" &&
          /^JV-\d{4}-0002$/.test(j2.voucherNo) &&
          j2.lines.length === 3 &&
          balanced(j2.lines) &&
          j2.totalPaisa === 40000,
        `${j2.voucherNo} total=${j2.totalPaisa}`,
      );

      const j3 = await postManualVoucher(tx, {
        kind: "JOURNAL",
        adDate: date,
        narration: "Customer receivable adjustment",
        party: { type: "CUSTOMER", id: customer.id },
        lines: [
          { accountId: receivableId, debitPaisa: 20000, creditPaisa: 0 },
          { accountId: revenueId, debitPaisa: 0, creditPaisa: 20000 },
        ],
        userId: admin.id,
      });
      check(
        "customer party tags only the Accounts Receivable line",
        j3.type === "JOURNAL" &&
          j3.lines.some(
            (l) =>
              l.accountId === receivableId &&
              l.debitPaisa === 20000 &&
              l.partyType === "CUSTOMER" &&
              l.partyId === customer.id,
          ) &&
          j3.lines.some(
            (l) =>
              l.accountId === revenueId &&
              l.creditPaisa === 20000 &&
              l.partyType === null &&
              l.partyId === null,
          ),
      );
      check(
        "customer receivable sub-ledger balance is 20000 after the journal",
        (await partyBalancePaisa(tx, {
          accountCode: CODES.RECEIVABLE,
          partyType: "CUSTOMER",
          partyId: customer.id,
        })) === 20000,
      );
      const j3Audit = await tx.auditLog.findFirst({
        where: { action: "VOUCHER_POST", entityId: j3.id },
      });
      check(
        "audit details include the optional party name",
        (j3Audit?.details ?? "").includes(customer.name),
      );

      // ------------------------------------------------------------------
      section("Journal validation and safety");
      {
        const vouchersBefore = await tx.voucher.count();
        check(
          "unbalanced journal is rejected",
          await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "JOURNAL",
                adDate: date,
                narration: "Unbalanced",
                lines: [
                  { accountId: rentId, debitPaisa: 1000, creditPaisa: 0 },
                  { accountId: pettyId, debitPaisa: 0, creditPaisa: 900 },
                ],
                userId: admin.id,
              }),
            "not balanced",
          ),
        );
        check(
          "single-line voucher is rejected",
          await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "JOURNAL",
                adDate: date,
                narration: "One line",
                lines: [{ accountId: rentId, debitPaisa: 1000, creditPaisa: 0 }],
                userId: admin.id,
              }),
            "at least two lines",
          ),
        );
        check(
          "line with both debit and credit is rejected",
          await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "JOURNAL",
                adDate: date,
                narration: "Both sides",
                lines: [
                  { accountId: rentId, debitPaisa: 1000, creditPaisa: 1000 },
                  { accountId: pettyId, debitPaisa: 0, creditPaisa: 1000 },
                ],
                userId: admin.id,
              }),
            "not both",
          ),
        );
        check(
          "line with zero debit and zero credit is rejected",
          await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "JOURNAL",
                adDate: date,
                narration: "Zero line",
                lines: [
                  { accountId: rentId, debitPaisa: 0, creditPaisa: 0 },
                  { accountId: pettyId, debitPaisa: 0, creditPaisa: 0 },
                ],
                userId: admin.id,
              }),
            "debit or a credit amount",
          ),
        );
        check(
          "negative or fractional amounts are rejected",
          (await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "JOURNAL",
                adDate: date,
                narration: "Negative",
                lines: [
                  { accountId: rentId, debitPaisa: -5, creditPaisa: 0 },
                  { accountId: pettyId, debitPaisa: 0, creditPaisa: -5 },
                ],
                userId: admin.id,
              }),
            "valid debit and credit",
          )) &&
            (await rejects(
              () =>
                postManualVoucher(tx, {
                  kind: "JOURNAL",
                  adDate: date,
                  narration: "Fraction",
                  lines: [
                    { accountId: rentId, debitPaisa: 10.5, creditPaisa: 0 },
                    { accountId: pettyId, debitPaisa: 0, creditPaisa: 10.5 },
                  ],
                  userId: admin.id,
                }),
              "valid debit and credit",
            )),
        );
        check(
          "missing account or unknown account is rejected",
          (await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "JOURNAL",
                adDate: date,
                narration: "No account",
                lines: [
                  { accountId: "", debitPaisa: 100, creditPaisa: 0 },
                  { accountId: pettyId, debitPaisa: 0, creditPaisa: 100 },
                ],
                userId: admin.id,
              }),
            "choose an account",
          )) &&
            (await rejects(
              () =>
                postManualVoucher(tx, {
                  kind: "JOURNAL",
                  adDate: date,
                  narration: "Unknown account",
                  lines: [
                    { accountId: "missing-account-id", debitPaisa: 100, creditPaisa: 0 },
                    { accountId: pettyId, debitPaisa: 0, creditPaisa: 100 },
                  ],
                  userId: admin.id,
                }),
              "does not exist",
            )),
        );
        check(
          "group and inactive accounts are rejected",
          (await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "JOURNAL",
                adDate: date,
                narration: "Group account",
                lines: [
                  { accountId: bankGroupId, debitPaisa: 100, creditPaisa: 0 },
                  { accountId: pettyId, debitPaisa: 0, creditPaisa: 100 },
                ],
                userId: admin.id,
              }),
            "group account",
          )) &&
            (await rejects(
              () =>
                postManualVoucher(tx, {
                  kind: "JOURNAL",
                  adDate: date,
                  narration: "Inactive account",
                  lines: [
                    { accountId: inactiveAccount.id, debitPaisa: 100, creditPaisa: 0 },
                    { accountId: pettyId, debitPaisa: 0, creditPaisa: 100 },
                  ],
                  userId: admin.id,
                }),
              "inactive account",
            )),
        );
        check(
          "Cash in Till cannot be posted from manual vouchers",
          await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "JOURNAL",
                adDate: date,
                narration: "Cash in till",
                lines: [
                  { accountId: rentId, debitPaisa: 100, creditPaisa: 0 },
                  { accountId: tillId, debitPaisa: 0, creditPaisa: 100 },
                ],
                userId: admin.id,
              }),
            "Cash in Till",
          ),
        );
        check(
          "missing narration, long narration and bad kind are rejected",
          (await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "JOURNAL",
                adDate: date,
                narration: "   ",
                lines: [
                  { accountId: rentId, debitPaisa: 100, creditPaisa: 0 },
                  { accountId: pettyId, debitPaisa: 0, creditPaisa: 100 },
                ],
                userId: admin.id,
              }),
            "Narration is required",
          )) &&
            (await rejects(
              () =>
                postManualVoucher(tx, {
                  kind: "JOURNAL",
                  adDate: date,
                  narration: "x".repeat(301),
                  lines: [
                    { accountId: rentId, debitPaisa: 100, creditPaisa: 0 },
                    { accountId: pettyId, debitPaisa: 0, creditPaisa: 100 },
                  ],
                  userId: admin.id,
                }),
              "at most 300",
            )) &&
            (await rejects(
              () =>
                postManualVoucher(tx, {
                  kind: "BOGUS" as "JOURNAL",
                  adDate: date,
                  narration: "Bad kind",
                  lines: [
                    { accountId: rentId, debitPaisa: 100, creditPaisa: 0 },
                    { accountId: pettyId, debitPaisa: 0, creditPaisa: 100 },
                  ],
                  userId: admin.id,
                }),
              "Choose Journal or Expense",
            )),
        );
        check(
          "voucher total above MAX_PAISA is rejected",
          await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "JOURNAL",
                adDate: date,
                narration: "Huge",
                lines: [
                  { accountId: rentId, debitPaisa: MAX_PAISA, creditPaisa: 0 },
                  { accountId: rentId, debitPaisa: 1, creditPaisa: 0 },
                  { accountId: pettyId, debitPaisa: 0, creditPaisa: MAX_PAISA },
                ],
                userId: admin.id,
              }),
            "too large",
          ),
        );
        check(
          "failed validation writes no vouchers",
          (await tx.voucher.count()) === vouchersBefore,
          `${await tx.voucher.count()} vs ${vouchersBefore}`,
        );
      }

      // ------------------------------------------------------------------
      section("Expense voucher");
      const e1 = await postManualVoucher(tx, {
        kind: "EXPENSE",
        adDate: date,
        narration: "Rent payable to vendor",
        party: { type: "VENDOR", id: vendor.id },
        lines: [
          { accountId: rentId, debitPaisa: 25000, creditPaisa: 0 },
          { accountId: payableId, debitPaisa: 0, creditPaisa: 25000 },
        ],
        userId: admin.id,
      });
      {
        check(
          "expense posts a PAYMENT voucher with PAY prefix",
          e1.type === "PAYMENT" && /^PAY-\d{4}-0001$/.test(e1.voucherNo),
          e1.voucherNo,
        );
        check(
          "vendor party tags only the Accounts Payable line",
          e1.lines.some(
            (l) =>
              l.accountId === rentId &&
              l.debitPaisa === 25000 &&
              l.partyType === null &&
              l.partyId === null,
          ) &&
            e1.lines.some(
              (l) =>
                l.accountId === payableId &&
                l.creditPaisa === 25000 &&
                l.partyType === "VENDOR" &&
                l.partyId === vendor.id,
            ),
        );
        check(
          "vendor payable sub-ledger balance is 25000 after the expense",
          (await partyBalancePaisa(tx, {
            accountCode: CODES.PAYABLE,
            partyType: "VENDOR",
            partyId: vendor.id,
          })) === 25000,
        );
        const e1Audit = await tx.auditLog.findFirst({
          where: { action: "VOUCHER_POST", entityId: e1.id },
        });
        check(
          "expense audit details name Expense kind and vendor party",
          (e1Audit?.details ?? "").includes("Expense") &&
            (e1Audit?.details ?? "").includes(vendor.name),
        );
      }

      const e2 = await postManualVoucher(tx, {
        kind: "EXPENSE",
        adDate: date,
        narration: "Electricity bill paid from petty cash",
        lines: [
          { accountId: utilitiesId, debitPaisa: 5000, creditPaisa: 0 },
          { accountId: pettyId, debitPaisa: 0, creditPaisa: 5000 },
        ],
        userId: admin.id,
      });
      check(
        "expense without a party posts PAY-0002 with no party tags",
        e2.type === "PAYMENT" &&
          /^PAY-\d{4}-0002$/.test(e2.voucherNo) &&
          e2.totalPaisa === 5000 &&
          e2.lines.every((l) => l.partyType === null && l.partyId === null),
        e2.voucherNo,
      );

      const eCogs = await postManualVoucher(tx, {
        kind: "EXPENSE",
        adDate: date,
        narration: "Consumables used adjustment",
        lines: [
          { accountId: cogsRetailId, debitPaisa: 7000, creditPaisa: 0 },
          { accountId: pettyId, debitPaisa: 0, creditPaisa: 7000 },
        ],
        userId: admin.id,
      });
      check(
        "expense accepts a COGS debit (cost account)",
        eCogs.type === "PAYMENT" && eCogs.totalPaisa === 7000 && balanced(eCogs.lines),
      );

      const e3 = await postManualVoucher(tx, {
        kind: "EXPENSE",
        adDate: date,
        narration: "Rent adjustment against customer receivable",
        party: { type: "CUSTOMER", id: customer.id },
        lines: [
          { accountId: rentId, debitPaisa: 1000, creditPaisa: 0 },
          { accountId: receivableId, debitPaisa: 0, creditPaisa: 1000 },
        ],
        userId: admin.id,
      });
      check(
        "expense with a customer party tags the Accounts Receivable credit line",
        e3.lines.some(
          (l) =>
            l.accountId === receivableId &&
            l.creditPaisa === 1000 &&
            l.partyType === "CUSTOMER" &&
            l.partyId === customer.id,
        ) &&
          (await partyBalancePaisa(tx, {
            accountCode: CODES.RECEIVABLE,
            partyType: "CUSTOMER",
            partyId: customer.id,
          })) === 19000,
      );

      // ------------------------------------------------------------------
      section("Expense and party validation");
      {
        const vouchersBefore = await tx.voucher.count();
        check(
          "expense voucher needs a debit on an expense or cost account",
          await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "EXPENSE",
                adDate: date,
                narration: "Not an expense",
                lines: [
                  { accountId: pettyId, debitPaisa: 5000, creditPaisa: 0 },
                  { accountId: capitalId, debitPaisa: 0, creditPaisa: 5000 },
                ],
                userId: admin.id,
              }),
            "expense or cost account",
          ),
        );
        check(
          "vendor party needs an Accounts Payable line",
          await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "EXPENSE",
                adDate: date,
                narration: "Vendor without AP",
                party: { type: "VENDOR", id: vendor.id },
                lines: [
                  { accountId: rentId, debitPaisa: 1000, creditPaisa: 0 },
                  { accountId: pettyId, debitPaisa: 0, creditPaisa: 1000 },
                ],
                userId: admin.id,
              }),
            "Accounts Payable (2000)",
          ),
        );
        check(
          "customer party needs an Accounts Receivable line",
          await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "JOURNAL",
                adDate: date,
                narration: "Customer without AR",
                party: { type: "CUSTOMER", id: customer.id },
                lines: [
                  { accountId: rentId, debitPaisa: 1000, creditPaisa: 0 },
                  { accountId: pettyId, debitPaisa: 0, creditPaisa: 1000 },
                ],
                userId: admin.id,
              }),
            "Accounts Receivable (1100)",
          ),
        );
        check(
          "inactive customer and vendor parties are rejected",
          (await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "JOURNAL",
                adDate: date,
                narration: "Inactive customer",
                party: { type: "CUSTOMER", id: inactiveCustomer.id },
                lines: [
                  { accountId: receivableId, debitPaisa: 1000, creditPaisa: 0 },
                  { accountId: revenueId, debitPaisa: 0, creditPaisa: 1000 },
                ],
                userId: admin.id,
              }),
            "active customer",
          )) &&
            (await rejects(
              () =>
                postManualVoucher(tx, {
                  kind: "EXPENSE",
                  adDate: date,
                  narration: "Inactive vendor",
                  party: { type: "VENDOR", id: inactiveVendor.id },
                  lines: [
                    { accountId: rentId, debitPaisa: 1000, creditPaisa: 0 },
                    { accountId: payableId, debitPaisa: 0, creditPaisa: 1000 },
                  ],
                  userId: admin.id,
                }),
              "active vendor",
            )),
        );
        check(
          "missing party id and invalid party type are rejected",
          (await rejects(
            () =>
              postManualVoucher(tx, {
                kind: "JOURNAL",
                adDate: date,
                narration: "Bad party type",
                party: { type: "OTHER", id: customer.id } as unknown as ManualVoucherParty,
                lines: [
                  { accountId: receivableId, debitPaisa: 1000, creditPaisa: 0 },
                  { accountId: revenueId, debitPaisa: 0, creditPaisa: 1000 },
                ],
                userId: admin.id,
              }),
            "Choose Customer or Vendor",
          )) &&
            (await rejects(
              () =>
                postManualVoucher(tx, {
                  kind: "JOURNAL",
                  adDate: date,
                  narration: "Empty party id",
                  party: { type: "CUSTOMER", id: "" },
                  lines: [
                    { accountId: receivableId, debitPaisa: 1000, creditPaisa: 0 },
                    { accountId: revenueId, debitPaisa: 0, creditPaisa: 1000 },
                  ],
                  userId: admin.id,
                }),
              "party or leave it empty",
            )),
        );
        check(
          "failed expense/party validation writes no vouchers",
          (await tx.voucher.count()) === vouchersBefore,
        );
      }

      // ------------------------------------------------------------------
      section("Reversal and reports");
      {
        const j1Row = await voucherOf(j1.id);
        check(
          "manual journal voucher is reversible when POSTED (no till lock)",
          isReversibleVoucher({ ...j1Row, tillSession: null, openingTillSession: null, handoverTillSession: null }),
        );
        const revJ3 = await reversePostedVoucher(tx, { voucherId: j3.id, userId: admin.id });
        check(
          "reversing the customer journal marks it REVERSED and swaps lines with the party kept",
          (await voucherOf(j3.id)).status === "REVERSED" &&
            revJ3.reversal.type === "REVERSAL" &&
            balanced(revJ3.reversal.lines) &&
            revJ3.reversal.lines.some(
              (l) =>
                l.accountId === receivableId &&
                l.creditPaisa === 20000 &&
                l.partyType === "CUSTOMER" &&
                l.partyId === customer.id,
            ) &&
            revJ3.reversal.lines.some(
              (l) => l.accountId === revenueId && l.debitPaisa === 20000 && l.partyType === null,
            ),
        );
        check(
          "customer receivable sub-ledger returns to -1000 after reversing the 20000 journal (1000 expense credit remains)",
          (await partyBalancePaisa(tx, {
            accountCode: CODES.RECEIVABLE,
            partyType: "CUSTOMER",
            partyId: customer.id,
          })) === -1000,
        );

        const revE1 = await reversePostedVoucher(tx, { voucherId: e1.id, userId: admin.id });
        check(
          "manual expense voucher reverses without an open till and clears the vendor payable",
          (await voucherOf(e1.id)).status === "REVERSED" &&
            revE1.reversal.type === "REVERSAL" &&
            revE1.reversal.lines.some(
              (l) =>
                l.accountId === payableId &&
                l.debitPaisa === 25000 &&
                l.partyType === "VENDOR" &&
                l.partyId === vendor.id,
            ) &&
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
          "trial balance stays balanced after manual vouchers and reversals",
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
