"use server";

import { revalidatePath } from "next/cache";
import { requirePermission } from "@/lib/auth/current-user";
import { friendlyError } from "@/lib/errors";
import { ROLE_LABELS } from "@/lib/permissions";
import { setRolePermissions } from "@/lib/permission-service";

export async function saveRolePermissionsAction(input: unknown) {
  const user = await requirePermission("admin.roles");
  try {
    const result = await setRolePermissions(input, user.id);
    revalidatePath("/", "layout");
    revalidatePath("/settings/roles");
    const changed = result.changedRoles
      .map((role) => ROLE_LABELS[role as keyof typeof ROLE_LABELS])
      .join(", ");
    return {
      ok: true as const,
      message: changed ? `Permissions saved for ${changed}.` : "No permission changes to save.",
      matrix: result.matrix,
    };
  } catch (err) {
    return { ok: false as const, error: friendlyError(err, "Could not save permissions.") };
  }
}
