"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { friendlyError } from "@/lib/errors";
import { textField, type ActionState } from "@/lib/forms";
import { closeFiscalYear } from "@/lib/accounting/fiscal-year";

export async function closeFiscalYearAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("admin.fiscal_years");
  let fiscalYear = "";
  try {
    fiscalYear = textField(formData, "fiscalYear");
    await prisma.$transaction((tx) => closeFiscalYear(tx, { fiscalYear, userId: user.id }));
  } catch (err) {
    return { error: friendlyError(err, "Could not close the fiscal year.") };
  }
  revalidatePath("/settings/year-end");
  revalidatePath("/", "layout");
  revalidatePath("/reports", "layout");
  redirect(`/settings/year-end?closed=${encodeURIComponent(fiscalYear)}`);
}
