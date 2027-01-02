// Academy: courses, batches, student profiles, admissions, fee receipts, advances,
// waivers and refunds. Every financial action posts through the voucher engine.
//
// Accounting:
// - Admission invoice: Dr 1150 student fee receivable (net) + Dr 4210 discount / Cr 4400 fee income.
// - Fee receipt: Dr Cash or Bank / Cr 1150 student fee receivable (party STUDENT).
// - Fee advance: Dr Cash or Bank / Cr 2170 student fee advances (party STUDENT).
// - Advance applied: Dr 2170 / Cr 1150.
// - Waiver: Dr 4210 / Cr 1150.
// - Refund: Dr 4400 / Cr Cash or Bank (CREDIT_NOTE voucher; cash adds a REFUND till movement).

import { accountIdByCode, audit, postVoucher, type Tx } from "@/lib/accounting/post";
import { studentAdvanceBalancePaisa } from "@/lib/accounting/control-accounts";
import { CODES } from "@/lib/coa";
import { dualDate, nepalToday } from "@/lib/dates";
import type { VoucherLineInput } from "@/lib/accounting/voucher";
import { formatNPR, MAX_PAISA } from "@/lib/money";
import { assertRegularBankForDirectPayment } from "@/lib/bank-account-guards";

const COURSE_CODE_MAX = 30;
const BATCH_STATUSES = ["ACTIVE", "COMPLETED", "CANCELLED"] as const;
const STUDENT_STATUSES = ["ACTIVE", "COMPLETED", "DROPPED"] as const;
const ENROLLMENT_STATUSES = ["ACTIVE", "COMPLETED", "DROPPED"] as const;

function assertText(value: string | undefined, label: string, max: number, required = false): string {
  const text = (value ?? "").trim();
  if (required && !text) throw new Error(`${label} is required.`);
  if (text.length > max) throw new Error(`${label} must be at most ${max} characters.`);
  return text;
}

function assertPaisa(value: number, label: string, opts: { allowZero?: boolean } = {}): void {
  if (!Number.isInteger(value) || value < 0 || value > MAX_PAISA) {
    throw new Error(`${label} is not a valid amount.`);
  }
  if (!opts.allowZero && value <= 0) throw new Error(`${label} must be greater than zero.`);
}

function optionalDualDate(adDate: Date | null | undefined) {
  return adDate ? dualDate(adDate) : null;
}

type MoneyMode = "CASH" | "BANK";

async function resolveMoneyAccount(
  tx: Tx,
  mode: string,
  bankAccountId: string | null | undefined,
): Promise<{ mode: MoneyMode; accountId: string; tillId: string | null; sessionId: string | null; bankAccountId: string | null }> {
  const tillId = await accountIdByCode(tx, CODES.CASH_TILL);
  if (mode === "CASH") {
    const session = await tx.tillSession.findFirst({ where: { status: "OPEN" } });
    if (!session) throw new Error("Open the till for a cash entry.");
    return { mode: "CASH", accountId: tillId, tillId, sessionId: session.id, bankAccountId: null };
  }
  if (mode === "BANK") {
    if (!bankAccountId) throw new Error("Choose a bank account.");
    const bank = await tx.bankAccount.findUnique({
      where: { id: bankAccountId },
      include: { account: { select: { active: true } } },
    });
    if (!bank || !bank.active || !bank.account.active) {
      throw new Error("Choose an active bank account.");
    }
    assertRegularBankForDirectPayment(bank);
    return { mode: "BANK", accountId: bank.accountId, tillId: null, sessionId: null, bankAccountId };
  }
  throw new Error("Choose Cash or Bank.");
}

async function nextStudentNo(tx: Tx, fiscalYear: string): Promise<string> {
  const head = `STU-${fiscalYear.slice(0, 4)}-`;
  const rows = await tx.student.findMany({
    where: { studentNo: { startsWith: head } },
    select: { studentNo: true },
  });
  let max = 0;
  for (const row of rows) {
    const n = Number(row.studentNo.slice(head.length));
    if (Number.isInteger(n) && n > max) max = n;
  }
  return `${head}${String(max + 1).padStart(4, "0")}`;
}

async function nextBatchNo(tx: Tx, fiscalYear: string): Promise<string> {
  const head = `BAT-${fiscalYear.slice(0, 4)}-`;
  const rows = await tx.batch.findMany({
    where: { batchNo: { startsWith: head } },
    select: { batchNo: true },
  });
  let max = 0;
  for (const row of rows) {
    const n = Number(row.batchNo.slice(head.length));
    if (Number.isInteger(n) && n > max) max = n;
  }
  return `${head}${String(max + 1).padStart(4, "0")}`;
}

