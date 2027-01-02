"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth/current-user";
import { parseAdDate } from "@/lib/dates";
import { friendlyError } from "@/lib/errors";
import { saveVatReturn, isBsMonthKey } from "@/lib/vat-return-service";
import { optionalField, textField, type ActionState } from "@/lib/forms";

export async function saveVatReturnAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("reports.vat");
  let periodKey = "";
  let markFiled = false;
  try {
    periodKey = textField(formData, "periodKey");
    if (!isBsMonthKey(periodKey)) throw new Error("Choose a valid BS month.");
    markFiled = textField(formData, "intent") === "filed";
    const acknowledgementNo = optionalField(formData, "acknowledgementNo", 60);
    const note = optionalField(formData, "note", 300);
    const filedOnRaw = textField(formData, "filedOn");
    let filedOnAd: Date | null = null;
    if (filedOnRaw) {
      try {
        filedOnAd = parseAdDate(filedOnRaw);
      } catch {
        throw new Error("Enter a valid filed date.");
      }
    }

    await prisma.$transaction(async (tx) => {
      await saveVatReturn(tx, {
        periodKey,
        markFiled,
        filedOnAd,
        acknowledgementNo,
        note,
        userId: user.id,
      });
    });
  } catch (err) {
    return { error: friendlyError(err) };
  }
  revalidatePath("/vat-returns");
  redirect(
    `/vat-returns?month=${encodeURIComponent(periodKey)}&${markFiled ? "filed=1" : "saved=1"}`,
  );
}
