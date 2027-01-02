// Customer and vendor statement verification: opening balance, period entries, running
// balance, closing balance, party isolation, reversals, validation and rollback safety.
// Runs inside one transaction that is rolled back, so no data is left behind.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { prisma, ensureWal } from "../src/lib/db";
import { CODES } from "../src/lib/coa";
import {
  adToBs,
  adToFiscalYear,
  fiscalYearRange,
  formatAdDate,
  formatBsReadable,
  nepalToday,
} from "../src/lib/dates";
import { formatNPR } from "../src/lib/money";
import { postManualVoucher } from "../src/lib/manual-voucher-service";
import { partyBalancePaisa } from "../src/lib/accounting/parties";
import { reversePostedVoucher } from "../src/lib/reversal-service";
import { createFiscalYear } from "../src/lib/fiscal-year-service";
import { resolvePeriod } from "../src/lib/reports/period";
import {
  buildCustomerStatement,
  buildVendorStatement,
  defaultStatementPartyId,
} from "../src/lib/reports/party-statements";
import type { ReportDocument } from "../src/lib/reports/types";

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

function findTable(doc: ReportDocument) {
  const block = doc.blocks.find((b) => b.kind === "table");
  return block && block.kind === "table" ? block : null;
}

function findLines(doc: ReportDocument) {
  const block = doc.blocks.find((b) => b.kind === "lines");
  return block && block.kind === "lines" ? block.rows : [];
}

