"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAnyPermission, requirePermission } from "@/lib/auth/current-user";
import { SETTINGS_AREA_PERMISSIONS } from "@/lib/permissions";
import { refreshOwnSessionCookie } from "@/lib/auth/session-server";
import { prisma } from "@/lib/db";
import { friendlyError } from "@/lib/errors";
import { requiredField, textField, type ActionState } from "@/lib/forms";
import {
  changeOwnPin,
  createUser,
  resetUserPin,
  setUserActive,
  setUserRole,
} from "@/lib/security-service";

export async function changeOwnPinAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireAnyPermission(SETTINGS_AREA_PERMISSIONS);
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
  revalidatePath("/settings");
  redirect("/settings?saved=pin");
}

export async function createUserAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("admin.users");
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
  const user = await requirePermission("admin.users");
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

export async function setUserRoleAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("admin.users");
  let username = "";
  let returnTo = "/settings";
  try {
    const userId = requiredField(formData, "userId", "User");
    if (textField(formData, "returnTo") === "/settings/roles") returnTo = "/settings/roles";
    username = await prisma.$transaction((tx) =>
      setUserRole(tx, {
        userId,
        role: textField(formData, "role"),
        actorId: user.id,
      }),
    );
  } catch (err) {
    return { error: friendlyError(err, "Could not change the role.") };
  }
  revalidatePath("/", "layout");
  redirect(`${returnTo}?saved=role&u=${encodeURIComponent(username)}`);
}

export async function resetUserPinAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("admin.users");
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
