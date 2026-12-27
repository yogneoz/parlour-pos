"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth/current-user";
import { friendlyError } from "@/lib/errors";
import { optionalField, type ActionState } from "@/lib/forms";
import { parseQtyToMilli } from "@/lib/quantity";
import { createStocktake } from "@/lib/stocktake-service";

export async function createStocktakeAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  let stocktakeNo = "";
  try {
    const lines: Array<{ itemId: string; countedQtyMilli: number }> = [];
    for (const [key, value] of formData.entries()) {
      if (!key.startsWith("count_")) continue;
      const raw = String(value ?? "").trim();
      if (raw === "") continue;
      const itemId = key.slice("count_".length);
      let countedQtyMilli: number;
      try {
        countedQtyMilli = parseQtyToMilli(raw);
      } catch {
        throw new Error("Counted quantities must be numbers with up to 3 decimals.");
      }
      if (countedQtyMilli < 0) throw new Error("Counted quantity cannot be negative.");
      lines.push({ itemId, countedQtyMilli });
    }
    if (lines.length === 0) throw new Error("Enter a counted quantity for at least one item.");
    const note = optionalField(formData, "note", 300);
    const result = await prisma.$transaction((tx) =>
      createStocktake(tx, { lines, note, userId: user.id }),
    );
    stocktakeNo = result.stocktake.stocktakeNo;
  } catch (err) {
    return { error: friendlyError(err, "Could not post the stocktake.") };
  }
  revalidatePath("/inventory/stocktake");
  revalidatePath("/inventory");
  revalidatePath("/");
  redirect(`/inventory/stocktake?created=${encodeURIComponent(stocktakeNo)}`);
}
