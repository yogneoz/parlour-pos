"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { friendlyError } from "@/lib/errors";
import { checkboxField, requiredField, shortField, textField, type ActionState } from "@/lib/forms";
import { parsePercentToBp } from "@/lib/money";
import { createStaff, updateStaff } from "@/lib/staff-service";

export async function saveStaffAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireAdmin();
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
    const active = checkboxField(formData, "active");
    await prisma.$transaction((tx) =>
      id
        ? updateStaff(tx, { id, name, phone, commissionRateBp, active, userId: user.id })
        : createStaff(tx, { name, phone, commissionRateBp, active, userId: user.id }),
    );
  } catch (err) {
    return { error: friendlyError(err, "Could not save the staff member.") };
  }
  revalidatePath("/masters/staff");
  revalidatePath("/pos");
  revalidatePath("/appointments");
  revalidatePath("/");
  redirect("/masters/staff?saved=1");
}