// ---------------------------------------------------------------------------
// Courses and batches
// ---------------------------------------------------------------------------

export type CourseInput = {
  code: string;
  name: string;
  durationText?: string | null;
  defaultFeePaisa: number;
  description?: string | null;
  active?: boolean;
  userId: string;
};

function validateCourse(input: CourseInput) {
  const code = assertText(input.code, "Course code", COURSE_CODE_MAX, true).toUpperCase();
  const name = assertText(input.name, "Course name", 100, true);
  const durationText = assertText(input.durationText ?? "", "Duration", 50);
  const description = input.description?.trim() || null;
  if (description && description.length > 300) throw new Error("Description must be at most 300 characters.");
  assertPaisa(input.defaultFeePaisa, "Default fee", { allowZero: true });
  return { code, name, durationText, defaultFeePaisa: input.defaultFeePaisa, description };
}

export async function createCourse(tx: Tx, input: CourseInput) {
  const data = validateCourse(input);
  const duplicate = await tx.course.findUnique({ where: { code: data.code } });
  if (duplicate) throw new Error(`Course code ${data.code} is already used.`);
  const course = await tx.course.create({ data: { ...data, active: input.active ?? true } });
  await audit(tx, {
    userId: input.userId,
    action: "COURSE_CREATE",
    entity: "Course",
    entityId: course.id,
    details: `${course.code} ${course.name}, default fee ${formatNPR(course.defaultFeePaisa)}`,
  });
  return course;
}

export async function updateCourse(tx: Tx, input: CourseInput & { id: string }) {
  const existing = await tx.course.findUnique({ where: { id: input.id } });
  if (!existing) throw new Error("Course not found.");
  const data = validateCourse(input);
  const duplicate = await tx.course.findFirst({
    where: { code: data.code, id: { not: input.id } },
    select: { id: true },
  });
  if (duplicate) throw new Error(`Course code ${data.code} is already used.`);
  const course = await tx.course.update({
    where: { id: input.id },
    data: { ...data, active: input.active ?? existing.active },
  });
  await audit(tx, {
    userId: input.userId,
    action: "COURSE_UPDATE",
    entity: "Course",
    entityId: course.id,
    details: `${course.code} ${course.name}, default fee ${formatNPR(course.defaultFeePaisa)}, ${course.active ? "active" : "inactive"}`,
  });
  return course;
}

export type BatchInput = {
  courseId: string;
  name: string;
  startAdDate?: Date | null;
  endAdDate?: Date | null;
  schedule?: string | null;
  instructorStaffId?: string | null;
  capacity?: number | null;
  status?: string;
  notes?: string | null;
  userId: string;
};

function validateBatch(input: BatchInput) {
  if (!input.courseId) throw new Error("Choose a course.");
  const name = assertText(input.name, "Batch name", 100, true);
  const schedule = assertText(input.schedule ?? "", "Schedule", 100);
  const notes = input.notes?.trim() || null;
  if (notes && notes.length > 300) throw new Error("Notes must be at most 300 characters.");
  const status = input.status ?? "ACTIVE";
  if (!BATCH_STATUSES.includes(status as (typeof BATCH_STATUSES)[number])) {
    throw new Error("Choose a valid batch status.");
  }
  const start = optionalDualDate(input.startAdDate ?? null);
  const end = optionalDualDate(input.endAdDate ?? null);
  if (start && end && end.adDate.getTime() < start.adDate.getTime()) {
    throw new Error("Batch end date cannot be before the start date.");
  }
  let capacity: number | null = null;
  if (input.capacity !== null && input.capacity !== undefined) {
    if (!Number.isInteger(input.capacity) || input.capacity < 0 || input.capacity > 10000) {
      throw new Error("Capacity must be a whole number from 0 to 10,000 (0 means no limit).");
    }
    capacity = input.capacity > 0 ? input.capacity : null;
  }
  return {
    name,
    schedule,
    notes,
    status,
    start,
    end,
    instructorStaffId: input.instructorStaffId || null,
    capacity,
  };
}

async function validateBatchReferences(tx: Tx, input: BatchInput, existingCourseId?: string) {
  const course = await tx.course.findUnique({ where: { id: input.courseId } });
  if (!course) throw new Error("Course not found.");
  if (!course.active && course.id !== existingCourseId) {
    throw new Error(`${course.name} is inactive. Choose an active course.`);
  }
  if (input.instructorStaffId) {
    const staff = await tx.staff.findUnique({
      where: { id: input.instructorStaffId },
      select: { id: true, active: true },
    });
    if (!staff || !staff.active) throw new Error("Choose an active instructor.");
  }
  return course;
}

