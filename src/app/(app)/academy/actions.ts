"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth/current-user";
import { parseAdDate } from "@/lib/dates";
import { prisma } from "@/lib/db";
import { friendlyError } from "@/lib/errors";
import {
  checkboxField,
  optionalField,
  paisaField,
  requiredField,
  shortField,
  textField,
  type ActionState,
} from "@/lib/forms";
import {
  applyStudentAdvance,
  collectStudentFee,
  createBatch,
  createCourse,
  createEnrollment,
  createStudent,
  refundStudentFee,
  updateBatch,
  updateCourse,
  updateEnrollmentStatus,
  updateStudent,
  waiveStudentFee,
} from "@/lib/academy-service";

function optionalDate(formData: FormData, key: string, label: string): Date | null {
  const raw = textField(formData, key);
  if (!raw) return null;
  try {
    return parseAdDate(raw);
  } catch {
    throw new Error(`${label} is not a valid date.`);
  }
}

function optionalInt(formData: FormData, key: string, label: string): number | null {
  const raw = textField(formData, key);
  if (!raw) return null;
  if (!/^\d+$/.test(raw)) throw new Error(`${label} must be a whole number.`);
  return Number(raw);
}

function revalidateAcademy() {
  revalidatePath("/academy", "layout");
  revalidatePath("/till");
  revalidatePath("/");
  revalidatePath("/reversals");
}

export async function saveCourseAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("academy.courses");
  try {
    const id = textField(formData, "id");
    const code = requiredField(formData, "code", "Course code", 30);
    const name = requiredField(formData, "name", "Course name", 100);
    const durationText = shortField(formData, "duration", "Duration", 50);
    const defaultFeePaisa = paisaField(formData, "defaultFee", "Default fee");
    const description = optionalField(formData, "description", 300);
    const active = checkboxField(formData, "active");
    await prisma.$transaction((tx) =>
      id
        ? updateCourse(tx, { id, code, name, durationText, defaultFeePaisa, description, active, userId: user.id })
        : createCourse(tx, { code, name, durationText, defaultFeePaisa, description, active, userId: user.id }),
    );
  } catch (err) {
    return { error: friendlyError(err, "Could not save the course.") };
  }
  revalidateAcademy();
  redirect("/academy/courses?saved=course");
}

export async function saveBatchAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("academy.courses");
  try {
    const id = textField(formData, "id");
    const courseId = requiredField(formData, "courseId", "Course");
    const name = requiredField(formData, "name", "Batch name", 100);
    const startAdDate = optionalDate(formData, "startDate", "Start date");
    const endAdDate = optionalDate(formData, "endDate", "End date");
    const schedule = shortField(formData, "schedule", "Schedule", 100);
    const instructorStaffId = textField(formData, "instructorStaffId") || null;
    const capacity = optionalInt(formData, "capacity", "Capacity");
    const status = requiredField(formData, "status", "Status");
    const notes = optionalField(formData, "notes", 300);
    await prisma.$transaction((tx) =>
      id
        ? updateBatch(tx, {
            id,
            courseId,
            name,
            startAdDate,
            endAdDate,
            schedule,
            instructorStaffId,
            capacity,
            status,
            notes,
            userId: user.id,
          })
        : createBatch(tx, {
            courseId,
            name,
            startAdDate,
            endAdDate,
            schedule,
            instructorStaffId,
            capacity,
            status,
            notes,
            userId: user.id,
          }),
    );
  } catch (err) {
    return { error: friendlyError(err, "Could not save the batch.") };
  }
  revalidateAcademy();
  redirect("/academy/courses?saved=batch");
}

export async function saveStudentAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("academy.students");
  try {
    const id = textField(formData, "id");
    const name = requiredField(formData, "name", "Student name", 100);
    const phone = shortField(formData, "phone", "Phone", 30);
    const guardianName = shortField(formData, "guardianName", "Guardian name", 100);
    const guardianPhone = shortField(formData, "guardianPhone", "Guardian phone", 30);
    const address = shortField(formData, "address", "Address", 200);
    const admissionAdDate = optionalDate(formData, "admissionDate", "Admission date");
    const status = textField(formData, "status") || "ACTIVE";
    const notes = optionalField(formData, "notes", 500);
    await prisma.$transaction((tx) =>
      id
        ? updateStudent(tx, {
            id,
            name,
            phone,
            guardianName,
            guardianPhone,
            address,
            admissionAdDate,
            status,
            notes,
            userId: user.id,
          })
        : createStudent(tx, {
            name,
            phone,
            guardianName,
            guardianPhone,
            address,
            admissionAdDate,
            status,
            notes,
            userId: user.id,
          }),
    );
  } catch (err) {
    return { error: friendlyError(err, "Could not save the student.") };
  }
  revalidateAcademy();
  redirect("/academy/students?saved=1");
}

