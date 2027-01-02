"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { nepalToday, parseAdDate } from "@/lib/dates";
import { friendlyError } from "@/lib/errors";
import { optionalField, requiredField, textField, type ActionState } from "@/lib/forms";
import { reversePostedVoucher } from "@/lib/reversal-service";

export async function reverseVoucherAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("finance.reversals");
  let reversalId = "";
  try {
    const voucherId = requiredField(formData, "voucherId", "Voucher");
    const reason = optionalField(formData, "reason", 200);
    const dateText = textField(formData, "adDate");
    let adDate = nepalToday();
    if (dateText) {
      try {
        adDate = parseAdDate(dateText);
      } catch {
        throw new Error("Enter a valid reversal date (YYYY-MM-DD).");
      }
    }
    const result = await prisma.$transaction((tx) =>
      reversePostedVoucher(tx, { voucherId, userId: user.id, adDate, reason }),
    );
    reversalId = result.reversal.id;
  } catch (err) {
    return { error: friendlyError(err, "Could not reverse this voucher.") };
  }
  revalidatePath("/", "layout");
  redirect(`/reversals/${reversalId}?done=1`);
}