export async function createBatch(tx: Tx, input: BatchInput) {
  await validateBatchReferences(tx, input);
  const data = validateBatch(input);
  const today = dualDate(nepalToday());
  const batch = await tx.batch.create({
    data: {
      batchNo: await nextBatchNo(tx, today.bsFiscalYear),
      courseId: input.courseId,
      name: data.name,
      startAdDate: data.start?.adDate ?? null,
      startBsDate: data.start?.bsDate ?? null,
      endAdDate: data.end?.adDate ?? null,
      endBsDate: data.end?.bsDate ?? null,
      schedule: data.schedule,
      instructorStaffId: data.instructorStaffId,
      capacity: data.capacity,
      status: data.status,
      notes: data.notes,
    },
  });
  await audit(tx, {
    userId: input.userId,
    action: "BATCH_CREATE",
    entity: "Batch",
    entityId: batch.id,
    details: `${batch.batchNo} ${batch.name} (${batch.status})`,
  });
  return batch;
}

export async function updateBatch(tx: Tx, input: BatchInput & { id: string }) {
  const existing = await tx.batch.findUnique({ where: { id: input.id } });
  if (!existing) throw new Error("Batch not found.");
  await validateBatchReferences(tx, input, existing.courseId);
  const data = validateBatch(input);
  if (data.capacity !== null) {
    const seats = await tx.enrollment.count({
      where: { batchId: input.id, status: { not: "DROPPED" } },
    });
    if (data.capacity < seats) {
      throw new Error(`Capacity cannot be less than the ${seats} enrolled student(s).`);
    }
  }
  const batch = await tx.batch.update({
    where: { id: input.id },
    data: {
      courseId: input.courseId,
      name: data.name,
      startAdDate: data.start?.adDate ?? null,
      startBsDate: data.start?.bsDate ?? null,
      endAdDate: data.end?.adDate ?? null,
      endBsDate: data.end?.bsDate ?? null,
      schedule: data.schedule,
      instructorStaffId: data.instructorStaffId,
      capacity: data.capacity,
      status: data.status,
      notes: data.notes,
    },
  });
  await audit(tx, {
    userId: input.userId,
    action: "BATCH_UPDATE",
    entity: "Batch",
    entityId: batch.id,
    details: `${batch.batchNo} ${batch.name} (${batch.status})`,
  });
  return batch;
}

// ---------------------------------------------------------------------------
// Students
// ---------------------------------------------------------------------------

export type StudentInput = {
  name: string;
  phone?: string | null;
  guardianName?: string | null;
  guardianPhone?: string | null;
  address?: string | null;
  admissionAdDate?: Date | null;
  status?: string;
  notes?: string | null;
  userId: string;
};

function validateStudent(input: StudentInput) {
  const name = assertText(input.name, "Student name", 100, true);
  const phone = assertText(input.phone ?? "", "Phone", 30);
  const guardianName = assertText(input.guardianName ?? "", "Guardian name", 100);
  const guardianPhone = assertText(input.guardianPhone ?? "", "Guardian phone", 30);
  const address = assertText(input.address ?? "", "Address", 200);
  const notes = input.notes?.trim() || null;
  if (notes && notes.length > 500) throw new Error("Notes must be at most 500 characters.");
  const status = input.status ?? "ACTIVE";
  if (!STUDENT_STATUSES.includes(status as (typeof STUDENT_STATUSES)[number])) {
    throw new Error("Choose a valid student status.");
  }
  return { name, phone, guardianName, guardianPhone, address, notes, status };
}

export async function createStudent(tx: Tx, input: StudentInput) {
  const data = validateStudent(input);
  const admission = optionalDualDate(input.admissionAdDate ?? nepalToday());
  const today = dualDate(nepalToday());
  const student = await tx.student.create({
    data: {
      ...data,
      studentNo: await nextStudentNo(tx, today.bsFiscalYear),
      admissionAdDate: admission?.adDate ?? today.adDate,
      admissionBsDate: admission?.bsDate ?? today.bsDate,
    },
  });
  await audit(tx, {
    userId: input.userId,
    action: "STUDENT_CREATE",
    entity: "Student",
    entityId: student.id,
    details: `${student.studentNo} ${student.name}`,
  });
  return student;
}

