"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth/current-user";
import { friendlyError } from "@/lib/errors";
import { requiredField, type ActionState } from "@/lib/forms";
import { setUserPermissions } from "@/lib/permission-service";

export async function saveUserPermissionsAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const actor = await requirePermission("admin.users");
  let userId = "";
  try {
    userId = requiredField(formData, "userId", "User");
    const permissions = formData.getAll("permission").map((value) => String(value));
    await setUserPermissions({ userId, permissions }, actor.id);
  } catch (err) {
    return { error: friendlyError(err, "Could not save user permissions.") };
  }
  revalidatePath("/", "layout");
  revalidatePath(`/settings/users/${userId}`);
  redirect(`/settings/users/${userId}?saved=1`);
}
