"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth/current-user";
import { audit } from "@/lib/accounting/post";
import { friendlyError } from "@/lib/errors";
import { isItemKind, tracksStock } from "@/lib/items";
import { parseQtyToMilli } from "@/lib/quantity";
import {
  checkboxField,
  optionalField,
  paisaField,
  requiredField,
  textField,
  type ActionState,
} from "@/lib/forms";

export async function saveItemAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireUser();
  try {
    const id = textField(formData, "id");
    const kind = requiredField(formData, "kind", "Item kind");
    if (!isItemKind(kind)) throw new Error("Choose a valid item kind.");
    const name = requiredField(formData, "name", "Item name", 120);
    const sku = optionalField(formData, "sku", 60);
    const barcode = optionalField(formData, "barcode", 60);
    const unit = requiredField(formData, "unit", "Unit", 20);
    const salePricePaisa = paisaField(formData, "salePrice", "Sale price");
    const purchasePricePaisa = paisaField(formData, "purchasePrice", "Purchase cost");
    const notes = optionalField(formData, "notes", 500);
    const active = checkboxField(formData, "active");

    let reorderLevelMilli = 0;
    const reorderRaw = textField(formData, "reorderLevel");
    if (tracksStock(kind) && reorderRaw) {
      try {
        reorderLevelMilli = parseQtyToMilli(reorderRaw);
      } catch {
        throw new Error("Reorder level must be a number with up to 3 decimals.");
      }
      if (reorderLevelMilli < 0) throw new Error("Reorder level cannot be negative.");
    }

    const data = {
      kind,
      name,
      sku,
      barcode,
      unit,
      salePricePaisa,
      purchasePricePaisa,
      reorderLevelMilli,
      notes,
      active,
    };

    await prisma.$transaction(async (tx) => {
      if (id) {
        const existing = await tx.item.findUnique({ where: { id } });
        if (!existing) throw new Error("Item not found.");
        await tx.item.update({ where: { id }, data });
        await audit(tx, {
          userId: user.id,
          action: "ITEM_UPDATE",
          entity: "Item",
          entityId: id,
          details: `${kind} ${name}`,
        });
      } else {
        const created = await tx.item.create({ data });
        await audit(tx, {
          userId: user.id,
          action: "ITEM_CREATE",
          entity: "Item",
          entityId: created.id,
          details: `${kind} ${name}`,
        });
      }
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { error: "That SKU or barcode is already used by another item." };
    }
    return { error: friendlyError(err) };
  }
  revalidatePath("/masters/items");
  revalidatePath("/");
  redirect("/masters/items?saved=1");
}