export async function updateStudent(tx: Tx, input: StudentInput & { id: string }) {
  const existing = await tx.student.findUnique({ where: { id: input.id } });
  if (!existing) throw new Error("Student not found.");
  const data = validateStudent(input);
  const admission = input.admissionAdDate ? dualDate(input.admissionAdDate) : null;
  const student = await tx.student.update({
    where: { id: input.id },
    data: {
      ...data,
      admissionAdDate: admission ? admission.adDate : existing.admissionAdDate,
      admissionBsDate: admission ? admission.bsDate : existing.admissionBsDate,
    },
  });
  await audit(tx, {
    userId: input.userId,
    action: "STUDENT_UPDATE",
    entity: "Student",
    entityId: student.id,
    details: `${student.studentNo} ${student.name}, ${student.status}`,
  });
  return student;
}

// ---------------------------------------------------------------------------
// Enrollment balances (from source documents)
// ---------------------------------------------------------------------------

/** Outstanding fee for one enrollment: payable - fee receipts - waivers - advance applied. */
export async function enrollmentDuePaisa(tx: Tx, enrollmentId: string): Promise<number> {
  const enrollment = await tx.enrollment.findUnique({
    where: { id: enrollmentId },
    select: { netPayablePaisa: true },
  });
  if (!enrollment) throw new Error("Enrollment not found.");
  const receipts = await tx.studentFeeReceipt.aggregate({
    where: { enrollmentId, kind: "FEE", voucher: { status: { not: "REVERSED" } } },
    _sum: { amountPaisa: true },
  });
  const credits = await tx.feeAdjustment.aggregate({
    where: {
      enrollmentId,
      kind: { in: ["WAIVER", "ADVANCE_APPLY"] },
      voucher: { status: { not: "REVERSED" } },
    },
    _sum: { amountPaisa: true },
  });
  return (
    enrollment.netPayablePaisa -
    (receipts._sum.amountPaisa ?? 0) -
    (credits._sum.amountPaisa ?? 0)
  );
}

/** Amount paid for one enrollment (fee receipts + advance applied - refunds). */
export async function enrollmentPaidPaisa(tx: Tx, enrollmentId: string): Promise<number> {
  const receipts = await tx.studentFeeReceipt.aggregate({
    where: { enrollmentId, kind: "FEE", voucher: { status: { not: "REVERSED" } } },
    _sum: { amountPaisa: true },
  });
  const applied = await tx.feeAdjustment.aggregate({
    where: { enrollmentId, kind: "ADVANCE_APPLY", voucher: { status: { not: "REVERSED" } } },
    _sum: { amountPaisa: true },
  });
  const refunded = await tx.feeAdjustment.aggregate({
    where: { enrollmentId, kind: "REFUND", voucher: { status: { not: "REVERSED" } } },
    _sum: { amountPaisa: true },
  });
  return (
    (receipts._sum.amountPaisa ?? 0) +
    (applied._sum.amountPaisa ?? 0) -
    (refunded._sum.amountPaisa ?? 0)
  );
}

// ---------------------------------------------------------------------------
// Admissions
// ---------------------------------------------------------------------------

export type CreateEnrollmentInput = {
  studentId: string;
  batchId: string;
  grossFeePaisa: number;
  discountPaisa: number;
  dueAdDate?: Date | null;
  adDate?: Date;
  notes?: string | null;
  userId: string;
};

