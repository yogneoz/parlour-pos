// Verification for monthly payroll, staff advances, salary/commission payments and report.
// All business checks run inside one transaction that is rolled back.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { prisma, ensureWal } from "../src/lib/db";
import { CODES } from "../src/lib/coa";
import { parseAdDate, nepalToday } from "../src/lib/dates";
import { createStaff, updateStaff } from "../src/lib/staff-service";
import {
  bsMonthKey,
  createPayrollRun,
  giveStaffAdvance,
  payStaff,
  payrollLineStatement,
  repayStaffAdvance,
  salaryForPeriodPaisa,
} from "../src/lib/payroll-service";
import {
  staffAdvanceBalancePaisa,
  staffCommissionPayablePaisa,
  staffSalaryPayablePaisa,
} from "../src/lib/accounting/control-accounts";
import { createSale } from "../src/lib/sales-service";
import { openTill } from "../src/lib/till-service";
import { reversePostedVoucher } from "../src/lib/reversal-service";
import { resolvePeriod } from "../src/lib/reports/period";
import { buildPayrollRegister, REPORT_DEFS } from "../src/lib/reports/builders";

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

  section("Report registry");
  check(
    "payroll register and academy fees reports are registered",
    REPORT_DEFS.some((d) => d.slug === "payroll-register") &&
      REPORT_DEFS.some((d) => d.slug === "academy-fees"),
  );

  const before = {
    staff: await prisma.staff.count(),
    revisions: await prisma.staffSalaryRevision.count(),
    runs: await prisma.payrollRun.count(),
    lines: await prisma.payrollLine.count(),
    advances: await prisma.staffAdvance.count(),
    repayments: await prisma.staffAdvanceRepayment.count(),
    payments: await prisma.staffPayment.count(),
    vouchers: await prisma.voucher.count(),
    voucherLines: await prisma.voucherLine.count(),
    tillMovements: await prisma.tillMovement.count(),
    tillSessions: await prisma.tillSession.count(),
    sales: await prisma.sale.count(),
    audits: await prisma.auditLog.count(),
  };

  let rollbackError: unknown = null;
  try {
    await prisma.$transaction(async (tx) => {
      const admin = await tx.user.findUniqueOrThrow({ where: { username: "admin" } });
      const account = (code: string) =>
        tx.account.findUniqueOrThrow({ where: { code }, select: { id: true } });
      const voucherWithLines = (id: string) =>
        tx.voucher.findUniqueOrThrow({ where: { id }, include: { lines: true } });
      const balanced = (v: { lines: { debitPaisa: number; creditPaisa: number }[] }) =>
        v.lines.reduce((s, l) => s + l.debitPaisa, 0) ===
          v.lines.reduce((s, l) => s + l.creditPaisa, 0) && v.lines.length >= 2;
      const staffLine = async (
        v: { lines: Array<{ accountId: string; debitPaisa: number; creditPaisa: number; partyType: string | null; partyId: string | null }> },
        code: string,
        staffId: string,
        debitPaisa: number,
        creditPaisa: number,
      ) => {
        const acc = await account(code);
        return v.lines.some(
          (l) =>
            l.accountId === acc.id &&
            l.partyType === "STAFF" &&
            l.partyId === staffId &&
            l.debitPaisa === debitPaisa &&
            l.creditPaisa === creditPaisa,
        );
      };
      const hasLine = async (
        v: { lines: Array<{ accountId: string; debitPaisa: number; creditPaisa: number }> },
        code: string,
        debitPaisa: number,
        creditPaisa: number,
      ) => {
        const acc = await account(code);
        return v.lines.some(
          (l) => l.accountId === acc.id && l.debitPaisa === debitPaisa && l.creditPaisa === creditPaisa,
        );
      };

      const existingOpen = await tx.tillSession.findFirst({ where: { status: "OPEN" } });
      if (!existingOpen) {
        await openTill(tx, { openingFloatPaisa: 0, openingDenomsJson: null, userId: admin.id });
      }

      section("Staff pay basis and salary history");
      const salaryStaff = await createStaff(tx, {
        name: "Payroll Test Salary",
        phone: "9800000101",
        commissionRateBp: 500,
        payType: "SALARY",
        monthlySalaryPaisa: 3_000_000,
        payDay: 5,
        joinAdDate: parseAdDate("2020-01-01"),
        salaryEffectiveFrom: parseAdDate("2020-01-01"),
        userId: admin.id,
      });
      check(
        "salary staff gets a staff code, pay type and monthly salary",
        Boolean(salaryStaff.staffCode && salaryStaff.staffCode.startsWith("STF-")) &&
          salaryStaff.payType === "SALARY" &&
          salaryStaff.monthlySalaryPaisa === 3_000_000,
        `${salaryStaff.staffCode}/${salaryStaff.payType}/${salaryStaff.monthlySalaryPaisa}`,
      );
      const rev1 = await tx.staffSalaryRevision.findMany({ where: { staffId: salaryStaff.id } });
      check(
        "initial salary revision effective 2020-01-01",
        rev1.length === 1 && rev1[0].monthlySalaryPaisa === 3_000_000 && rev1[0].effectiveFromBs.startsWith("20"),
      );
      const updatedStaff = await updateStaff(tx, {
        id: salaryStaff.id,
        name: salaryStaff.name,
        phone: salaryStaff.phone,
        commissionRateBp: 500,
        payType: "SALARY",
        monthlySalaryPaisa: 3_200_000,
        payDay: 5,
        joinAdDate: parseAdDate("2020-01-01"),
        salaryEffectiveFrom: parseAdDate("2025-01-01"),
        active: true,
        userId: admin.id,
      });
      const revCount = await tx.staffSalaryRevision.count({ where: { staffId: salaryStaff.id } });
      const oldSalary = await salaryForPeriodPaisa(tx, updatedStaff, parseAdDate("2024-12-31"));
      const newSalary = await salaryForPeriodPaisa(tx, updatedStaff, parseAdDate("2025-06-30"));
      check(
        "salary revision history gives old 3000000 for 2024 and new 3200000 for 2025",
        revCount === 2 && oldSalary === 3_000_000 && newSalary === 3_200_000,
        `${revCount}/${oldSalary}/${newSalary}`,
      );
      check(
        "salary staff with zero salary is rejected",
        await rejects(
          () =>
            createStaff(tx, {
              name: "Zero Salary",
              commissionRateBp: 0,
              payType: "SALARY",
              monthlySalaryPaisa: 0,
              userId: admin.id,
            }),
          "monthly salary",
        ),
      );

      const commissionStaff = await createStaff(tx, {
        name: "Payroll Test Commission",
        commissionRateBp: 1000,
        userId: admin.id,
      });
      check("default staff pay type is commission only", commissionStaff.payType === "COMMISSION");

      const month = bsMonthKey(nepalToday());
      check(
        "commission-only staff cannot get a fixed salary line",
        await rejects(
          () =>
            createPayrollRun(tx, {
              periodYear: month.year,
              periodMonth: month.month,
              lines: [
                {
                  staffId: commissionStaff.id,
                  basicSalaryPaisa: 100_000,
                  allowancePaisa: 0,
                  advanceRecoveryPaisa: 0,
                  tdsPaisa: 0,
                },
              ],
              userId: admin.id,
            }),
          "commission only",
        ),
      );

      section("Staff advances and repayment");
      const advance = await giveStaffAdvance(tx, {
        staffId: salaryStaff.id,
        amountPaisa: 50_000,
        mode: "CASH",
        userId: admin.id,
      });
      const advVoucher = await voucherWithLines(advance.voucher.id);
      check(
        "advance posts PAYMENT Dr 1300 staff / Cr Cash 50000 and CASH_OUT movement",
        advVoucher.type === "PAYMENT" &&
          balanced(advVoucher) &&
          (await staffLine(advVoucher, CODES.STAFF_ADVANCES, salaryStaff.id, 50_000, 0)) &&
          (await hasLine(advVoucher, CODES.CASH_TILL, 0, 50_000)) &&
          Boolean(
            await tx.tillMovement.findFirst({
              where: { voucherId: advance.voucher.id, type: "CASH_OUT", amountPaisa: 50_000 },
            }),
          ),
      );
      check(
        "staff advance balance is 50000 after the advance",
        (await staffAdvanceBalancePaisa(tx, salaryStaff.id)) === 50_000,
      );

      const repayment = await repayStaffAdvance(tx, {
        staffId: salaryStaff.id,
        amountPaisa: 10_000,
        mode: "CASH",
        userId: admin.id,
      });
      const repVoucher = await voucherWithLines(repayment.voucher.id);
      check(
        "repayment posts RECEIPT Dr Cash / Cr 1300 10000 and CASH_IN movement",
        repVoucher.type === "RECEIPT" &&
          balanced(repVoucher) &&
          (await hasLine(repVoucher, CODES.CASH_TILL, 10_000, 0)) &&
          (await staffLine(repVoucher, CODES.STAFF_ADVANCES, salaryStaff.id, 0, 10_000)) &&
          Boolean(
            await tx.tillMovement.findFirst({
              where: { voucherId: repayment.voucher.id, type: "CASH_IN", amountPaisa: 10_000 },
            }),
          ),
      );
      check(
        "advance balance is 40000 after repayment",
        (await staffAdvanceBalancePaisa(tx, salaryStaff.id)) === 40_000,
      );
      check(
        "over-repayment is rejected",
        await rejects(
          () =>
            repayStaffAdvance(tx, {
              staffId: salaryStaff.id,
              amountPaisa: 50_000,
              mode: "CASH",
              userId: admin.id,
            }),
          "advance balance",
        ),
      );
      check(
        "advance recovery above the balance is rejected",
        await rejects(
          () =>
            createPayrollRun(tx, {
              periodYear: month.year,
              periodMonth: month.month,
              lines: [
                {
                  staffId: salaryStaff.id,
                  basicSalaryPaisa: 3_000_000,
                  allowancePaisa: 0,
                  advanceRecoveryPaisa: 50_000,
                  tdsPaisa: 0,
                },
              ],
              userId: admin.id,
            }),
          "advance to recover",
        ),
      );

      section("Monthly payroll posting, reversal and re-post");
      const run1 = await createPayrollRun(tx, {
        periodYear: month.year,
        periodMonth: month.month,
        lines: [
          {
            staffId: salaryStaff.id,
            basicSalaryPaisa: 3_000_000,
            allowancePaisa: 200_000,
            advanceRecoveryPaisa: 40_000,
            tdsPaisa: 10_000,
          },
        ],
        note: "verification run",
        userId: admin.id,
      });
      const run1Voucher = await voucherWithLines(run1.voucher.id);
      check(
        "payroll run gets PRL number and stores totals (gross 3200000, net 3150000)",
        run1.run.payrollNo.startsWith("PRL-") &&
          run1.run.periodKey === month.key &&
          run1.run.basicTotalPaisa === 3_000_000 &&
          run1.run.allowanceTotalPaisa === 200_000 &&
          run1.run.advanceRecoveryTotalPaisa === 40_000 &&
          run1.run.tdsTotalPaisa === 10_000 &&
          run1.run.netTotalPaisa === 3_150_000,
        `${run1.run.payrollNo}/${run1.run.netTotalPaisa}`,
      );
      check(
        "payroll voucher is a balanced JOURNAL with Dr 6000 and Cr 2160/1300/2200",
        run1Voucher.type === "JOURNAL" &&
          balanced(run1Voucher) &&
          (await hasLine(run1Voucher, CODES.SALARIES, 3_200_000, 0)) &&
          (await staffLine(run1Voucher, CODES.SALARY_PAYABLE, salaryStaff.id, 0, 3_150_000)) &&
          (await staffLine(run1Voucher, CODES.STAFF_ADVANCES, salaryStaff.id, 0, 40_000)) &&
          (await hasLine(run1Voucher, CODES.TAX_PAYABLE, 0, 10_000)),
      );
      check(
        "balance after payroll: salary payable 3150000, advance 0",
        (await staffSalaryPayablePaisa(tx, salaryStaff.id)) === 3_150_000 &&
          (await staffAdvanceBalancePaisa(tx, salaryStaff.id)) === 0,
      );
      check(
        "payroll line snapshots staff and net salary",
        run1.run.lines.length === 1 &&
          run1.run.lines[0].staffId === salaryStaff.id &&
          run1.run.lines[0].netSalaryPaisa === 3_150_000 &&
          run1.run.lines[0].commissionBalancePaisa === 0,
      );
      check(
        "payroll writes PAYROLL_POST audit",
        Boolean(
          await tx.auditLog.findFirst({
            where: { action: "PAYROLL_POST", entityId: run1.run.id, userId: admin.id },
          }),
        ),
      );
      check(
        "duplicate payroll for the same month is rejected",
        await rejects(
          () =>
            createPayrollRun(tx, {
              periodYear: month.year,
              periodMonth: month.month,
              lines: [
                {
                  staffId: salaryStaff.id,
                  basicSalaryPaisa: 3_000_000,
                  allowancePaisa: 0,
                  advanceRecoveryPaisa: 0,
                  tdsPaisa: 0,
                },
              ],
              userId: admin.id,
            }),
          "already posted",
        ),
      );

      await reversePostedVoucher(tx, { voucherId: run1.voucher.id, userId: admin.id });
      const reversed1 = await tx.voucher.findUniqueOrThrow({ where: { id: run1.voucher.id } });
      check(
        "reversing the payroll voucher clears salary payable and restores advance 40000",
        reversed1.status === "REVERSED" &&
          (await staffSalaryPayablePaisa(tx, salaryStaff.id)) === 0 &&
          (await staffAdvanceBalancePaisa(tx, salaryStaff.id)) === 40_000,
      );

      const run2 = await createPayrollRun(tx, {
        periodYear: month.year,
        periodMonth: month.month,
        lines: [
          {
            staffId: salaryStaff.id,
            basicSalaryPaisa: 3_000_000,
            allowancePaisa: 200_000,
            advanceRecoveryPaisa: 40_000,
            tdsPaisa: 10_000,
          },
        ],
        userId: admin.id,
      });
      check(
        "a new payroll run for the same month is allowed after reversal",
        run2.run.payrollNo !== run1.run.payrollNo &&
          (await staffSalaryPayablePaisa(tx, salaryStaff.id)) === 3_150_000 &&
          (await staffAdvanceBalancePaisa(tx, salaryStaff.id)) === 0,
        `${run1.run.payrollNo} vs ${run2.run.payrollNo}`,
      );

      section("Commission per staff and staff payments");
      const service = await tx.item.create({
        data: {
          kind: "SERVICE",
          name: "Payroll Test Service",
          unit: "service",
          salePricePaisa: 100_000,
        },
      });
      const sale = await createSale(tx, {
        cashierId: admin.id,
        items: [
          { itemId: service.id, qtyMilli: 1_000, staffId: commissionStaff.id },
          { itemId: service.id, qtyMilli: 1_000, staffId: salaryStaff.id },
        ],
        discountPaisa: 0,
        payments: [{ mode: "CASH", amountPaisa: 200_000 }],
      });
      const saleVoucher = await voucherWithLines(sale.voucherId);
      check(
        "commission posts to 2150 per staff (10000 and 5000)",
        balanced(saleVoucher) &&
          (await staffLine(saleVoucher, CODES.COMMISSION_PAYABLE, commissionStaff.id, 0, 10_000)) &&
          (await staffLine(saleVoucher, CODES.COMMISSION_PAYABLE, salaryStaff.id, 0, 5_000)) &&
          (await staffCommissionPayablePaisa(tx, commissionStaff.id)) === 10_000 &&
          (await staffCommissionPayablePaisa(tx, salaryStaff.id)) === 5_000,
      );

      const payment = await payStaff(tx, {
        staffId: salaryStaff.id,
        salaryPaisa: 1_000_000,
        commissionPaisa: 5_000,
        mode: "CASH",
        userId: admin.id,
      });
      const payVoucher = await voucherWithLines(payment.voucher.id);
      check(
        "staff payment pays salary and commission together: Dr 2160 1000000 + Dr 2150 5000 / Cr Cash",
        payVoucher.type === "PAYMENT" &&
          balanced(payVoucher) &&
          (await staffLine(payVoucher, CODES.SALARY_PAYABLE, salaryStaff.id, 1_000_000, 0)) &&
          (await staffLine(payVoucher, CODES.COMMISSION_PAYABLE, salaryStaff.id,5_000, 0)) &&
          (await hasLine(payVoucher, CODES.CASH_TILL, 0, 1_005_000)) &&
          Boolean(
            await tx.tillMovement.findFirst({
              where: { voucherId: payment.voucher.id, type: "CASH_OUT", amountPaisa: 1_005_000 },
            }),
          ),
        `${payVoucher.voucherNo}`,
      );
      check(
        "balances after payment: salary payable 2150000, commission 0, staff payment row saved",
        (await staffSalaryPayablePaisa(tx, salaryStaff.id)) === 2_150_000 &&
          (await staffCommissionPayablePaisa(tx, salaryStaff.id)) === 0 &&
          payment.payment.amountPaisa === 1_005_000 &&
          payment.payment.salaryPaisa === 1_000_000 &&
          payment.payment.commissionPaisa === 5_000,
      );
      check(
        "overpaying salary is rejected",
        await rejects(
          () =>
            payStaff(tx, {
              staffId: salaryStaff.id,
              salaryPaisa: 3_000_000,
              commissionPaisa: 0,
              mode: "CASH",
              userId: admin.id,
            }),
          "salary payable",
        ),
      );
      check(
        "overpaying commission is rejected",
        await rejects(
          () =>
            payStaff(tx, {
              staffId: commissionStaff.id,
              salaryPaisa: 0,
              commissionPaisa: 20_000,
              mode: "CASH",
              userId: admin.id,
            }),
          "commission payable",
        ),
      );
      check(
        "paying with no amount is rejected",
        await rejects(
          () =>
            payStaff(tx, {
              staffId: commissionStaff.id,
              salaryPaisa: 0,
              commissionPaisa: 0,
              mode: "CASH",
              userId: admin.id,
            }),
          "greater than zero",
        ),
      );
      const statement = await payrollLineStatement(tx, run2.run.lines[0].id);
      check(
        "payslip data shows current salary payable 2150000 and commission 0",
        statement !== null &&
          statement.payablePaisa === 2_150_000 &&
          statement.commissionPaisa === 0 &&
          statement.line.payrollRun.voucher.status === "POSTED",
      );

      section("Payroll register report");
      const reportDoc = await buildPayrollRegister(tx, resolvePeriod({ fy: "all" }));
      const reportJson = JSON.stringify(reportDoc);
      check(
        "payroll register lists the posted run and excludes the reversed run",
        reportDoc.title === "Payroll Register" &&
          reportJson.includes(run2.run.payrollNo) &&
          !reportJson.includes(run1.run.payrollNo) &&
          reportJson.includes("Payroll Test Salary"),
      );

      throw new Rollback();
    });
  } catch (err) {
    if (!(err instanceof Rollback)) rollbackError = err;
  }

  if (rollbackError) {
    console.error("Unexpected error during payroll verification:", rollbackError);
    process.exitCode = 1;
  }

  section("Rollback and audit checks");
  const after = {
    staff: await prisma.staff.count(),
    revisions: await prisma.staffSalaryRevision.count(),
    runs: await prisma.payrollRun.count(),
    lines: await prisma.payrollLine.count(),
    advances: await prisma.staffAdvance.count(),
    repayments: await prisma.staffAdvanceRepayment.count(),
    payments: await prisma.staffPayment.count(),
    vouchers: await prisma.voucher.count(),
    voucherLines: await prisma.voucherLine.count(),
    tillMovements: await prisma.tillMovement.count(),
    tillSessions: await prisma.tillSession.count(),
    sales: await prisma.sale.count(),
    audits: await prisma.auditLog.count(),
  };
  check("database is back at baseline after rollback", JSON.stringify(after) === JSON.stringify(before));

  console.log(`\n${passed} checks passed, ${failures.length} failed.`);
  if (failures.length > 0) {
    console.error("Failures:");
    for (const f of failures) console.error(`  - ${f}`);
    process.exitCode = 1;
  }
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  process.exitCode = 1;
  await prisma.$disconnect();
});
