// Verification for academy courses, batches, student profiles, admissions, fee receipts,
// advances, waivers, refunds, reversals and the academy fees report.
// All business checks run inside one transaction that is rolled back.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { prisma, ensureWal } from "../src/lib/db";
import { CODES } from "../src/lib/coa";
import { parseAdDate } from "../src/lib/dates";
import {
  applyStudentAdvance,
  collectStudentFee,
  createBatch,
  createCourse,
  createEnrollment,
  createStudent,
  enrollmentDuePaisa,
  enrollmentPaidPaisa,
  refundStudentFee,
  updateBatch,
  updateEnrollmentStatus,
  waiveStudentFee,
} from "../src/lib/academy-service";
import {
  studentAdvanceBalancePaisa,
  studentReceivablePaisa,
} from "../src/lib/accounting/control-accounts";
import { openTill } from "../src/lib/till-service";
import { reversePostedVoucher } from "../src/lib/reversal-service";
import { resolvePeriod } from "../src/lib/reports/period";
import { buildAcademyFees } from "../src/lib/reports/builders";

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

  const before = {
    courses: await prisma.course.count(),
    batches: await prisma.batch.count(),
    students: await prisma.student.count(),
    enrollments: await prisma.enrollment.count(),
    receipts: await prisma.studentFeeReceipt.count(),
    adjustments: await prisma.feeAdjustment.count(),
    vouchers: await prisma.voucher.count(),
    voucherLines: await prisma.voucherLine.count(),
    tillMovements: await prisma.tillMovement.count(),
    tillSessions: await prisma.tillSession.count(),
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
      const studentLine = async (
        v: {
          lines: Array<{
            accountId: string;
            debitPaisa: number;
            creditPaisa: number;
            partyType: string | null;
            partyId: string | null;
          }>;
        },
        code: string,
        studentId: string,
        debitPaisa: number,
        creditPaisa: number,
      ) => {
        const acc = await account(code);
        return v.lines.some(
          (l) =>
            l.accountId === acc.id &&
            l.partyType === "STUDENT" &&
            l.partyId === studentId &&
            l.debitPaisa === debitPaisa &&
            l.creditPaisa === creditPaisa,
        );
      };

      const existingOpen = await tx.tillSession.findFirst({ where: { status: "OPEN" } });
      if (!existingOpen) {
        await openTill(tx, { openingFloatPaisa: 0, openingDenomsJson: null, userId: admin.id });
      }

      section("Courses and batches");
      const course = await createCourse(tx, {
        code: "beauty-101",
        name: "Beautician Foundation",
        durationText: "3 months",
        defaultFeePaisa: 500_000,
        description: "Academy verification course",
        userId: admin.id,
      });
      check(
        "course saves with upper-case code and default fee",
        course.code === "BEAUTY-101" &&
          course.defaultFeePaisa === 500_000 &&
          course.active === true,
      );
      check(
        "duplicate course code is rejected",
        await rejects(
          () =>
            createCourse(tx, {
              code: "BEAUTY-101",
              name: "Duplicate",
              defaultFeePaisa: 100_000,
              userId: admin.id,
            }),
          "already used",
        ),
      );

      const batch = await createBatch(tx, {
        courseId: course.id,
        name: "Morning Batch",
        startAdDate: parseAdDate("2026-01-05"),
        endAdDate: parseAdDate("2026-04-05"),
        schedule: "Sun-Fri 7-9 AM",
        capacity: 1,
        userId: admin.id,
      });
      check(
        "batch gets BAT number, capacity and dual dates",
        batch.batchNo.startsWith("BAT-") &&
          batch.capacity === 1 &&
          batch.startBsDate !== null &&
          batch.endBsDate !== null &&
          batch.status === "ACTIVE",
        batch.batchNo,
      );
      check(
        "batch end date before start date is rejected",
        await rejects(
          () =>
            createBatch(tx, {
              courseId: course.id,
              name: "Bad Dates",
              startAdDate: parseAdDate("2026-05-01"),
              endAdDate: parseAdDate("2026-01-01"),
              userId: admin.id,
            }),
          "end date",
        ),
      );

      section("Student profiles and admissions");
      const studentA = await createStudent(tx, {
        name: "Academy Student A",
        phone: "9800000201",
        guardianName: "Guardian A",
        guardianPhone: "9800000211",
        address: "Kathmandu",
        admissionAdDate: parseAdDate("2026-01-02"),
        notes: "Profile note A",
        userId: admin.id,
      });
      const studentB = await createStudent(tx, {
        name: "Academy Student B",
        phone: "9800000202",
        guardianName: "Guardian B",
        admissionAdDate: parseAdDate("2026-01-03"),
        userId: admin.id,
      });
      check(
        "student profiles get STU numbers and keep guardian details",
        studentA.studentNo.startsWith("STU-") &&
          studentA.guardianName === "Guardian A" &&
          studentA.address === "Kathmandu" &&
          studentB.studentNo.startsWith("STU-") &&
          studentA.studentNo !== studentB.studentNo,
      );

      const enrollA = await createEnrollment(tx, {
        studentId: studentA.id,
        batchId: batch.id,
        grossFeePaisa: 500_000,
        discountPaisa: 50_000,
        dueAdDate: parseAdDate("2026-02-01"),
        userId: admin.id,
      });
      const enrollAVoucher = await voucherWithLines(enrollA.voucher.id);
      check(
        "admission invoice is a balanced JOURNAL: Dr 1150 net + Dr 4210 discount / Cr 4400 gross",
        enrollAVoucher.type === "JOURNAL" &&
          balanced(enrollAVoucher) &&
          (await studentLine(enrollAVoucher, CODES.STUDENT_RECEIVABLE, studentA.id, 450_000, 0)) &&
          (await hasLine(enrollAVoucher, CODES.TRAINING_DISCOUNT, 50_000, 0)) &&
          (await hasLine(enrollAVoucher, CODES.TRAINING_INCOME, 0, 500_000)),
      );
      check(
        "enrollment stores invoice number, net payable and due balance 450000",
        enrollA.enrollment.invoiceNo === enrollA.voucher.voucherNo &&
          enrollA.enrollment.netPayablePaisa === 450_000 &&
          (await enrollmentDuePaisa(tx, enrollA.enrollment.id)) === 450_000 &&
          (await studentReceivablePaisa(tx, studentA.id)) === 450_000,
      );
      check(
        "duplicate active admission in the same batch is rejected",
        await rejects(
          () =>
            createEnrollment(tx, {
              studentId: studentA.id,
              batchId: batch.id,
              grossFeePaisa: 500_000,
              discountPaisa: 0,
              userId: admin.id,
            }),
          "already has an admission",
        ),
      );
      check(
        "enrolling into a full batch is rejected",
        await rejects(
          () =>
            createEnrollment(tx, {
              studentId: studentB.id,
              batchId: batch.id,
              grossFeePaisa: 450_000,
              discountPaisa: 0,
              userId: admin.id,
            }),
          "full",
        ),
      );
      const widened = await updateBatch(tx, {
        id: batch.id,
        courseId: course.id,
        name: batch.name,
        startAdDate: parseAdDate("2026-01-05"),
        endAdDate: parseAdDate("2026-04-05"),
        schedule: batch.schedule,
        capacity: 2,
        status: "ACTIVE",
        userId: admin.id,
      });
      const enrollB = await createEnrollment(tx, {
        studentId: studentB.id,
        batchId: widened.id,
        grossFeePaisa: 450_000,
        discountPaisa: 0,
        userId: admin.id,
      });
      check(
        "batch capacity can be raised, then student B is admitted with 450000 due",
        widened.capacity === 2 &&
          enrollB.enrollment.netPayablePaisa === 450_000 &&
          (await enrollmentDuePaisa(tx, enrollB.enrollment.id)) === 450_000,
      );
      check(
        "batch capacity below enrolled seats is rejected",
        await rejects(
          () =>
            updateBatch(tx, {
              id: batch.id,
              courseId: course.id,
              name: batch.name,
              capacity: 1,
              status: "ACTIVE",
              userId: admin.id,
            }),
          "capacity cannot be less",
        ),
      );

      section("Fee receipts and advance fees");
      const feeA1 = await collectStudentFee(tx, {
        studentId: studentA.id,
        enrollmentId: enrollA.enrollment.id,
        amountPaisa: 200_000,
        mode: "CASH",
        userId: admin.id,
      });
      const feeA1Voucher = await voucherWithLines(feeA1.voucher.id);
      check(
        "fee receipt posts RECEIPT Dr Cash / Cr 1150 student and FEE_COLLECTION till movement",
        feeA1Voucher.type === "RECEIPT" &&
          balanced(feeA1Voucher) &&
          (await hasLine(feeA1Voucher, CODES.CASH_TILL, 200_000, 0)) &&
          (await studentLine(feeA1Voucher, CODES.STUDENT_RECEIVABLE, studentA.id, 0, 200_000)) &&
          feeA1.receipt.kind === "FEE" &&
          Boolean(
            await tx.tillMovement.findFirst({
              where: { voucherId: feeA1.voucher.id, type: "FEE_COLLECTION", amountPaisa: 200_000 },
            }),
          ),
      );
      check(
        "student A due is 250000 after receipt",
        (await enrollmentDuePaisa(tx, enrollA.enrollment.id)) === 250_000 &&
          (await studentReceivablePaisa(tx, studentA.id)) === 250_000,
      );
      check(
        "fee receipt over the outstanding due is rejected",
        await rejects(
          () =>
            collectStudentFee(tx, {
              studentId: studentA.id,
              enrollmentId: enrollA.enrollment.id,
              amountPaisa: 300_000,
              mode: "CASH",
              userId: admin.id,
            }),
          "outstanding fee",
        ),
      );

      const advB = await collectStudentFee(tx, {
        studentId: studentB.id,
        amountPaisa: 100_000,
        mode: "CASH",
        userId: admin.id,
      });
      const advBVoucher = await voucherWithLines(advB.voucher.id);
      check(
        "fee advance posts RECEIPT Dr Cash / Cr 2170 student and does not change fee due",
        advB.receipt.kind === "ADVANCE" &&
          balanced(advBVoucher) &&
          (await studentLine(advBVoucher, CODES.STUDENT_ADVANCES, studentB.id, 0, 100_000)) &&
          (await studentAdvanceBalancePaisa(tx, studentB.id)) === 100_000 &&
          (await enrollmentDuePaisa(tx, enrollB.enrollment.id)) === 450_000,
      );

      section("Advance application, waiver and refund");
      const applied = await applyStudentAdvance(tx, {
        studentId: studentB.id,
        enrollmentId: enrollB.enrollment.id,
        amountPaisa: 60_000,
        userId: admin.id,
      });
      const appliedVoucher = await voucherWithLines(applied.voucher.id);
      check(
        "advance application posts JOURNAL Dr 2170 / Cr 1150 for 60000",
        appliedVoucher.type === "JOURNAL" &&
          balanced(appliedVoucher) &&
          (await studentLine(appliedVoucher, CODES.STUDENT_ADVANCES, studentB.id, 60_000, 0)) &&
          (await studentLine(appliedVoucher, CODES.STUDENT_RECEIVABLE, studentB.id, 0, 60_000)) &&
          (await studentAdvanceBalancePaisa(tx, studentB.id)) === 40_000 &&
          (await enrollmentDuePaisa(tx, enrollB.enrollment.id)) === 390_000 &&
          (await studentReceivablePaisa(tx, studentB.id)) === 390_000,
      );
      check(
        "applying more than the advance balance is rejected",
        await rejects(
          () =>
            applyStudentAdvance(tx, {
              studentId: studentB.id,
              enrollmentId: enrollB.enrollment.id,
              amountPaisa: 50_000,
              userId: admin.id,
            }),
          "advance fee balance",
        ),
      );

      const waiver = await waiveStudentFee(tx, {
        enrollmentId: enrollA.enrollment.id,
        amountPaisa: 50_000,
        note: "scholarship",
        userId: admin.id,
      });
      const waiverVoucher = await voucherWithLines(waiver.voucher.id);
      check(
        "fee waiver posts JOURNAL Dr 4210 / Cr 1150 for 50000 and reduces due to 200000",
        waiver.adjustment.kind === "WAIVER" &&
          waiverVoucher.type === "JOURNAL" &&
          balanced(waiverVoucher) &&
          (await hasLine(waiverVoucher, CODES.TRAINING_DISCOUNT, 50_000, 0)) &&
          (await studentLine(waiverVoucher, CODES.STUDENT_RECEIVABLE, studentA.id, 0, 50_000)) &&
          (await enrollmentDuePaisa(tx, enrollA.enrollment.id)) === 200_000,
      );
      check(
        "dropping an enrollment with outstanding fee is rejected",
        await rejects(
          () =>
            updateEnrollmentStatus(tx, {
              enrollmentId: enrollA.enrollment.id,
              status: "DROPPED",
              userId: admin.id,
            }),
          "outstanding fee",
        ),
      );

      const feeA2 = await collectStudentFee(tx, {
        studentId: studentA.id,
        enrollmentId: enrollA.enrollment.id,
        amountPaisa: 200_000,
        mode: "CASH",
        userId: admin.id,
      });
      const dropped = await updateEnrollmentStatus(tx, {
        enrollmentId: enrollA.enrollment.id,
        status: "DROPPED",
        userId: admin.id,
      });
      check(
        "student A clears dues to 0 and enrollment can then be dropped",
        dropped.status === "DROPPED" &&
          (await enrollmentDuePaisa(tx, enrollA.enrollment.id)) === 0 &&
          (await enrollmentPaidPaisa(tx, enrollA.enrollment.id)) === 400_000 &&
          (await studentReceivablePaisa(tx, studentA.id)) === 0,
        `${feeA2.receipt.receiptNo}/${dropped.status}`,
      );

      const refund = await refundStudentFee(tx, {
        enrollmentId: enrollA.enrollment.id,
        amountPaisa: 50_000,
        mode: "CASH",
        note: "course drop",
        userId: admin.id,
      });
      const refundVoucher = await voucherWithLines(refund.voucher.id);
      check(
        "refund posts CREDIT_NOTE Dr 4400 / Cr Cash 50000 and REFUND till movement",
        refund.adjustment.kind === "REFUND" &&
          refundVoucher.type === "CREDIT_NOTE" &&
          balanced(refundVoucher) &&
          (await hasLine(refundVoucher, CODES.TRAINING_INCOME, 50_000, 0)) &&
          (await hasLine(refundVoucher, CODES.CASH_TILL, 0, 50_000)) &&
          Boolean(
            await tx.tillMovement.findFirst({
              where: { voucherId: refund.voucher.id, type: "REFUND", amountPaisa: 50_000 },
            }),
          ),
      );
      check(
        "paid amount for student A reduces to 350000 after refund; refund above paid is rejected",
        (await enrollmentPaidPaisa(tx, enrollA.enrollment.id)) === 350_000 &&
          (await rejects(
            () =>
              refundStudentFee(tx, {
                enrollmentId: enrollA.enrollment.id,
                amountPaisa: 400_000,
                mode: "CASH",
                userId: admin.id,
              }),
            "paid amount",
          )),
      );

      section("Reversals and controls");
      const feeB1 = await collectStudentFee(tx, {
        studentId: studentB.id,
        enrollmentId: enrollB.enrollment.id,
        amountPaisa: 10_000,
        mode: "CASH",
        userId: admin.id,
      });
      check(
        "student B due drops to 380000 after a 10000 receipt",
        (await enrollmentDuePaisa(tx, enrollB.enrollment.id)) === 380_000,
      );
      await reversePostedVoucher(tx, { voucherId: feeB1.voucher.id, userId: admin.id });
      const revFeeVoucher = await tx.voucher.findUniqueOrThrow({ where: { id: feeB1.voucher.id } });
      check(
        "reversing a fee receipt restores due to 390000 and matches the ledger",
        revFeeVoucher.status === "REVERSED" &&
          (await enrollmentDuePaisa(tx, enrollB.enrollment.id)) === 390_000 &&
          (await studentReceivablePaisa(tx, studentB.id)) === 390_000 &&
          Boolean(
            await tx.tillMovement.findFirst({
              where: { type: "REFUND", note: { contains: "Reversal of" } },
            }),
          ),
      );
      check(
        "admission invoice reversal is blocked",
        await rejects(
          () => reversePostedVoucher(tx, { voucherId: enrollA.voucher.id, userId: admin.id }),
          "admission invoices cannot be reversed",
        ),
      );

      section("Ledger totals, audit entries and report");
      const linesAll = await tx.voucherLine.findMany({
        where: { account: { code: { in: [CODES.TRAINING_INCOME, CODES.TRAINING_DISCOUNT] } } },
        select: { debitPaisa: true, creditPaisa: true, account: { select: { code: true } } },
      });
      let incomeNet = 0;
      let discountNet = 0;
      for (const l of linesAll) {
        if (l.account.code === CODES.TRAINING_INCOME) incomeNet += l.creditPaisa - l.debitPaisa;
        else discountNet += l.debitPaisa - l.creditPaisa;
      }
      check(
        "training income net credit 900000 and discount net debit 100000",
        incomeNet === 900_000 && discountNet === 100_000,
        `${incomeNet}/${discountNet}`,
      );
      check(
        "student receivable and advance match source documents for both students",
        (await studentReceivablePaisa(tx, studentA.id)) === 0 &&
          (await studentReceivablePaisa(tx, studentB.id)) === 390_000 &&
          (await studentAdvanceBalancePaisa(tx, studentB.id)) === 40_000,
      );
      const auditActions = [
        "COURSE_CREATE",
        "BATCH_CREATE",
        "BATCH_UPDATE",
        "STUDENT_CREATE",
        "ENROLLMENT_CREATE",
        "ENROLLMENT_STATUS",
        "FEE_RECEIPT",
        "FEE_ADVANCE_APPLY",
        "FEE_WAIVER",
        "FEE_REFUND",
      ];
      for (const action of auditActions) {
        const row = await tx.auditLog.findFirst({ where: { action, userId: admin.id } });
        check(`audit action ${action} recorded`, Boolean(row));
      }
      const reportDoc = await buildAcademyFees(tx, resolvePeriod({ fy: "all" }));
      const reportJson = JSON.stringify(reportDoc);
      check(
        "academy fees report shows collections, course/batch and outstanding dues",
        reportDoc.title === "Academy Fees Report" &&
          reportJson.includes("Beautician Foundation") &&
          reportJson.includes("Academy Student B") &&
          reportJson.includes("Outstanding fees today"),
      );

      throw new Rollback();
    });
  } catch (err) {
    if (!(err instanceof Rollback)) rollbackError = err;
  }

  if (rollbackError) {
    console.error("Unexpected error during academy verification:", rollbackError);
    process.exitCode = 1;
  }

  section("Rollback checks");
  const after = {
    courses: await prisma.course.count(),
    batches: await prisma.batch.count(),
    students: await prisma.student.count(),
    enrollments: await prisma.enrollment.count(),
    receipts: await prisma.studentFeeReceipt.count(),
    adjustments: await prisma.feeAdjustment.count(),
    vouchers: await prisma.voucher.count(),
    voucherLines: await prisma.voucherLine.count(),
    tillMovements: await prisma.tillMovement.count(),
    tillSessions: await prisma.tillSession.count(),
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
