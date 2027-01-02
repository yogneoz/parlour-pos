"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth/current-user";
import { friendlyError } from "@/lib/errors";
import { optionalField, paisaField, requiredField, textField, type ActionState } from "@/lib/forms";
import { topUpWallet } from "@/lib/wallet-service";

export async function topUpWalletAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("sales.wallet");
  try {
    const customerId = requiredField(formData, "customerId", "Customer");
    const amountPaisa = paisaField(formData, "amount", "Top-up amount", {
      required: true,
      nonNegative: true,
    });
    const mode = textField(formData, "mode");
    if (mode !== "CASH" && mode !== "BANK") throw new Error("Choose Cash or Bank for the top-up.");
    const bankAccountId = mode === "BANK" ? requiredField(formData, "bankAccountId", "Bank account") : null;
    const note = optionalField(formData, "note", 300);
    await prisma.$transaction((tx) =>
      topUpWallet(tx, { customerId, amountPaisa, mode, bankAccountId, note, userId: user.id }),
    );
  } catch (err) {
    return { error: friendlyError(err, "Could not top up the wallet.") };
  }
  revalidatePath("/wallet");
  revalidatePath("/dues");
  revalidatePath("/till");
  revalidatePath("/pos");
  revalidatePath("/");
  redirect("/wallet?saved=1");
}
