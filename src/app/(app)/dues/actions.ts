"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth/current-user";
import { friendlyError } from "@/lib/errors";
import { optionalField, paisaField, requiredField, type ActionState } from "@/lib/forms";
import { collectCustomerDue } from "@/lib/dues-service";

export async function collectDueAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("sales.dues");
  let receiptNo = "";
  try {
    const customerId = requiredField(formData, "customerId", "Customer");
    const amountPaisa = paisaField(formData, "amount", "Amount", { required: true });
    const mode = requiredField(formData, "mode", "Payment mode");
    if (mode !== "CASH" && mode !== "BANK") throw new Error("Choose Cash or Bank.");
    const bankAccountId =
      mode === "BANK" ? requiredField(formData, "bankAccountId", "Bank account") : null;
    const note = optionalField(formData, "note", 200);

    const result = await prisma.$transaction((tx) =>
      collectCustomerDue(tx, {
        customerId,
        amountPaisa,
        mode,
        bankAccountId,
        note,
        userId: user.id,
      }),
    );
    receiptNo = result.receipt.receiptNo;
  } catch (err) {
    return { error: friendlyError(err) };
  }
  revalidatePath("/dues");
  revalidatePath("/till");
  revalidatePath("/");
  redirect(`/dues?collected=${encodeURIComponent(receiptNo)}`);
}