export async function enrollStudentAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("academy.students");
  let studentId = "";
  let invoiceNo = "";
  try {
    studentId = requiredField(formData, "studentId", "Student");
    const batchId = requiredField(formData, "batchId", "Batch");
    const grossFeePaisa = paisaField(formData, "grossFee", "Course fee", { required: true });
    const discountPaisa = paisaField(formData, "discount", "Discount");
    const dueAdDate = optionalDate(formData, "dueDate", "Due date");
    const adDate = optionalDate(formData, "enrolledDate", "Enrolled date") ?? undefined;
    const notes = optionalField(formData, "notes", 300);
    const result = await prisma.$transaction((tx) =>
      createEnrollment(tx, {
        studentId,
        batchId,
        grossFeePaisa,
        discountPaisa,
        dueAdDate,
        adDate,
        notes,
        userId: user.id,
      }),
    );
    invoiceNo = result.enrollment.invoiceNo;
  } catch (err) {
    return { error: friendlyError(err, "Could not save the admission.") };
  }
  revalidateAcademy();
  redirect(`/academy/students/${studentId}?enrolled=${encodeURIComponent(invoiceNo)}`);
}

export async function updateEnrollmentStatusAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("academy.students");
  let studentId = "";
  try {
    studentId = requiredField(formData, "studentId", "Student");
    const enrollmentId = requiredField(formData, "enrollmentId", "Enrollment");
    const status = requiredField(formData, "status", "Status");
    await prisma.$transaction((tx) =>
      updateEnrollmentStatus(tx, { enrollmentId, status, userId: user.id }),
    );
  } catch (err) {
    return { error: friendlyError(err, "Could not update the enrollment status.") };
  }
  revalidateAcademy();
  redirect(`/academy/students/${studentId}?updated=status`);
}

export async function collectFeeAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("academy.fees");
  let receiptNo = "";
  let studentId = "";
  try {
    studentId = requiredField(formData, "studentId", "Student");
    const enrollmentId = textField(formData, "enrollmentId") || null;
    const amountPaisa = paisaField(formData, "amount", "Amount", { required: true });
    const mode = requiredField(formData, "mode", "Payment mode");
    if (mode !== "CASH" && mode !== "BANK") throw new Error("Choose Cash or Bank.");
    const bankAccountId = mode === "BANK" ? requiredField(formData, "bankAccountId", "Bank account") : null;
    const note = optionalField(formData, "note", 200);
    const result = await prisma.$transaction((tx) =>
      collectStudentFee(tx, {
        studentId,
        enrollmentId,
        amountPaisa,
        mode,
        bankAccountId,
        note,
        userId: user.id,
      }),
    );
    receiptNo = result.receipt.receiptNo;
  } catch (err) {
    return { error: friendlyError(err, "Could not save the fee receipt.") };
  }
  revalidateAcademy();
  redirect(`/academy/fees?collected=${encodeURIComponent(receiptNo)}&student=${encodeURIComponent(studentId)}`);
}

export async function applyAdvanceAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("academy.fee_adjustments");
  let studentId = "";
  try {
    studentId = requiredField(formData, "studentId", "Student");
    const enrollmentId = requiredField(formData, "enrollmentId", "Enrollment");
    const amountPaisa = paisaField(formData, "amount", "Amount", { required: true });
    const note = optionalField(formData, "note", 200);
    await prisma.$transaction((tx) =>
      applyStudentAdvance(tx, { studentId, enrollmentId, amountPaisa, note, userId: user.id }),
    );
  } catch (err) {
    return { error: friendlyError(err, "Could not apply the advance.") };
  }
  revalidateAcademy();
  redirect(`/academy/fees?student=${encodeURIComponent(studentId)}&done=advance`);
}

export async function waiveFeeAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("academy.fee_adjustments");
  let studentId = "";
  try {
    const enrollmentId = requiredField(formData, "enrollmentId", "Enrollment");
    const amountPaisa = paisaField(formData, "amount", "Waiver amount", { required: true });
    const note = optionalField(formData, "note", 200);
    const result = await prisma.$transaction((tx) =>
      waiveStudentFee(tx, { enrollmentId, amountPaisa, note, userId: user.id }),
    );
    studentId = result.adjustment.studentId;
  } catch (err) {
    return { error: friendlyError(err, "Could not save the fee waiver.") };
  }
  revalidateAcademy();
  redirect(`/academy/fees?student=${encodeURIComponent(studentId)}&done=waiver`);
}

export async function refundFeeAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("academy.fee_adjustments");
  let studentId = "";
  try {
    const enrollmentId = requiredField(formData, "enrollmentId", "Enrollment");
    const amountPaisa = paisaField(formData, "amount", "Refund amount", { required: true });
    const mode = requiredField(formData, "mode", "Refund mode");
    if (mode !== "CASH" && mode !== "BANK") throw new Error("Choose Cash or Bank.");
    const bankAccountId = mode === "BANK" ? requiredField(formData, "bankAccountId", "Bank account") : null;
    const note = optionalField(formData, "note", 200);
    const result = await prisma.$transaction((tx) =>
      refundStudentFee(tx, { enrollmentId, amountPaisa, mode, bankAccountId, note, userId: user.id }),
    );
    studentId = result.adjustment.studentId;
  } catch (err) {
    return { error: friendlyError(err, "Could not save the refund.") };
  }
  revalidateAcademy();
  redirect(`/academy/fees?student=${encodeURIComponent(studentId)}&done=refund`);
}
