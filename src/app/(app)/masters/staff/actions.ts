"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth/current-user";
import { parseAdDate } from "@/lib/dates";
import { prisma } from "@/lib/db";
import { friendlyError } from "@/lib/errors";
import { checkboxField, paisaField, requiredField, shortField, textField, type ActionState } from "@/lib/forms";
import { parsePercentToBp } from "@/lib/money";
import { createStaff, updateStaff, type StaffPayType } from "@/lib/staff-service";

function optionalDate(formData: FormData, key: string, label: string): Date | null {
  const raw = textField(formData, key);
  if (!raw) return null;
  try {
    return parseAdDate(raw);
  } catch {
    throw new Error(`${label} is not a valid date.`);
  }
}

export async function saveStaffAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("staff.manage");
  try {
    const id = textField(formData, "id");
    const name = requiredField(formData, "name", "Staff name", 80);
    const phone = shortField(formData, "phone", "Phone", 30);
    let commissionRateBp = 0;
    const rateRaw = textField(formData, "commissionRate");
    if (rateRaw) {
      try {
        commissionRateBp = parsePercentToBp(rateRaw);
      } catch (err) {
        throw new Error(err instanceof Error ? err.message : "Enter a valid commission percentage.");
      }
    }
    const payTypeRaw = textField(formData, "payType") || "COMMISSION";
    if (payTypeRaw !== "COMMISSION" && payTypeRaw !== "SALARY" && payTypeRaw !== "SALARY_COMMISSION") {
      throw new Error("Choose a valid pay type.");
    }
    const payType = payTypeRaw as StaffPayType;
    const monthlySalaryPaisa =
      payType === "COMMISSION"
        ? 0
        : paisaField(formData, "monthlySalary", "Monthly salary", { required: true });
    const payDayRaw = textField(formData, "payDay");
    const payDay = payDayRaw ? Number(payDayRaw) : 1;
    if (!Number.isInteger(payDay)) throw new Error("Pay day must be a whole number from 1 to 31.");
    const joinAdDate = optionalDate(formData, "joinDate", "Join date");
    const salaryEffectiveFrom = optionalDate(formData, "salaryEffectiveFrom", "Salary effective from");
    const active = checkboxField(formData, "active");
    await prisma.$transaction((tx) =>
      id
        ? updateStaff(tx, {
            id,
            name,
            phone,
            commissionRateBp,
            payType,
            monthlySalaryPaisa,
            payDay,
            joinAdDate,
            salaryEffectiveFrom,
            active,
            userId: user.id,
          })
        : createStaff(tx, {
            name,
            phone,
            commissionRateBp,
            payType,
            monthlySalaryPaisa,
            payDay,
            joinAdDate,
            salaryEffectiveFrom,
            active,
            userId: user.id,
          }),
    );
  } catch (err) {
    return { error: friendlyError(err, "Could not save the staff member.") };
  }
  revalidatePath("/masters/staff");
  revalidatePath("/payroll");
  revalidatePath("/payroll/new");
  revalidatePath("/payroll/payments");
  revalidatePath("/payroll/advances");
  revalidatePath("/pos");
  revalidatePath("/appointments");
  revalidatePath("/");
  redirect("/masters/staff?saved=1");
}
