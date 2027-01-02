"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { friendlyError } from "@/lib/errors";
import { textField, type ActionState } from "@/lib/forms";
import {
  createFiscalYear,
  deleteFiscalYear,
  updateFiscalYear,
} from "@/lib/fiscal-year-service";

function revalidateFiscalYearPages() {
  revalidatePath("/", "layout");
  revalidatePath("/settings/fiscal-years");
  revalidatePath("/settings/year-end");
}

export async function createFiscalYearAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("admin.fiscal_years");
  let name = "";
  try {
    name = textField(formData, "name");
    const startBsDate = textField(formData, "startBsDate");
    const endBsDate = textField(formData, "endBsDate");
    await prisma.$transaction((tx) =>
      createFiscalYear(tx, { name, startBsDate, endBsDate, userId: user.id }),
    );
  } catch (err) {
    return { error: friendlyError(err, "Could not create the fiscal year.") };
  }
  revalidateFiscalYearPages();
  redirect(`/settings/fiscal-years?created=${encodeURIComponent(name)}`);
}

export async function updateFiscalYearAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("admin.fiscal_years");
  let name = "";
  try {
    const id = textField(formData, "id");
    name = textField(formData, "name");
    const startBsDate = textField(formData, "startBsDate");
    const endBsDate = textField(formData, "endBsDate");
    const row = await prisma.$transaction((tx) =>
      updateFiscalYear(tx, { id, name, startBsDate, endBsDate, userId: user.id }),
    );
    name = row.name;
  } catch (err) {
    return { error: friendlyError(err, "Could not update the fiscal year.") };
  }
  revalidateFiscalYearPages();
  redirect(`/settings/fiscal-years?updated=${encodeURIComponent(name)}`);
}

export async function deleteFiscalYearAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("admin.fiscal_years");
  let deletedName = "";
  try {
    const id = textField(formData, "id");
    const row = await prisma.$transaction((tx) =>
      deleteFiscalYear(tx, { id, userId: user.id }),
    );
    deletedName = row.name;
  } catch (err) {
    return { error: friendlyError(err, "Could not delete the fiscal year.") };
  }
  revalidateFiscalYearPages();
  redirect(`/settings/fiscal-years?deleted=${encodeURIComponent(deletedName)}`);
}