export async function createEnrollment(tx: Tx, input: CreateEnrollmentInput) {
  assertPaisa(input.grossFeePaisa, "Course fee");
  assertPaisa(input.discountPaisa, "Discount", { allowZero: true });
  if (input.discountPaisa > input.grossFeePaisa) {
    throw new Error("Discount cannot be more than the course fee.");
  }
  const net = input.grossFeePaisa - input.discountPaisa;
  const notes = input.notes?.trim() || null;
  if (notes && notes.length > 300) throw new Error("Notes must be at most 300 characters.");

  const student = await tx.student.findUnique({ where: { id: input.studentId } });
  if (!student) throw new Error("Student not found.");
  if (student.status !== "ACTIVE") throw new Error(`${student.name} is not an active student.`);
  const batch = await tx.batch.findUnique({
    where: { id: input.batchId },
    include: { course: { select: { name: true } } },
  });
  if (!batch) throw new Error("Batch not found.");
  if (batch.status !== "ACTIVE") throw new Error(`${batch.name} is not open for admission.`);
  const duplicate = await tx.enrollment.findFirst({
    where: { studentId: student.id, batchId: batch.id, status: { not: "DROPPED" } },
    select: { invoiceNo: true },
  });
  if (duplicate) {
    throw new Error(`${student.name} already has an admission in ${batch.name} (${duplicate.invoiceNo}).`);
  }
  if (batch.capacity !== null) {
    const seats = await tx.enrollment.count({
      where: { batchId: batch.id, status: { not: "DROPPED" } },
    });
    if (seats >= batch.capacity) throw new Error(`${batch.name} is full (${batch.capacity} seats).`);
  }

  const due = optionalDualDate(input.dueAdDate ?? null);
  const dual = dualDate(input.adDate ?? nepalToday());
  const receivableId = await accountIdByCode(tx, CODES.STUDENT_RECEIVABLE);
  const discountId = await accountIdByCode(tx, CODES.TRAINING_DISCOUNT);
  const incomeId = await accountIdByCode(tx, CODES.TRAINING_INCOME);

  const lines: VoucherLineInput[] = [];
  if (net > 0) {
    lines.push({
      accountId: receivableId,
      debitPaisa: net,
      creditPaisa: 0,
      partyType: "STUDENT" as const,
      partyId: student.id,
    });
  }
  if (input.discountPaisa > 0) {
    lines.push({ accountId: discountId, debitPaisa: input.discountPaisa, creditPaisa: 0 });
  }
  lines.push({ accountId: incomeId, debitPaisa: 0, creditPaisa: input.grossFeePaisa });

  const voucher = await postVoucher(tx, {
    type: "JOURNAL",
    adDate: dual.adDate,
    narration: `Academy admission - ${student.name} - ${batch.course.name} (${batch.name})${notes ? ` - ${notes}` : ""}`,
    createdById: input.userId,
    lines,
  });

  const enrollment = await tx.enrollment.create({
    data: {
      invoiceNo: voucher.voucherNo,
      studentId: student.id,
      batchId: batch.id,
      adDate: dual.adDate,
      bsDate: dual.bsDate,
      bsFiscalYear: dual.bsFiscalYear,
      grossFeePaisa: input.grossFeePaisa,
      discountPaisa: input.discountPaisa,
      netPayablePaisa: net,
      dueAdDate: due?.adDate ?? null,
      dueBsDate: due?.bsDate ?? null,
      notes,
      voucherId: voucher.id,
      createdById: input.userId,
    },
  });

  await audit(tx, {
    userId: input.userId,
    action: "ENROLLMENT_CREATE",
    entity: "Enrollment",
    entityId: enrollment.id,
    details:
      `${enrollment.invoiceNo}: ${student.name} enrolled in ${batch.name} (${batch.course.name}), ` +
      `fee ${formatNPR(input.grossFeePaisa)}, discount ${formatNPR(input.discountPaisa)}, payable ${formatNPR(net)}`,
  });

  return { enrollment, voucher };
}

export type UpdateEnrollmentStatusInput = {
  enrollmentId: string;
  status: string;
  userId: string;
};

export async function updateEnrollmentStatus(tx: Tx, input: UpdateEnrollmentStatusInput) {
  if (!ENROLLMENT_STATUSES.includes(input.status as (typeof ENROLLMENT_STATUSES)[number])) {
    throw new Error("Choose a valid enrollment status.");
  }
  const enrollment = await tx.enrollment.findUnique({
    where: { id: input.enrollmentId },
    include: { student: { select: { name: true } }, batch: { select: { name: true, status: true } } },
  });
  if (!enrollment) throw new Error("Enrollment not found.");
  if (enrollment.status === input.status) return enrollment;
  if (input.status === "DROPPED") {
    const due = await enrollmentDuePaisa(tx, enrollment.id);
    if (due > 0) {
      throw new Error(
        `Clear the outstanding fee (${formatNPR(due)}) with a receipt or waiver before marking this enrollment dropped.`,
      );
    }
  }
  if (input.status === "ACTIVE" && enrollment.status === "DROPPED" && enrollment.batch.status !== "ACTIVE") {
    throw new Error(`${enrollment.batch.name} is not open. Reactivate the batch first.`);
  }
  const updated = await tx.enrollment.update({
    where: { id: enrollment.id },
    data: { status: input.status },
  });
  await audit(tx, {
    userId: input.userId,
    action: "ENROLLMENT_STATUS",
    entity: "Enrollment",
    entityId: enrollment.id,
    details: `${enrollment.invoiceNo}: ${enrollment.student.name} in ${enrollment.batch.name} changed from ${enrollment.status} to ${input.status}`,
  });
  return updated;
}

// ---------------------------------------------------------------------------
// Fee receipts, advances, waivers and refunds
// ---------------------------------------------------------------------------

export type CollectStudentFeeInput = {
  studentId: string;
  enrollmentId?: string | null;
  amountPaisa: number;
  mode: string;
  bankAccountId?: string | null;
  adDate?: Date;
  note?: string | null;
  userId: string;
};

