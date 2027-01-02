"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth/current-user";
import { friendlyError } from "@/lib/errors";
import { optionalField, requiredField, type ActionState } from "@/lib/forms";
import { parseQtyToMilli } from "@/lib/quantity";
import { adjustStock } from "@/lib/purchases-service";

export async function adjustStockAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("stock.inventory");
  let adjustmentNo = "";
  try {
    const itemId = requiredField(formData, "itemId", "Item");
    const type = requiredField(formData, "type", "Adjustment type");
    const qtyRaw = requiredField(formData, "qty", "Quantity");
    let qtyMilli: number;
    try {
      qtyMilli = parseQtyToMilli(qtyRaw);
    } catch {
      throw new Error("Quantity must be a number with up to 3 decimals.");
    }
    const note = optionalField(formData, "note", 200);
    const batchId = optionalField(formData, "batchId", 80) || null;

    const result = await prisma.$transaction((tx) =>
      adjustStock(tx, { itemId, type, qtyMilli, note, userId: user.id, batchId }),
    );
    adjustmentNo = result.adjustment.adjustmentNo;
  } catch (err) {
    return { error: friendlyError(err) };
  }
  revalidatePath("/inventory");
  revalidatePath("/inventory/expiry");
  revalidatePath("/");
  redirect(`/inventory?adjusted=${encodeURIComponent(adjustmentNo)}`);
}
