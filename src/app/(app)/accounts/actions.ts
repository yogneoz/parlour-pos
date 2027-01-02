"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth/current-user";
import { saveAccount, type SaveAccountInput } from "@/lib/accounts-service";
import { friendlyError } from "@/lib/errors";
import {
  checkboxField,
  optionalField,
  requiredField,
  textField,
  type ActionState,
} from "@/lib/forms";

export async function saveAccountAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("finance.accounts");
  try {
    const code = requiredField(formData, "code", "Code", 10);
    if (!/^\d{3,6}$/.test(code)) throw new Error("Code must be 3 to 6 digits, e.g. 1110.");
    const input: SaveAccountInput = {
      id: textField(formData, "id"),
      accountKind: textField(formData, "accountKind"),
      code,
      name: requiredField(formData, "name", "Account name", 120),
      type: textField(formData, "type"),
      classification: textField(formData, "classification"),
      parentId: textField(formData, "parentId") || null,
      isCash: checkboxField(formData, "isCash"),
      isTill: checkboxField(formData, "isTill"),
      isBank: checkboxField(formData, "isBank"),
      active: checkboxField(formData, "active"),
      description: optionalField(formData, "description", 300),
      bankType: textField(formData, "bankType") || null,
      bankName: textField(formData, "bankName") || null,
      bankAccountNumber: textField(formData, "bankAccountNumber") || null,
      bankBranch: textField(formData, "bankBranch") || null,
    };

    await prisma.$transaction((tx) => saveAccount(tx, input, user.id));
  } catch (err) {
    return { error: friendlyError(err) };
  }
  revalidatePath("/accounts");
  revalidatePath("/");
  revalidatePath("/masters/banks");
  revalidatePath("/till");
  revalidatePath("/pos");
  redirect("/accounts?saved=1");
}
