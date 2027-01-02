"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth/current-user";
import { friendlyError } from "@/lib/errors";
import { optionalField, type ActionState } from "@/lib/forms";
import { parseQtyToMilli } from "@/lib/quantity";
import { createStocktake } from "@/lib/stocktake-service";

export async function createStocktakeAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("stock.stocktake");
  let stocktakeNo = "";
  try {
    const lines: Array<{
      itemId: string;
      countedQtyMilli: number;
      batchId?: string | null;
      unbatchedOnly?: boolean;
    }> = [];
    for (const [key, value] of formData.entries()) {
      if (!key.startsWith("count_")) continue;
      const raw = String(value ?? "").trim();
      if (raw === "") continue;
      let countedQtyMilli: number;
      try {
        countedQtyMilli = parseQtyToMilli(raw);
      } catch {
        throw new Error("Counted quantities must be numbers with up to 3 decimals.");
      }
      if (countedQtyMilli < 0) throw new Error("Counted quantity cannot be negative.");
      if (key.startsWith("count_batch_")) {
        const rest = key.slice("count_batch_".length);
        const sep = rest.indexOf("__");
        if (sep <= 0) throw new Error("A batch stocktake line is missing its batch.");
        lines.push({
          itemId: rest.slice(0, sep),
          batchId: rest.slice(sep + 2),
          countedQtyMilli,
        });
      } else if (key.startsWith("count_unbatched_")) {
        lines.push({
          itemId: key.slice("count_unbatched_".length),
          unbatchedOnly: true,
          countedQtyMilli,
        });
      } else {
        lines.push({ itemId: key.slice("count_".length), countedQtyMilli });
      }
    }
    if (lines.length === 0) throw new Error("Enter a counted quantity for at least one item or batch.");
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
  revalidatePath("/inventory/expiry");
  revalidatePath("/");
  redirect(`/inventory/stocktake?created=${encodeURIComponent(stocktakeNo)}`);
}