export async function collectStudentFee(tx: Tx, input: CollectStudentFeeInput) {
  assertPaisa(input.amountPaisa, "Amount");
  const note = input.note?.trim() || null;
  if (note && note.length > 200) throw new Error("Note must be at most 200 characters.");
  const student = await tx.student.findUnique({ where: { id: input.studentId } });
  if (!student) throw new Error("Student not found.");
  if (student.status === "DROPPED") throw new Error(`${student.name} is dropped.`);

  const isAdvance = !input.enrollmentId;
  let enrollment: { id: string; invoiceNo: string; netPayablePaisa: number; batch: { name: string; course: { name: string } } } | null = null;
  if (isAdvance) {
    if (student.status !== "ACTIVE") throw new Error(`${student.name} is not an active student.`);
  } else {
    const found = await tx.enrollment.findUnique({
      where: { id: input.enrollmentId! },
      include: { batch: { include: { course: { select: { name: true } } } } },
    });
    if (!found) throw new Error("Enrollment not found.");
    if (found.studentId !== student.id) throw new Error("This enrollment belongs to another student.");
    if (found.status === "DROPPED") throw new Error("This enrollment is dropped. Collecting fees is not allowed.");
    const due = await enrollmentDuePaisa(tx, found.id);
    if (due <= 0) throw new Error(`No outstanding fee on ${found.invoiceNo}.`);
    if (input.amountPaisa > due) {
      throw new Error(`Amount is more than the outstanding fee (${formatNPR(due)}).`);
    }
    enrollment = found;
  }

  const money = await resolveMoneyAccount(tx, input.mode, input.bankAccountId);
  const receivableId = await accountIdByCode(tx, CODES.STUDENT_RECEIVABLE);
  const advancesId = await accountIdByCode(tx, CODES.STUDENT_ADVANCES);
  const dual = dualDate(input.adDate ?? nepalToday());

  const creditAccountId = isAdvance ? advancesId : receivableId;
  const voucher = await postVoucher(tx, {
    type: "RECEIPT",
    adDate: dual.adDate,
    narration: isAdvance
      ? `Academy fee advance - ${student.name}${note ? ` - ${note}` : ""}`
      : `Academy fee - ${student.name} - ${enrollment!.batch.course.name}${note ? ` - ${note}` : ""}`,
    createdById: input.userId,
    lines: [
      { accountId: money.accountId, debitPaisa: input.amountPaisa, creditPaisa: 0 },
      {
        accountId: creditAccountId,
        debitPaisa: 0,
        creditPaisa: input.amountPaisa,
        partyType: "STUDENT",
        partyId: student.id,
      },
    ],
  });

  const receipt = await tx.studentFeeReceipt.create({
    data: {
      receiptNo: voucher.voucherNo,
      studentId: student.id,
      enrollmentId: isAdvance ? null : enrollment!.id,
      kind: isAdvance ? "ADVANCE" : "FEE",
      amountPaisa: input.amountPaisa,
      mode: money.mode,
      bankAccountId: money.bankAccountId,
      adDate: dual.adDate,
      bsDate: dual.bsDate,
      bsFiscalYear: dual.bsFiscalYear,
      voucherId: voucher.id,
      note,
      createdById: input.userId,
    },
  });

  if (money.mode === "CASH" && money.tillId && money.sessionId) {
    await tx.tillMovement.create({
      data: {
        tillSessionId: money.sessionId,
        type: "FEE_COLLECTION",
        amountPaisa: input.amountPaisa,
        accountId: money.tillId,
        voucherId: voucher.id,
        note: isAdvance
          ? `Academy fee advance - ${student.name} (${voucher.voucherNo})`
          : `Academy fee - ${student.name} (${voucher.voucherNo})`,
        adDate: dual.adDate,
        bsDate: dual.bsDate,
        bsFiscalYear: dual.bsFiscalYear,
        createdById: input.userId,
      },
    });
  }

  await audit(tx, {
    userId: input.userId,
    action: "FEE_RECEIPT",
    entity: "StudentFeeReceipt",
    entityId: receipt.id,
    details: `${voucher.voucherNo}: ${student.name} paid ${formatNPR(input.amountPaisa)} ${isAdvance ? "fee advance" : `for ${enrollment!.invoiceNo}`} by ${money.mode}`,
  });

  return { receipt, voucher };
}

export type ApplyAdvanceInput = {
  studentId: string;
  enrollmentId: string;
  amountPaisa: number;
  adDate?: Date;
  note?: string | null;
  userId: string;
};

