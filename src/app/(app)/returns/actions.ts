"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth/current-user";
import { friendlyError } from "@/lib/errors";
import { textField, type ActionState } from "@/lib/forms";
import { parseQtyToMilli } from "@/lib/quantity";
import { createPurchaseReturn, createSalesReturn } from "@/lib/returns-service";

function readReturnLines(formData: FormData, prefix: string) {
  const lines: Array<{ id: string; qtyMilli: number }> = [];
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith(prefix)) continue;
    const id = key.slice(prefix.length);
    const raw = String(value ?? "").trim();
    if (!raw) continue;
    let qtyMilli: number;
    try {
      qtyMilli = parseQtyToMilli(raw);
    } catch {
      throw new Error("Enter return quantities as numbers with up to 3 decimals.");
    }
    if (qtyMilli > 0) lines.push({ id, qtyMilli });
  }
  return lines;
}

export async function createSalesReturnAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("sales.returns");
  let returnNo = "";
  try {
    const saleId = textField(formData, "saleId");
    if (!saleId) throw new Error("Choose a bill to return.");
    const refundMode = textField(formData, "refundMode") as "CASH" | "BANK" | "DUE";
    const bankAccountId = textField(formData, "bankAccountId") || null;
    const note = textField(formData, "note") || null;
    const conditionRaw = textField(formData, "condition") || "RESTOCK";
    if (conditionRaw !== "RESTOCK" && conditionRaw !== "HOLD" && conditionRaw !== "WRITE_OFF") {
      throw new Error("Choose Restock, Hold aside or Write off as the return condition.");
    }
    const condition = conditionRaw;
    const lines = readReturnLines(formData, "qty_").map((l) => ({
      saleItemId: l.id,
      qtyMilli: l.qtyMilli,
    }));
    if (lines.length === 0) throw new Error("Enter a return quantity for at least one item.");

    const result = await prisma.$transaction((tx) =>
      createSalesReturn(tx, {
        saleId,
        lines,
        condition,
        refundMode,
        bankAccountId,
        note,
        userId: user.id,
      }),
    );
    returnNo = result.returnNo;
  } catch (err) {
    return { error: friendlyError(err) };
  }
  revalidatePath("/returns");
  revalidatePath("/sales");
  revalidatePath("/inventory");
  revalidatePath("/dues");
  revalidatePath("/till");
  revalidatePath("/");
  redirect(`/returns?created=${encodeURIComponent(returnNo)}`);
}

export async function createPurchaseReturnAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("purchases.returns");
  let returnNo = "";
  try {
    const purchaseId = textField(formData, "purchaseId");
    if (!purchaseId) throw new Error("Choose a purchase bill to return.");
    const note = textField(formData, "note") || null;
    const claimReason = textField(formData, "claimReason").trim() || null;
    const lines = readReturnLines(formData, "qty_").map((l) => ({
      purchaseLineId: l.id,
      qtyMilli: l.qtyMilli,
    }));
    if (lines.length === 0) throw new Error("Enter a return quantity for at least one item.");

    const result = await prisma.$transaction((tx) =>
      createPurchaseReturn(tx, { purchaseId, lines, note, claimReason, userId: user.id }),
    );
    returnNo = result.returnNo;
  } catch (err) {
    return { error: friendlyError(err) };
  }
  revalidatePath("/returns/purchases");
  revalidatePath("/purchases");
  revalidatePath("/inventory");
  revalidatePath("/statements/vendors");
  revalidatePath("/");
  redirect(`/returns/purchases?created=${encodeURIComponent(returnNo)}`);
}