function summaryValue(doc: ReportDocument, label: string): string | undefined {
  return findLines(doc).find((r) => r.label === label)?.value;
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
    sales: await prisma.sale.count(),
  });
  const before = await counts();

  try {
    await prisma.$transaction(async (tx) => {
      const admin = await tx.user.findUniqueOrThrow({ where: { username: "admin" } });
      const byCode = new Map((await tx.account.findMany()).map((a) => [a.code, a.id]));
      const acc = (code: string) => byCode.get(code)!;
      const receivable = acc(CODES.RECEIVABLE);
      const payable = acc(CODES.PAYABLE);
      const serviceRevenue = acc(CODES.SERVICE_REVENUE);
      const inventory = acc(CODES.INVENTORY_RETAIL);
      const petty = acc(CODES.PETTY_CASH);

      const today = nepalToday();
      const currentFy = adToFiscalYear(today);
      const fyPeriod = resolvePeriod({ fy: currentFy });
      const day = 86_400_000;
      const prevDate1 = new Date(fyPeriod.from.getTime() - 2 * day);
      const prevDate2 = new Date(fyPeriod.from.getTime() - day);
      const prevFy = adToFiscalYear(prevDate1);
      if (!(await tx.fiscalYear.findUnique({ where: { name: prevFy } }))) {
        const prevRange = fiscalYearRange(prevFy);
        await createFiscalYear(tx, {
          name: prevFy,
          startBsDate: prevRange.startBs,
          endBsDate: prevRange.endBs,
          userId: admin.id,
        });
      }
      const d1 = new Date(fyPeriod.from.getTime() + day);
      const d2 = new Date(fyPeriod.from.getTime() + 2 * day);
      const d3 = new Date(fyPeriod.from.getTime() + 3 * day);
      const d4 = new Date(fyPeriod.from.getTime() + 4 * day);

      const customerA = await tx.customer.create({
        data: {
          name: "Statement Customer A",
          phone: "9800000101",
          address: "Kathmandu",
          creditLimitPaisa: 500000,
        },
      });
      const customerB = await tx.customer.create({
        data: { name: "Statement Customer B", phone: "9800000102" },
      });
      const customerInactive = await tx.customer.create({
        data: { name: "Statement Inactive Customer", phone: "9800000103" },
      });
      const vendorA = await tx.vendor.create({
        data: {
          name: "Statement Vendor A",
          contactPerson: "Ramesh",
          phone: "9800000201",
          address: "Lalitpur",
        },
      });
      const vendorB = await tx.vendor.create({
        data: { name: "Statement Vendor B" },
      });

      // ---------------- Customer fixtures ----------------
      // Previous fiscal year: invoice 10000 then credit note 2000 -> opening 8000.
      await postManualVoucher(tx, {
        kind: "JOURNAL",
        adDate: prevDate1,
        narration: "Opening credit sale",
        party: { type: "CUSTOMER", id: customerA.id },
        lines: [
          { accountId: receivable, debitPaisa: 10000, creditPaisa: 0 },
          { accountId: serviceRevenue, debitPaisa: 0, creditPaisa: 10000 },
        ],
        userId: admin.id,
      });
      await postManualVoucher(tx, {
        kind: "CREDIT_NOTE",
        adDate: prevDate2,
        narration: "Opening credit note",
        party: { type: "CUSTOMER", id: customerA.id },
        lines: [
          { accountId: serviceRevenue, debitPaisa: 2000, creditPaisa: 0 },
          { accountId: receivable, debitPaisa: 0, creditPaisa: 2000 },
        ],
        userId: admin.id,
      });

      // Current fiscal year: charge 5000, credit note 1000, receipt 3000.
      const cSale = await postManualVoucher(tx, {
        kind: "JOURNAL",
        adDate: d1,
        narration: "Credit sale INV-TEST-1",
        party: { type: "CUSTOMER", id: customerA.id },
        lines: [
          { accountId: receivable, debitPaisa: 5000, creditPaisa: 0 },
          { accountId: serviceRevenue, debitPaisa: 0, creditPaisa: 5000 },
        ],
        userId: admin.id,
      });
      const cNote = await postManualVoucher(tx, {
        kind: "CREDIT_NOTE",
        adDate: d2,
        narration: "Allowance note to customer",
        party: { type: "CUSTOMER", id: customerA.id },
        lines: [
          { accountId: serviceRevenue, debitPaisa: 1000, creditPaisa: 0 },
          { accountId: receivable, debitPaisa: 0, creditPaisa: 1000 },
        ],
        userId: admin.id,
      });
      const cReceipt = await postManualVoucher(tx, {
        kind: "JOURNAL",
        adDate: d3,
        narration: "Cash receipt from customer",
        party: { type: "CUSTOMER", id: customerA.id },
        lines: [
          { accountId: petty, debitPaisa: 3000, creditPaisa: 0 },
          { accountId: receivable, debitPaisa: 0, creditPaisa: 3000 },
        ],
        userId: admin.id,
      });

      // Noise that must not appear on customer A's statement.
      await postManualVoucher(tx, {
        kind: "JOURNAL",
        adDate: d1,
        narration: "Sale to other customer",
        party: { type: "CUSTOMER", id: customerB.id },
        lines: [
          { accountId: receivable, debitPaisa: 7000, creditPaisa: 0 },
          { accountId: serviceRevenue, debitPaisa: 0, creditPaisa: 7000 },
        ],
        userId: admin.id,
      });
      await postManualVoucher(tx, {
        kind: "JOURNAL",
        adDate: d2,
        narration: "Untagged AR entry",
        lines: [
          { accountId: receivable, debitPaisa: 4000, creditPaisa: 0 },
          { accountId: serviceRevenue, debitPaisa: 0, creditPaisa: 4000 },
        ],
        userId: admin.id,
      });
      await postManualVoucher(tx, {
        kind: "JOURNAL",
        adDate: prevDate2,
        narration: "Inactive customer old bill",
        party: { type: "CUSTOMER", id: customerInactive.id },
        lines: [
          { accountId: receivable, debitPaisa: 4000, creditPaisa: 0 },
          { accountId: serviceRevenue, debitPaisa: 0, creditPaisa: 4000 },
        ],
        userId: admin.id,
      });
      await tx.customer.update({ where: { id: customerInactive.id }, data: { active: false } });

      // ---------------- Customer statement checks ----------------
      section("Customer statement");
      const cs = await buildCustomerStatement(tx, fyPeriod, { customerId: customerA.id });
      check(
        "customer statement title, party details and period header",
        cs.title === "Customer Statement" &&
          cs.subtitle.startsWith("Statement Customer A") &&
          cs.subtitle.includes("9800000101") &&
          cs.subtitle.includes("Kathmandu") &&
          cs.subtitle.includes(fyPeriod.rangeText),
        cs.subtitle,
      );
      check(
        "customer statement meta names the AR sub-ledger and company",
        cs.meta.some((l) => l.includes("Accounts Receivable (1100)")) &&
          cs.meta.some((l) => l.includes("Fiscal year") || l.includes("fiscal year")) &&
          cs.meta.some((l) => l.startsWith("Generated ")),
        JSON.stringify(cs.meta),
      );
      check(
        "customer summary shows opening 8000, debit 5000, credit 4000 and closing 9000",
        summaryValue(cs, "Opening balance") === "Rs. 80.00" &&
          summaryValue(cs, "Total debit") === "Rs. 50.00" &&
          summaryValue(cs, "Total credit") === "Rs. 40.00" &&
          summaryValue(cs, "Closing balance") === "Rs. 90.00",
        JSON.stringify(findLines(cs)),
      );
      const csTable = findTable(cs);
      const csRows = csTable?.rows ?? [];
      check(
        "customer table starts with the opening balance row and has 3 entries",
        csRows.length === 4 &&
          csRows[0][3] === "Opening balance" &&
          csRows[0][6] === "Rs. 80.00",
        JSON.stringify(csRows),
      );
      check(
        "customer entries show BS date, voucher, type, narration, debit/credit and running balance",
        csRows[1]?.[0] === formatBsReadable(adToBs(d1)) &&
          csRows[1]?.[1] === cSale.voucherNo &&
          csRows[1]?.[2] === "Journal" &&
          csRows[1]?.[3] === "Credit sale INV-TEST-1" &&
          csRows[1]?.[4] === "Rs. 50.00" &&
          csRows[1]?.[5] === "" &&
          csRows[1]?.[6] === "Rs. 130.00" &&
          csRows[2]?.[1] === cNote.voucherNo &&
          csRows[2]?.[2] === "Credit Note" &&
          csRows[2]?.[3] === "Allowance note to customer" &&
          csRows[2]?.[4] === "" &&
          csRows[2]?.[5] === "Rs. 10.00" &&
          csRows[2]?.[6] === "Rs. 120.00" &&
          csRows[3]?.[1] === cReceipt.voucherNo &&
          csRows[3]?.[2] === "Journal" &&
          csRows[3]?.[3] === "Cash receipt from customer" &&
          csRows[3]?.[4] === "" &&
          csRows[3]?.[5] === "Rs. 30.00" &&
          csRows[3]?.[6] === "Rs. 90.00",
        JSON.stringify(csRows),
      );
      check(
        "customer table footer shows totals and closing balance",
        csTable?.footer?.[0]?.[3] === "Closing balance" &&
          csTable?.footer?.[0]?.[4] === "Rs. 50.00" &&
          csTable?.footer?.[0]?.[5] === "Rs. 40.00" &&
          csTable?.footer?.[0]?.[6] === "Rs. 90.00",
        JSON.stringify(csTable?.footer),
      );
      const csText = JSON.stringify(cs);
      check(
        "customer statement excludes other customers and untagged AR lines",
        !csText.includes("Sale to other customer") &&
          !csText.includes("Untagged AR entry") &&
          !csText.includes(customerB.name),
      );
      check(
        "customer statement note names the customer sub-ledger and AR 1100",
        csText.includes("customer sub-ledger") &&
          csText.includes("Accounts Receivable (1100)") &&
          csText.includes("Reversed vouchers"),
      );

      const csAll = await buildCustomerStatement(tx, resolvePeriod({ fy: "all" }), {
        customerId: customerA.id,
      });
      const csAllRows = findTable(csAll)?.rows ?? [];
      const csAllClosing = csAllRows[csAllRows.length - 1]?.[6];
      check(
        "all-time customer statement opens at zero and closes at the sub-ledger balance",
        csAllRows[0]?.[3] === "Opening balance" &&
          csAllRows[0]?.[6] === "Rs. 0.00" &&
          csAllClosing === "Rs. 90.00" &&
          csAllClosing ===
            formatNPR(
              await partyBalancePaisa(tx, {
                accountCode: CODES.RECEIVABLE,
                partyType: "CUSTOMER",
                partyId: customerA.id,
              }),
            ),
        `${csAllClosing} / ${JSON.stringify(csAllRows[0])}`,
      );

      const csOpening = await buildCustomerStatement(
        tx,
        resolvePeriod({ from: formatAdDate(prevDate1), to: formatAdDate(prevDate2) }),
        { customerId: customerA.id },
      );
      const csOpeningRows = findTable(csOpening)?.rows ?? [];
      check(
        "earlier period shows zero opening, its two entries, and closing 8000",
        csOpeningRows.length === 3 &&
          csOpeningRows[0]?.[6] === "Rs. 0.00" &&
          csOpeningRows[1]?.[6] === "Rs. 100.00" &&
          csOpeningRows[2]?.[6] === "Rs. 80.00" &&
          findTable(csOpening)?.footer?.[0]?.[6] === "Rs. 80.00",
        JSON.stringify(csOpeningRows),
      );

      const csEmpty = await buildCustomerStatement(
        tx,
        resolvePeriod({ from: "2020-01-01", to: "2020-01-02" }),
        { customerId: customerA.id },
      );
      const csEmptyRows = findTable(csEmpty)?.rows ?? [];
      check(
        "customer period with no entries shows zero opening and closing and a no-entries note",
        csEmptyRows.length === 1 &&
          csEmptyRows[0]?.[3] === "Opening balance" &&
          csEmptyRows[0]?.[6] === "Rs. 0.00" &&
          summaryValue(csEmpty, "Closing balance") === "Rs. 0.00" &&
          JSON.stringify(csEmpty.blocks).includes("No entries in this period."),
        JSON.stringify(csEmptyRows),
      );

      const csInactive = await buildCustomerStatement(tx, fyPeriod, {
        customerId: customerInactive.id,
      });
      check(
        "inactive customer with history still gets a statement marked inactive",
        csInactive.subtitle.includes("Inactive") &&
          summaryValue(csInactive, "Opening balance") === "Rs. 40.00" &&
          summaryValue(csInactive, "Closing balance") === "Rs. 40.00" &&
          JSON.stringify(csInactive.blocks).includes("No entries in this period."),
        csInactive.subtitle,
      );

      check(
        "customer statement rejects a missing or unknown customer",
        (await rejects(
          () => buildCustomerStatement(tx, fyPeriod, { customerId: null }),
          "Choose a customer",
        )) &&
          (await rejects(
            () => buildCustomerStatement(tx, fyPeriod, { customerId: "missing-customer" }),
            "Choose a customer",
          )),
      );

      const revSale = await reversePostedVoucher(tx, {
        voucherId: cSale.id,
        userId: admin.id,
        adDate: d4,
      });
      const csAfterRev = await buildCustomerStatement(tx, fyPeriod, {
        customerId: customerA.id,
      });
      const csRevRows = findTable(csAfterRev)?.rows ?? [];
      check(
        "reversed customer invoice and its reversal are both listed and net to zero",
        csRevRows.length === 5 &&
          csRevRows.some(
            (r) =>
              r[1] === cSale.voucherNo &&
              r[2] === "Journal (reversed)" &&
              r[4] === "Rs. 50.00",
          ) &&
          csRevRows.some(
            (r) =>
              r[1] === revSale.reversal.voucherNo &&
              r[2] === "Reversal" &&
              r[5] === "Rs. 50.00",
          ) &&
          summaryValue(csAfterRev, "Closing balance") === "Rs. 40.00" &&
          findTable(csAfterRev)?.footer?.[0]?.[6] === "Rs. 40.00",
        JSON.stringify(csRevRows),
      );
      const arSubBalance = await partyBalancePaisa(tx, {
        accountCode: CODES.RECEIVABLE,
        partyType: "CUSTOMER",
        partyId: customerA.id,
      });
      check(
        "customer closing balance equals the AR sub-ledger after the reversal",
        arSubBalance === 4000 && summaryValue(csAfterRev, "Closing balance") === formatNPR(arSubBalance),
        `${arSubBalance}`,
      );

      // ---------------- Vendor fixtures ----------------
      section("Vendor statement");
      // Previous fiscal year: bill 20000 then debit note 5000 -> opening payable 15000.
      await postManualVoucher(tx, {
        kind: "JOURNAL",
        adDate: prevDate1,
        narration: "Opening credit purchase",
        party: { type: "VENDOR", id: vendorA.id },
        lines: [
          { accountId: inventory, debitPaisa: 20000, creditPaisa: 0 },
          { accountId: payable, debitPaisa: 0, creditPaisa: 20000 },
        ],
        userId: admin.id,
      });
      await postManualVoucher(tx, {
        kind: "DEBIT_NOTE",
        adDate: prevDate2,
        narration: "Opening debit note",
        party: { type: "VENDOR", id: vendorA.id },
        lines: [
          { accountId: payable, debitPaisa: 5000, creditPaisa: 0 },
          { accountId: inventory, debitPaisa: 0, creditPaisa: 5000 },
        ],
        userId: admin.id,
      });

      // Current fiscal year: bill 12000, payment 7000.
      const vBill = await postManualVoucher(tx, {
        kind: "JOURNAL",
        adDate: d1,
        narration: "Credit purchase bill",
        party: { type: "VENDOR", id: vendorA.id },
        lines: [
          { accountId: inventory, debitPaisa: 12000, creditPaisa: 0 },
          { accountId: payable, debitPaisa: 0, creditPaisa: 12000 },
        ],
        userId: admin.id,
      });
      const vPayment = await postManualVoucher(tx, {
        kind: "JOURNAL",
        adDate: d2,
        narration: "Payment to vendor",
        party: { type: "VENDOR", id: vendorA.id },
        lines: [
          { accountId: payable, debitPaisa: 7000, creditPaisa: 0 },
          { accountId: petty, debitPaisa: 0, creditPaisa: 7000 },
        ],
        userId: admin.id,
      });

      // Noise that must not appear on vendor A's statement.
      await postManualVoucher(tx, {
        kind: "JOURNAL",
        adDate: d1,
        narration: "Bill from other vendor",
        party: { type: "VENDOR", id: vendorB.id },
        lines: [
          { accountId: inventory, debitPaisa: 3000, creditPaisa: 0 },
          { accountId: payable, debitPaisa: 0, creditPaisa: 3000 },
        ],
        userId: admin.id,
      });
      await postManualVoucher(tx, {
        kind: "JOURNAL",
        adDate: d2,
        narration: "Untagged AP entry",
        lines: [
          { accountId: petty, debitPaisa: 1000, creditPaisa: 0 },
          { accountId: payable, debitPaisa: 0, creditPaisa: 1000 },
        ],
        userId: admin.id,
      });

      const vs = await buildVendorStatement(tx, fyPeriod, { vendorId: vendorA.id });
      check(
        "vendor statement title, party details and period header",
        vs.title === "Vendor Statement" &&
          vs.subtitle.startsWith("Statement Vendor A") &&
          vs.subtitle.includes("Ramesh") &&
          vs.subtitle.includes("9800000201") &&
          vs.subtitle.includes("Lalitpur") &&
          vs.subtitle.includes(fyPeriod.rangeText),
        vs.subtitle,
      );
      check(
        "vendor statement meta names the AP sub-ledger and company",
        vs.meta.some((l) => l.includes("Accounts Payable (2000)")) &&
          vs.meta.some((l) => l.startsWith("Generated ")),
        JSON.stringify(vs.meta),
      );
      check(
        "vendor summary shows opening 15000, debit 7000, credit 12000 and closing 20000",
        summaryValue(vs, "Opening balance") === "Rs. 150.00" &&
          summaryValue(vs, "Total debit") === "Rs. 70.00" &&
          summaryValue(vs, "Total credit") === "Rs. 120.00" &&
          summaryValue(vs, "Closing balance") === "Rs. 200.00",
        JSON.stringify(findLines(vs)),
      );
      const vsTable = findTable(vs);
      const vsRows = vsTable?.rows ?? [];
      check(
        "vendor table shows opening row, bill credit, payment debit and running payable balance",
        vsRows.length === 3 &&
          vsRows[0]?.[3] === "Opening balance" &&
          vsRows[0]?.[6] === "Rs. 150.00" &&
          vsRows[1]?.[1] === vBill.voucherNo &&
          vsRows[1]?.[2] === "Journal" &&
          vsRows[1]?.[3] === "Credit purchase bill" &&
          vsRows[1]?.[4] === "" &&
          vsRows[1]?.[5] === "Rs. 120.00" &&
          vsRows[1]?.[6] === "Rs. 270.00" &&
          vsRows[2]?.[1] === vPayment.voucherNo &&
          vsRows[2]?.[3] === "Payment to vendor" &&
          vsRows[2]?.[4] === "Rs. 70.00" &&
          vsRows[2]?.[5] === "" &&
          vsRows[2]?.[6] === "Rs. 200.00",
        JSON.stringify(vsRows),
      );
      check(
        "vendor table footer shows totals and closing balance",
        vsTable?.footer?.[0]?.[3] === "Closing balance" &&
          vsTable?.footer?.[0]?.[4] === "Rs. 70.00" &&
          vsTable?.footer?.[0]?.[5] === "Rs. 120.00" &&
          vsTable?.footer?.[0]?.[6] === "Rs. 200.00",
        JSON.stringify(vsTable?.footer),
      );
      const vsText = JSON.stringify(vs);
      check(
        "vendor statement excludes other vendors and untagged AP lines and names AP 2000",
        !vsText.includes("Bill from other vendor") &&
          !vsText.includes("Untagged AP entry") &&
          !vsText.includes(vendorB.name) &&
          vsText.includes("vendor sub-ledger") &&
          vsText.includes("Accounts Payable (2000)"),
      );

      const vsAll = await buildVendorStatement(tx, resolvePeriod({ fy: "all" }), {
        vendorId: vendorA.id,
      });
      const vsAllRows = findTable(vsAll)?.rows ?? [];
      const vsAllClosing = vsAllRows[vsAllRows.length - 1]?.[6];
      check(
        "all-time vendor statement opens at zero and closes at the sub-ledger balance",
        vsAllRows[0]?.[3] === "Opening balance" &&
          vsAllRows[0]?.[6] === "Rs. 0.00" &&
          vsAllClosing === "Rs. 200.00" &&
          vsAllClosing ===
            formatNPR(
              await partyBalancePaisa(tx, {
                accountCode: CODES.PAYABLE,
                partyType: "VENDOR",
                partyId: vendorA.id,
              }),
            ),
        `${vsAllClosing}`,
      );

      const vsOpening = await buildVendorStatement(
        tx,
        resolvePeriod({ from: formatAdDate(prevDate1), to: formatAdDate(prevDate2) }),
        { vendorId: vendorA.id },
      );
      const vsOpeningRows = findTable(vsOpening)?.rows ?? [];
      check(
        "earlier vendor period shows zero opening, bill, debit note and closing 15000",
        vsOpeningRows.length === 3 &&
          vsOpeningRows[0]?.[6] === "Rs. 0.00" &&
          vsOpeningRows[1]?.[6] === "Rs. 200.00" &&
          vsOpeningRows[2]?.[6] === "Rs. 150.00" &&
          findTable(vsOpening)?.footer?.[0]?.[6] === "Rs. 150.00",
        JSON.stringify(vsOpeningRows),
      );

      const vsEmpty = await buildVendorStatement(
        tx,
        resolvePeriod({ from: "2020-01-01", to: "2020-01-02" }),
        { vendorId: vendorA.id },
      );
      check(
        "vendor period with no entries shows zero opening and closing and a no-entries note",
        summaryValue(vsEmpty, "Opening balance") === "Rs. 0.00" &&
          summaryValue(vsEmpty, "Closing balance") === "Rs. 0.00" &&
          JSON.stringify(vsEmpty.blocks).includes("No entries in this period."),
      );

      check(
        "vendor statement rejects a missing or unknown vendor",
        (await rejects(
          () => buildVendorStatement(tx, fyPeriod, { vendorId: null }),
          "Choose a vendor",
        )) &&
          (await rejects(
            () => buildVendorStatement(tx, fyPeriod, { vendorId: "missing-vendor" }),
            "Choose a vendor",
          )),
      );

      const revBill = await reversePostedVoucher(tx, {
        voucherId: vBill.id,
        userId: admin.id,
        adDate: d4,
      });
      const vsAfterRev = await buildVendorStatement(tx, fyPeriod, { vendorId: vendorA.id });
      const vsRevRows = findTable(vsAfterRev)?.rows ?? [];
      const apSubBalance = await partyBalancePaisa(tx, {
        accountCode: CODES.PAYABLE,
        partyType: "VENDOR",
        partyId: vendorA.id,
      });
      check(
        "reversed vendor bill and its reversal are both listed and net to zero",
        vsRevRows.some(
          (r) => r[1] === vBill.voucherNo && r[2] === "Journal (reversed)" && r[5] === "Rs. 120.00",
        ) &&
          vsRevRows.some(
            (r) => r[1] === revBill.reversal.voucherNo && r[2] === "Reversal" && r[4] === "Rs. 120.00",
          ) &&
          summaryValue(vsAfterRev, "Closing balance") === "Rs. 80.00" &&
          apSubBalance === 8000 &&
          summaryValue(vsAfterRev, "Closing balance") === formatNPR(apSubBalance),
        JSON.stringify(vsRevRows),
      );

      // ---------------- Default party helper ----------------
      section("Default party selection");
      const defaultCustomer = await defaultStatementPartyId(tx, "CUSTOMER");
      const defaultVendor = await defaultStatementPartyId(tx, "VENDOR");
      const customerIds = (await tx.customer.findMany({ select: { id: true } })).map((c) => c.id);
      const vendorIds = (await tx.vendor.findMany({ select: { id: true } })).map((v) => v.id);
      check(
        "default statement party picks an existing customer and vendor",
        !!defaultCustomer &&
          customerIds.includes(defaultCustomer) &&
          !!defaultVendor &&
          vendorIds.includes(defaultVendor),
        `${defaultCustomer} / ${defaultVendor}`,
      );

      throw new Rollback();
    });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }

  section("Rollback safety");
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
