"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth/current-user";
import { parseAdDate } from "@/lib/dates";
import { prisma } from "@/lib/db";
import { friendlyError } from "@/lib/errors";
import {
  optionalField,
  paisaField,
  requiredField,
  textField,
  type ActionState,
} from "@/lib/forms";
import {
  createPayrollRun,
  giveStaffAdvance,
  payStaff,
  repayStaffAdvance,
} from "@/lib/payroll-service";

function optionalDate(formData: FormData, key: string): Date | undefined {
  const raw = textField(formData, key);
  if (!raw) return undefined;
  try {
    return parseAdDate(raw);
  } catch {
    throw new Error("Enter a valid date.");
  }
}

function revalidatePayroll() {
  revalidatePath("/payroll", "layout");
  revalidatePath("/till");
  revalidatePath("/");
  revalidatePath("/reversals");
}

export async function createPayrollRunAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("payroll.runs");
  let runId = "";
  try {
    const periodYear = Number(requiredField(formData, "periodYear", "BS year"));
    const periodMonth = Number(requiredField(formData, "periodMonth", "BS month"));
    if (!Number.isInteger(periodYear) || !Number.isInteger(periodMonth)) {
      throw new Error("Choose a valid payroll month.");
    }
    const adDate = optionalDate(formData, "adDate");
    const note = optionalField(formData, "note", 200);
    const staffIds = formData.getAll("staffId").map((v) => String(v));
    if (staffIds.length === 0) throw new Error("There are no staff lines to post.");
    const lines = staffIds.map((staffId) => ({
      staffId,
      basicSalaryPaisa: paisaField(formData, `basic_${staffId}`, "Basic salary"),
      allowancePaisa: paisaField(formData, `allowance_${staffId}`, "Allowance"),
      advanceRecoveryPaisa: paisaField(formData, `recovery_${staffId}`, "Advance recovery"),
      tdsPaisa: paisaField(formData, `tds_${staffId}`, "TDS"),
    }));
    const result = await prisma.$transaction((tx) =>
      createPayrollRun(tx, { periodYear, periodMonth, adDate, lines, note, userId: user.id }),
    );
    runId = result.run.id;
  } catch (err) {
    return { error: friendlyError(err, "Could not post the payroll.") };
  }
  revalidatePayroll();
  redirect(`/payroll/${runId}?saved=1`);
}

export async function payStaffAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("payroll.payments");
  let paymentNo = "";
  try {
    const staffId = requiredField(formData, "staffId", "Staff member");
    const salaryPaisa = paisaField(formData, "salary", "Salary payment");
    const commissionPaisa = paisaField(formData, "commission", "Commission payment");
    const mode = requiredField(formData, "mode", "Payment mode");
    const bankAccountId = mode === "BANK" ? requiredField(formData, "bankAccountId", "Bank account") : null;
    if (mode !== "CASH" && mode !== "BANK") throw new Error("Choose Cash or Bank.");
    const note = optionalField(formData, "note", 200);
    const result = await prisma.$transaction((tx) =>
      payStaff(tx, {
        staffId,
        salaryPaisa,
        commissionPaisa,
        mode,
        bankAccountId,
        note,
        userId: user.id,
      }),
    );
    paymentNo = result.payment.paymentNo;
  } catch (err) {
    return { error: friendlyError(err, "Could not save the staff payment.") };
  }
  revalidatePayroll();
  redirect(`/payroll/payments?paid=${encodeURIComponent(paymentNo)}`);
}

export async function giveAdvanceAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("payroll.advances");
  let advanceNo = "";
  try {
    const staffId = requiredField(formData, "staffId", "Staff member");
    const amountPaisa = paisaField(formData, "amount", "Advance amount", { required: true });
    const mode = requiredField(formData, "mode", "Payment mode");
    if (mode !== "CASH" && mode !== "BANK") throw new Error("Choose Cash or Bank.");
    const bankAccountId = mode === "BANK" ? requiredField(formData, "bankAccountId", "Bank account") : null;
    const note = optionalField(formData, "note", 200);
    const result = await prisma.$transaction((tx) =>
      giveStaffAdvance(tx, { staffId, amountPaisa, mode, bankAccountId, note, userId: user.id }),
    );
    advanceNo = result.advance.advanceNo;
  } catch (err) {
    return { error: friendlyError(err, "Could not save the staff advance.") };
  }
  revalidatePayroll();
  redirect(`/payroll/advances?given=${encodeURIComponent(advanceNo)}`);
}

export async function repayAdvanceAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("payroll.advances");
  let receiptNo = "";
  try {
    const staffId = requiredField(formData, "staffId", "Staff member");
    const amountPaisa = paisaField(formData, "amount", "Repayment amount", { required: true });
    const mode = requiredField(formData, "mode", "Payment mode");
    if (mode !== "CASH" && mode !== "BANK") throw new Error("Choose Cash or Bank.");
    const bankAccountId = mode === "BANK" ? requiredField(formData, "bankAccountId", "Bank account") : null;
    const note = optionalField(formData, "note", 200);
    const result = await prisma.$transaction((tx) =>
      repayStaffAdvance(tx, { staffId, amountPaisa, mode, bankAccountId, note, userId: user.id }),
    );
    receiptNo = result.repayment.receiptNo;
  } catch (err) {
    return { error: friendlyError(err, "Could not save the advance repayment.") };
  }
  revalidatePayroll();
  redirect(`/payroll/advances?repaid=${encodeURIComponent(receiptNo)}`);
}
