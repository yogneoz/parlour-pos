"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth/current-user";
import { friendlyError } from "@/lib/errors";
import { optionalField, paisaField, requiredField, textField, type ActionState } from "@/lib/forms";
import {
  denomTotalPaisa,
  hasDenoms,
  readDenomCounts,
  serializeDenoms,
} from "@/lib/till";
import { addTillMovement, closeTill, openTill } from "@/lib/till-service";
import { createAutoBackup } from "@/lib/backup-service";

export async function openTillAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("finance.till");
  let sessionNo = "";
  try {
    const counts = readDenomCounts((name) => formData.get(name));
    const openingFloatPaisa = paisaField(formData, "openingFloat", "Opening cash float");
    const sourceAccountId = textField(formData, "sourceAccountId");
    if (hasDenoms(counts) && denomTotalPaisa(counts) !== openingFloatPaisa) {
      throw new Error("Opening float must equal the denomination total.");
    }
    const session = await prisma.$transaction((tx) =>
      openTill(tx, {
        openingFloatPaisa,
        openingDenomsJson: serializeDenoms(counts),
        sourceAccountId: sourceAccountId || null,
        userId: user.id,
      }),
    );
    sessionNo = session.sessionNo;
  } catch (err) {
    return { error: friendlyError(err) };
  }
  revalidatePath("/till");
  revalidatePath("/");
  redirect(`/till?opened=${encodeURIComponent(sessionNo)}`);
}

export async function addMovementAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("finance.till");
  try {
    const sessionId = textField(formData, "sessionId");
    const type = requiredField(formData, "type", "Direction");
    const amountPaisa = paisaField(formData, "amount", "Amount", { required: true });
    const accountId = requiredField(formData, "accountId", "Account");
    const note = optionalField(formData, "note", 200);
    await prisma.$transaction((tx) =>
      addTillMovement(tx, { sessionId, type, amountPaisa, accountId, note, userId: user.id }),
    );
  } catch (err) {
    return { error: friendlyError(err) };
  }
  revalidatePath("/till");
  redirect("/till?movement=1");
}

export async function closeTillAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("finance.till");
  let closedNo = "";
  try {
    const sessionId = requiredField(formData, "sessionId", "Till session");
    const counts = readDenomCounts((name) => formData.get(name));
    const actualCashPaisa = paisaField(formData, "actualCash", "Actual physical cash", {
      required: true,
    });
    const destinationAccountId = textField(formData, "destinationAccountId");
    if (hasDenoms(counts) && denomTotalPaisa(counts) !== actualCashPaisa) {
      throw new Error("Actual cash must equal the denomination total.");
    }
    const result = await prisma.$transaction((tx) =>
      closeTill(tx, {
        sessionId,
        actualCashPaisa,
        closingDenomsJson: serializeDenoms(counts),
        destinationAccountId: destinationAccountId || null,
        closeNote: optionalField(formData, "closeNote", 300),
        userId: user.id,
      }),
    );
    closedNo = result.session.sessionNo;
  } catch (err) {
    return { error: friendlyError(err) };
  }
  // The till is closed and committed. Now make the automatic backup outside the transaction.
  let autoBackupParam = "fail";
  try {
    const auto = await createAutoBackup(user.id);
    autoBackupParam = auto.backup.name;
  } catch {
    // Keep the till closed; the till page shows a warning banner when the backup fails.
    autoBackupParam = "fail";
  }
  revalidatePath("/till");
  revalidatePath("/");
  revalidatePath("/accounts");
  revalidatePath("/settings");
  redirect(
    `/till?closed=${encodeURIComponent(closedNo)}&autoBackup=${encodeURIComponent(autoBackupParam)}`,
  );
}
