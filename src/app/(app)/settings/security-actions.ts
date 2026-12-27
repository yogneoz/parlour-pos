"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { friendlyError } from "@/lib/errors";
import { requiredField, shortField, textField, type ActionState } from "@/lib/forms";
import {
  changeOwnPin,
  createUser,
  resetUserPin,
  setUserActive,
  updateShopProfile,
} from "@/lib/security-service";

export async function updateShopProfileAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireAdmin();
  try {
    const name = requiredField(formData, "name", "Shop name", 120);
    const address = shortField(formData, "address", "Address", 200);
    const phone = shortField(formData, "phone", "Phone", 30);
    const panNo = shortField(formData, "panNo", "PAN No.", 30);
    const vatNo = shortField(formData, "vatNo", "VAT No.", 30);
    const vatEnabled = formData.get("vatEnabled") === "on";
    const rateRaw = textField(formData, "vatRatePercent");
    const vatRatePercent = rateRaw === "" ? 13 : Number(rateRaw);
    if (!Number.isInteger(vatRatePercent)) {
      throw new Error("VAT rate must be a whole number between 1 and 100.");
    }
    await prisma.$transaction((tx) =>
      updateShopProfile(tx, {
        name,
        address,
        phone,
        panNo,
        vatNo,
        vatEnabled,
        vatRatePercent,
        actorId: user.id,
      }),
    );
  } catch (err) {
    return { error: friendlyError(err, "Could not save the shop profile.") };
  }
  revalidatePath("/", "layout");
  redirect("/settings?saved=profile");
}

export async function changeOwnPinAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireAdmin();
  try {
    await prisma.$transaction((tx) =>
      changeOwnPin(tx, {
        userId: user.id,
        currentPin: textField(formData, "currentPin"),
        newPin: textField(formData, "newPin"),
        confirmPin: textField(formData, "confirmPin"),
      }),
    );
  } catch (err) {
    return { error: friendlyError(err, "Could not change your PIN.") };
  }
  revalidatePath("/settings");
  redirect("/settings?saved=pin");
}

export async function createUserAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireAdmin();
  let username = "";
  try {
    const created = await prisma.$transaction((tx) =>
      createUser(tx, {
        username: textField(formData, "username"),
        name: textField(formData, "name"),
        role: textField(formData, "role"),
        pin: textField(formData, "pin"),
        confirmPin: textField(formData, "confirmPin"),
        actorId: user.id,
      }),
    );
    username = created.username;
  } catch (err) {
    return { error: friendlyError(err, "Could not add the user.") };
  }
  revalidatePath("/", "layout");
  redirect(`/settings?saved=user&u=${encodeURIComponent(username)}`);
}

export async function setUserActiveAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireAdmin();
  let username = "";
  let active = false;
  try {
    const userId = requiredField(formData, "userId", "User");
    active = textField(formData, "active") === "1";
    username = await prisma.$transaction((tx) =>
      setUserActive(tx, { userId, active, actorId: user.id }),
    );
  } catch (err) {
    return { error: friendlyError(err, "Could not update this user.") };
  }
  revalidatePath("/", "layout");
  redirect(`/settings?saved=${active ? "enabled" : "disabled"}&u=${encodeURIComponent(username)}`);
}

export async function resetUserPinAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireAdmin();
  let username = "";
  try {
    const userId = requiredField(formData, "userId", "User");
    username = await prisma.$transaction((tx) =>
      resetUserPin(tx, {
        userId,
        pin: textField(formData, "pin"),
        confirmPin: textField(formData, "confirmPin"),
        actorId: user.id,
      }),
    );
  } catch (err) {
    return { error: friendlyError(err, "Could not reset the PIN.") };
  }
  revalidatePath("/settings");
  redirect(`/settings?saved=resetpin&u=${encodeURIComponent(username)}`);
}
