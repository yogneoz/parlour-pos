"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/current-user";
import { refreshOwnSessionCookie } from "@/lib/auth/session-server";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/accounting/post";
import { friendlyError } from "@/lib/errors";
import { textField, type ActionState } from "@/lib/forms";
import { changeOwnPin, setOwnPassword } from "@/lib/security-service";

export async function changeMyPinAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  try {
    await prisma.$transaction((tx) =>
      changeOwnPin(tx, {
        userId: user.id,
        currentPin: textField(formData, "currentPin"),
        newPin: textField(formData, "newPin"),
        confirmPin: textField(formData, "confirmPin"),
      }),
    );
    await refreshOwnSessionCookie(user.id);
  } catch (err) {
    return { error: friendlyError(err, "Could not change your PIN.") };
  }
  revalidatePath("/account");
  redirect("/account?saved=pin");
}

export async function setMyPasswordAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  try {
    await prisma.$transaction((tx) =>
      setOwnPassword(tx, {
        userId: user.id,
        currentPin: textField(formData, "currentPin"),
        // Passwords are read raw: leading or trailing spaces are part of the password.
        newPassword: String(formData.get("newPassword") ?? ""),
        confirmPassword: String(formData.get("confirmPassword") ?? ""),
      }),
    );
    await refreshOwnSessionCookie(user.id);
  } catch (err) {
    return { error: friendlyError(err, "Could not save your password.") };
  }
  revalidatePath("/account");
  redirect("/account?saved=password");
}

export async function removeMyPasskeyAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const id = textField(formData, "passkeyId");
  const row = await prisma.passkeyCredential.findUnique({ where: { id } });
  if (!row || row.userId !== user.id) redirect("/account?error=passkey");
  await prisma.$transaction(async (tx) => {
    await tx.passkeyCredential.delete({ where: { id: row.id } });
    await audit(tx, {
      userId: user.id,
      action: "PASSKEY_REMOVE",
      entity: "PasskeyCredential",
      entityId: row.id,
      details: `${user.username} removed passkey "${row.label || "Passkey"}"`,
    });
  });
  revalidatePath("/account");
  redirect("/account?saved=passkey-removed");
}
