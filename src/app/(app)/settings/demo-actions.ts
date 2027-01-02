"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth/current-user";
import { createBackup } from "@/lib/backup-service";
import { prisma } from "@/lib/db";
import { clearPracticeData, resetDemoData } from "@/lib/demo-data";
import { friendlyError } from "@/lib/errors";
import type { ActionState } from "@/lib/forms";

export async function resetDemoDataAction(
  _prev: ActionState,
  _formData: FormData,
): Promise<ActionState> {
  void _prev;
  void _formData;
  const user = await requirePermission("admin.settings");
  let backupName = "";
  try {
    const backup = await createBackup(user.id);
    backupName = backup.name;
    await prisma.$transaction(
      (tx) => resetDemoData(tx, { userId: user.id, backupName }),
      { timeout: 60_000 },
    );
  } catch (err) {
    return { error: friendlyError(err, "Could not reset the practice data.") };
  }
  revalidatePath("/", "layout");
  redirect(`/settings?saved=demo-reset&backup=${encodeURIComponent(backupName)}`);
}

export async function clearDemoDataAction(
  _prev: ActionState,
  _formData: FormData,
): Promise<ActionState> {
  void _prev;
  void _formData;
  const user = await requirePermission("admin.settings");
  let backupName = "";
  try {
    const backup = await createBackup(user.id);
    backupName = backup.name;
    await prisma.$transaction(
      (tx) => clearPracticeData(tx, { userId: user.id, backupName }),
      { timeout: 60_000 },
    );
  } catch (err) {
    return { error: friendlyError(err, "Could not clear the practice data.") };
  }
  revalidatePath("/", "layout");
  redirect(`/settings?saved=demo-clear&backup=${encodeURIComponent(backupName)}`);
}