/** Apply a student's advance fee balance to one enrollment. Dr 2170 / Cr 1150. */
export async function applyStudentAdvance(tx: Tx, input: ApplyAdvanceInput) {
  assertPaisa(input.amountPaisa, "Amount");
  const note = input.note?.trim() || null;
  if (note && note.length > 200) throw new Error("Note must be at most 200 characters.");
  const enrollment = await tx.enrollment.findUnique({
    where: { id: input.enrollmentId },
    include: { student: { select: { id: true, name: true } } },
  });
  if (!enrollment) throw new Error("Enrollment not found.");
  if (enrollment.studentId !== input.studentId) throw new Error("This enrollment belongs to another student.");
  const advance = await studentAdvanceBalancePaisa(tx, input.studentId);
  if (advance <= 0) throw new Error("This student has no advance fee balance.");
  if (input.amountPaisa > advance) {
    throw new Error(`Amount is more than the advance fee balance (${formatNPR(advance)}).`);
  }
  const due = await enrollmentDuePaisa(tx, enrollment.id);
  if (due <= 0) throw new Error("This enrollment has no outstanding fee.");
  if (input.amountPaisa > due) {
    throw new Error(`Amount is more than the outstanding fee (${formatNPR(due)}).`);
  }

  const advancesId = await accountIdByCode(tx, CODES.STUDENT_ADVANCES);
  const receivableId = await accountIdByCode(tx, CODES.STUDENT_RECEIVABLE);
  const dual = dualDate(input.adDate ?? nepalToday());
  const voucher = await postVoucher(tx, {
    type: "JOURNAL",
    adDate: dual.adDate,
    narration: `Academy advance applied - ${enrollment.student.name} - ${enrollment.invoiceNo}${note ? ` - ${note}` : ""}`,
    createdById: input.userId,
    lines: [
      {
        accountId: advancesId,
        debitPaisa: input.amountPaisa,
        creditPaisa: 0,
        partyType: "STUDENT",
        partyId: input.studentId,
      },
      {
        accountId: receivableId,
        debitPaisa: 0,
        creditPaisa: input.amountPaisa,
        partyType: "STUDENT",
        partyId: input.studentId,
      },
    ],
  });

  const adjustment = await tx.feeAdjustment.create({
    data: {
      adjustmentNo: voucher.voucherNo,
      studentId: input.studentId,
      enrollmentId: enrollment.id,
      kind: "ADVANCE_APPLY",
      amountPaisa: input.amountPaisa,
      adDate: dual.adDate,
      bsDate: dual.bsDate,
      bsFiscalYear: dual.bsFiscalYear,
      voucherId: voucher.id,
      note,
      createdById: input.userId,
    },
  });

  await audit(tx, {
    userId: input.userId,
    action: "FEE_ADVANCE_APPLY",
    entity: "FeeAdjustment",
    entityId: adjustment.id,
    details: `${voucher.voucherNo}: ${formatNPR(input.amountPaisa)} advance applied to ${enrollment.invoiceNo} for ${enrollment.student.name}`,
  });

  return { adjustment, voucher };
}

export type WaiveFeeInput = {
  enrollmentId: string;
  amountPaisa: number;
  adDate?: Date;
  note?: string | null;
  userId: string;
};

/** Waive unpaid fees. Dr 4210 discount / Cr 1150 receivable. */
export async function waiveStudentFee(tx: Tx, input: WaiveFeeInput) {
  assertPaisa(input.amountPaisa, "Waiver amount");
  const note = input.note?.trim() || null;
  if (note && note.length > 200) throw new Error("Note must be at most 200 characters.");
  const enrollment = await tx.enrollment.findUnique({
    where: { id: input.enrollmentId },
    include: { student: { select: { id: true, name: true } } },
  });
  if (!enrollment) throw new Error("Enrollment not found.");
  const due = await enrollmentDuePaisa(tx, enrollment.id);
  if (due <= 0) throw new Error("This enrollment has no outstanding fee.");
  if (input.amountPaisa > due) {
    throw new Error(`Waiver cannot be more than the outstanding fee (${formatNPR(due)}).`);
  }

  const discountId = await accountIdByCode(tx, CODES.TRAINING_DISCOUNT);
  const receivableId = await accountIdByCode(tx, CODES.STUDENT_RECEIVABLE);
  const dual = dualDate(input.adDate ?? nepalToday());
  const voucher = await postVoucher(tx, {
    type: "JOURNAL",
    adDate: dual.adDate,
    narration: `Academy fee waiver - ${enrollment.student.name} - ${enrollment.invoiceNo}${note ? ` - ${note}` : ""}`,
    createdById: input.userId,
    lines: [
      { accountId: discountId, debitPaisa: input.amountPaisa, creditPaisa: 0 },
      {
        accountId: receivableId,
        debitPaisa: 0,
        creditPaisa: input.amountPaisa,
        partyType: "STUDENT",
        partyId: enrollment.student.id,
      },
    ],
  });

  const adjustment = await tx.feeAdjustment.create({
    data: {
      adjustmentNo: voucher.voucherNo,
      studentId: enrollment.student.id,
      enrollmentId: enrollment.id,
      kind: "WAIVER",
      amountPaisa: input.amountPaisa,
      adDate: dual.adDate,
      bsDate: dual.bsDate,
      bsFiscalYear: dual.bsFiscalYear,
      voucherId: voucher.id,
      note,
      createdById: input.userId,
    },
  });

  await audit(tx, {
    userId: input.userId,
    action: "FEE_WAIVER",
    entity: "FeeAdjustment",
    entityId: adjustment.id,
    details: `${voucher.voucherNo}: waived ${formatNPR(input.amountPaisa)} on ${enrollment.invoiceNo} for ${enrollment.student.name}`,
  });

  return { adjustment, voucher };
}

