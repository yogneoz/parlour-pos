"use server";

import { existsSync, unlinkSync } from "node:fs";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth/current-user";
import { friendlyError } from "@/lib/errors";
import { refreshBsCalendarCache } from "@/lib/bs-calendar-server";
import type { ActionState } from "@/lib/forms";
import {
  backupPathFor,
  createBackup,
  createDailyBackup,
  restoreBackup,
  saveUploadedBackup,
  updateBackupConfig,
  validateBackup,
} from "@/lib/backup-service";

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export async function createBackupAction(
  _prev: ActionState,
  _formData: FormData,
): Promise<ActionState> {
  void _prev;
  void _formData;
  const user = await requirePermission("admin.settings");
  let name = "";
  try {
    const backup = await createBackup(user.id);
    name = backup.name;
  } catch (err) {
    return { error: friendlyError(err, "Could not create the backup.") };
  }
  revalidatePath("/settings");
  revalidatePath("/");
  redirect(`/settings?backed=${encodeURIComponent(name)}`);
}

export async function updateBackupConfigAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("admin.settings");
  try {
    const dailyEnabled = formData.get("dailyEnabled") === "on";
    const secondaryDir = String(formData.get("secondaryDir") ?? "");
    await updateBackupConfig({ dailyEnabled, secondaryDir, userId: user.id });
  } catch (err) {
    return { error: friendlyError(err, "Could not save the backup settings.") };
  }
  revalidatePath("/settings");
  revalidatePath("/");
  redirect("/settings?saved=backup");
}

export async function runDailyBackupAction(
  _prev: ActionState,
  _formData: FormData,
): Promise<ActionState> {
  void _prev;
  void _formData;
  const user = await requirePermission("admin.settings");
  let name = "";
  try {
    const result = await createDailyBackup(user.id);
    name = result.backup.name;
  } catch (err) {
    return { error: friendlyError(err, "Could not create the daily backup.") };
  }
  revalidatePath("/settings");
  revalidatePath("/");
  redirect(`/settings?daily=${encodeURIComponent(name)}`);
}

export async function restoreBackupAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requirePermission("admin.settings");
  let restored = "";
  try {
    const name = String(formData.get("name") ?? "").trim();
    if (!name) throw new Error("Choose a backup to restore.");
    const filePath = backupPathFor(name);
    if (!existsSync(filePath)) throw new Error("That backup file no longer exists.");
    const result = await restoreBackup(filePath);
    restored = result.restoredFrom;
    await refreshBsCalendarCache();
  } catch (err) {
    return { error: friendlyError(err, "Could not restore the database.") };
  }
  revalidatePath("/", "layout");
  redirect(`/settings?restored=${encodeURIComponent(restored)}`);
}

export async function uploadRestoreAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requirePermission("admin.settings");
  let restored = "";
  let savedPath: string | null = null;
  try {
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      throw new Error("Choose a .db backup file to upload.");
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new Error("Backup file is too large (max 50 MB).");
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    savedPath = saveUploadedBackup(bytes);
    const check = await validateBackup(savedPath);
    if (!check.ok) {
      try {
        unlinkSync(savedPath);
      } catch {
        // ignore cleanup failure
      }
      throw new Error(check.error);
    }
    const result = await restoreBackup(savedPath);
    restored = result.restoredFrom;
    await refreshBsCalendarCache();
  } catch (err) {
    return { error: friendlyError(err, "Could not restore the uploaded backup.") };
  }
  revalidatePath("/", "layout");
  redirect(`/settings?restored=${encodeURIComponent(restored)}`);
}
