"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth/current-user";
import { parseAdDate } from "@/lib/dates";
import { friendlyError } from "@/lib/errors";
import { recordSettlement } from "@/lib/settlement-service";
import { optionalField, paisaField, requiredField, textField, type ActionState } from "@/lib/forms";

export async function recordSettlementAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("finance.settlements");
  try {
    const provider = requiredField(formData, "provider", "Provider", 30);
    const sourceBankAccountId = requiredField(formData, "sourceBankAccountId", "QR settlement account");
    const collectionBsDate = requiredField(formData, "collectionBsDate", "Pending collection");
    const collectionProvider = optionalField(formData, "collectionProvider", 30);
    const bankAccountId = requiredField(formData, "bankAccountId", "Bank account");
    const grossPaisa = paisaField(formData, "gross", "Gross amount", {
      required: true,
      nonNegative: false,
    });
    const feePaisa = paisaField(formData, "fee", "Fee", { nonNegative: false });
    const reference = optionalField(formData, "reference", 80);
    const note = optionalField(formData, "note", 300);
    const adDateRaw = textField(formData, "adDate");
    let adDate: Date | undefined;
    if (adDateRaw) {
      try {
        adDate = parseAdDate(adDateRaw);
      } catch {
        throw new Error("Enter a valid settlement date.");
      }
    }

    await prisma.$transaction(async (tx) => {
      await recordSettlement(tx, {
        provider,
        adDate,
        sourceBankAccountId,
        collectionBsDate,
        collectionProvider,
        bankAccountId,
        grossPaisa,
        feePaisa,
        reference,
        note,
        userId: user.id,
      });
    });
  } catch (err) {
    return { error: friendlyError(err) };
  }
  revalidatePath("/settlements");
  redirect("/settlements?saved=1");
}