export type RefundFeeInput = {
  enrollmentId: string;
  amountPaisa: number;
  mode: string;
  bankAccountId?: string | null;
  adDate?: Date;
  note?: string | null;
  userId: string;
};

/** Refund paid fees. Dr 4400 fee income / Cr Cash or Bank (CREDIT_NOTE voucher). */
export async function refundStudentFee(tx: Tx, input: RefundFeeInput) {
  assertPaisa(input.amountPaisa, "Refund amount");
  const note = input.note?.trim() || null;
  if (note && note.length > 200) throw new Error("Note must be at most 200 characters.");
  const enrollment = await tx.enrollment.findUnique({
    where: { id: input.enrollmentId },
    include: { student: { select: { id: true, name: true } } },
  });
  if (!enrollment) throw new Error("Enrollment not found.");
  const paid = await enrollmentPaidPaisa(tx, enrollment.id);
  if (paid <= 0) throw new Error("No paid fee to refund on this enrollment.");
  if (input.amountPaisa > paid) {
    throw new Error(`Refund cannot be more than the paid amount (${formatNPR(paid)}).`);
  }

  const money = await resolveMoneyAccount(tx, input.mode, input.bankAccountId);
  const incomeId = await accountIdByCode(tx, CODES.TRAINING_INCOME);
  const dual = dualDate(input.adDate ?? nepalToday());
  const voucher = await postVoucher(tx, {
    type: "CREDIT_NOTE",
    adDate: dual.adDate,
    narration: `Academy fee refund - ${enrollment.student.name} - ${enrollment.invoiceNo}${note ? ` - ${note}` : ""}`,
    createdById: input.userId,
    lines: [
      { accountId: incomeId, debitPaisa: input.amountPaisa, creditPaisa: 0 },
      { accountId: money.accountId, debitPaisa: 0, creditPaisa: input.amountPaisa },
    ],
  });

  const adjustment = await tx.feeAdjustment.create({
    data: {
      adjustmentNo: voucher.voucherNo,
      studentId: enrollment.student.id,
      enrollmentId: enrollment.id,
      kind: "REFUND",
      amountPaisa: input.amountPaisa,
      mode: money.mode,
      bankAccountId: money.bankAccountId,
      adDate: dual.adDate,
      bsDate: dual.bsDate,
      bsFiscalYear: dual.bsFiscalYear,
      voucherId: voucher.id,
      note,
      createdById: input.userId,
    },
  });

  if (money.mode === "CASH" && money.tillId && money.sessionId) {
    await tx.tillMovement.create({
      data: {
        tillSessionId: money.sessionId,
        type: "REFUND",
        amountPaisa: input.amountPaisa,
        accountId: money.tillId,
        voucherId: voucher.id,
        note: `Academy fee refund - ${enrollment.student.name} (${voucher.voucherNo})`,
        adDate: dual.adDate,
        bsDate: dual.bsDate,
        bsFiscalYear: dual.bsFiscalYear,
        createdById: input.userId,
      },
    });
  }

  await audit(tx, {
    userId: input.userId,
    action: "FEE_REFUND",
    entity: "FeeAdjustment",
    entityId: adjustment.id,
    details: `${voucher.voucherNo}: refunded ${formatNPR(input.amountPaisa)} on ${enrollment.invoiceNo} to ${enrollment.student.name} by ${money.mode}`,
  });

  return { adjustment, voucher };
}
