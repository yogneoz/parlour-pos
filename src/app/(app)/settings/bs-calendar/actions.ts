"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { friendlyError } from "@/lib/errors";
import { textField } from "@/lib/forms";
import {
  BS_CALENDAR_IMPORT_MAX_BYTES,
  addSingleBsYear,
  applyBsCalendarDrafts,
  checkOnlineCalendarUpdate,
  editBsCalendarYear,
  parseDraftPayload,
  previewImportedCalendar,
  type BsCalendarActionState,
  type BsCalendarSource,
} from "@/lib/bs-calendar-service";
import { refreshBsCalendarCache } from "@/lib/bs-calendar-server";

function monthInputs(formData: FormData): string[] {
  return Array.from({ length: 12 }, (_, i) => textField(formData, `m${i + 1}`));
}

export async function addBsYearAction(
  _prev: BsCalendarActionState,
  formData: FormData,
): Promise<BsCalendarActionState> {
  const user = await requirePermission("admin.bs_calendar");
  let addedYear = 0;
  try {
    const draft = {
      year: textField(formData, "yearBs"),
      startAd: textField(formData, "startAd"),
      months: monthInputs(formData),
    };
    addedYear = await prisma.$transaction((tx) =>
      addSingleBsYear(tx, { draft, source: "manual", userId: user.id }),
    );
  } catch (err) {
    return { error: friendlyError(err, "Could not save the BS year.") };
  }
  await refreshBsCalendarCache();
  revalidatePath("/settings/bs-calendar");
  redirect(`/settings/bs-calendar?added=${addedYear}`);
}

export async function editBsYearAction(
  _prev: BsCalendarActionState,
  formData: FormData,
): Promise<BsCalendarActionState> {
  const user = await requirePermission("admin.bs_calendar");
  let editedYear = 0;
  try {
    const draft = {
      year: textField(formData, "yearBs"),
      startAd: textField(formData, "startAd"),
      months: monthInputs(formData),
    };
    editedYear = await prisma.$transaction((tx) =>
      editBsCalendarYear(tx, { draft, userId: user.id }),
    );
  } catch (err) {
    return { error: friendlyError(err, "Could not save the BS year changes.") };
  }
  await refreshBsCalendarCache();
  revalidatePath("/settings/bs-calendar");
  redirect(`/settings/bs-calendar?edited=${editedYear}`);
}

export async function checkCalendarUpdateAction(): Promise<BsCalendarActionState> {
  await requirePermission("admin.bs_calendar");
  try {
    const preview = await checkOnlineCalendarUpdate();
    if (preview.drafts.length === 0) {
      return { info: "No new BS year found. The calendar is up to date." };
    }
    return {
      info:
        preview.skippedYears.length > 0
          ? `Skipped BS ${preview.skippedYears.join(", ")} because they are already in the calendar.`
          : undefined,
      preview,
    };
  } catch (err) {
    return { error: friendlyError(err, "Could not check for a calendar update.") };
  }
}

export async function previewImportAction(
  _prev: BsCalendarActionState,
  formData: FormData,
): Promise<BsCalendarActionState> {
  await requirePermission("admin.bs_calendar");
  try {
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      throw new Error("Choose a .csv or .json calendar file.");
    }
    if (file.size > BS_CALENDAR_IMPORT_MAX_BYTES) {
      throw new Error("The file is too large (max 100 KB).");
    }
    const text = await file.text();
    const preview = previewImportedCalendar(text, file.name || "calendar.csv");
    return {
      info:
        preview.skippedYears.length > 0
          ? `Skipped BS ${preview.skippedYears.join(", ")} because they are already in the calendar.`
          : undefined,
      preview,
    };
  } catch (err) {
    return { error: friendlyError(err, "Could not read the calendar file.") };
  }
}

export async function applyCalendarPreviewAction(
  _prev: BsCalendarActionState,
  formData: FormData,
): Promise<BsCalendarActionState> {
  const user = await requirePermission("admin.bs_calendar");
  const source = textField(formData, "source");
  if (source !== "import" && source !== "online") {
    return { error: "Choose where the calendar data came from." };
  }
  let added: number[] = [];
  try {
    const payload = textField(formData, "payload");
    const drafts = parseDraftPayload(payload);
    const result = await prisma.$transaction((tx) =>
      applyBsCalendarDrafts(tx, { drafts, source: source as BsCalendarSource, userId: user.id }),
    );
    added = result.addedYears;
    if (added.length === 0) throw new Error("Those BS years are already in the calendar.");
  } catch (err) {
    return { error: friendlyError(err, "Could not save the BS years.") };
  }
  await refreshBsCalendarCache();
  revalidatePath("/settings/bs-calendar");
  if (source === "online") redirect(`/settings/bs-calendar?online=${added.join(",")}`);
  redirect(`/settings/bs-calendar?imported=${added.join(",")}`);
}
