"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth/current-user";
import { parseAdDate } from "@/lib/dates";
import { friendlyError } from "@/lib/errors";
import { optionalField, requiredField, textField, type ActionState } from "@/lib/forms";
import { formatQtyFromMilli, parseQtyToMilli } from "@/lib/quantity";
import { audit } from "@/lib/accounting/post";
import { createBatch } from "@/lib/batches";
import { adjustStock } from "@/lib/purchases-service";

export async function writeOffBatchAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("stock.expiry");
  try {
    const batchId = requiredField(formData, "batchId", "Batch");
    const batch = await prisma.itemBatch.findUnique({
      where: { id: batchId },
      include: { item: { select: { name: true, stockQtyMilli: true, unit: true } } },
    });
    if (!batch) throw new Error("Batch not found.");
    if (batch.remainingQtyMilli <= 0) throw new Error("This batch has no remaining quantity.");
    if (batch.item.stockQtyMilli < batch.remainingQtyMilli) {
      throw new Error("Stock on hand is lower than the batch quantity. Run a stocktake first.");
    }
    await prisma.$transaction((tx) =>
      adjustStock(tx, {
        itemId: batch.itemId,
        type: "EXPIRED",
        qtyMilli: batch.remainingQtyMilli,
        note: `Expiry write-off ${batch.batchNo ? `batch ${batch.batchNo}` : batch.id} - ${batch.item.name}`,
        userId: user.id,
        batchId: batch.id,
      }),
    );
  } catch (err) {
    return { error: friendlyError(err, "Could not write off the batch.") };
  }
  revalidatePath("/inventory/expiry");
  revalidatePath("/inventory");
  revalidatePath("/");
  return {};
}

export async function addBatchAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("stock.expiry");
  try {
    const itemId = requiredField(formData, "itemId", "Item");
    const batchNo = optionalField(formData, "batchNo", 60);
    const expiryRaw = textField(formData, "expiryDate");
    let expiryDate: Date | null = null;
    if (expiryRaw) {
      try {
        expiryDate = parseAdDate(expiryRaw);
      } catch {
        throw new Error("Expiry date must be a valid date like 2026-12-31.");
      }
    }
    if (!batchNo && !expiryDate) throw new Error("Enter a batch number or an expiry date.");
    const qtyRaw = requiredField(formData, "qty", "Quantity");
    let qtyMilli: number;
    try {
      qtyMilli = parseQtyToMilli(qtyRaw);
    } catch {
      throw new Error("Quantity must be a number with up to 3 decimals.");
    }
    if (qtyMilli <= 0) throw new Error("Quantity must be greater than zero.");

    await prisma.$transaction(async (tx) => {
      const item = await tx.item.findUnique({ where: { id: itemId } });
      if (!item) throw new Error("Item not found.");
      if (item.kind !== "RETAIL_PRODUCT" && item.kind !== "SALON_CONSUMABLE") {
        throw new Error(`${item.name} is a service. Services do not keep stock or batches.`);
      }
      const tracked = await tx.itemBatch.aggregate({
        where: { itemId },
        _sum: { remainingQtyMilli: true },
      });
      const unbatchedQtyMilli = item.stockQtyMilli - (tracked._sum.remainingQtyMilli ?? 0);
      if (unbatchedQtyMilli <= 0) {
        throw new Error("All stock for this item is already covered by batches.");
      }
      if (qtyMilli > unbatchedQtyMilli) {
        throw new Error(
          `Batch quantity cannot be more than the unbatched stock for this item (${formatQtyFromMilli(unbatchedQtyMilli)} ${item.unit} unbatched).`,
        );
      }
      const created = await createBatch(tx, {
        itemId,
        batchNo,
        expiryDate,
        qtyMilli,
        note: "Added manually",
        userId: user.id,
      });
      await audit(tx, {
        userId: user.id,
        action: "BATCH_ADD",
        entity: "ItemBatch",
        entityId: created?.id ?? null,
        details: `${item.name}: batch ${batchNo || "(no number)"}${expiryDate ? `, expiry ${expiryRaw}` : ""}, qty ${qtyRaw}`,
      });
    });
  } catch (err) {
    return { error: friendlyError(err, "Could not add the batch.") };
  }
  revalidatePath("/inventory/expiry");
  revalidatePath("/inventory");
  return {};
}
