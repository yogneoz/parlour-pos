"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth/current-user";
import { friendlyError } from "@/lib/errors";
import { optionalField, paisaField, requiredField, type ActionState } from "@/lib/forms";
import { payVendor } from "@/lib/purchases-service";

export async function payVendorAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("purchases.vendor_payments");
  let paymentNo = "";
  try {
    const vendorId = requiredField(formData, "vendorId", "Vendor");
    const amountPaisa = paisaField(formData, "amount", "Amount", { required: true });
    const mode = requiredField(formData, "mode", "Payment mode");
    if (mode !== "CASH" && mode !== "BANK") throw new Error("Choose Cash or Bank.");
    const bankAccountId =
      mode === "BANK" ? requiredField(formData, "bankAccountId", "Bank account") : null;
    const note = optionalField(formData, "note", 200);

    const result = await prisma.$transaction((tx) =>
      payVendor(tx, {
        vendorId,
        amountPaisa,
        mode,
        bankAccountId,
        note,
        userId: user.id,
      }),
    );
    paymentNo = result.payment.paymentNo;
  } catch (err) {
    return { error: friendlyError(err) };
  }
  revalidatePath("/vendor-payments");
  revalidatePath("/till");
  revalidatePath("/");
  redirect(`/vendor-payments?paid=${encodeURIComponent(paymentNo)}`);
}
