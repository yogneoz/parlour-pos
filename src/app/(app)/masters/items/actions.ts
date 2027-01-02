"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth/current-user";
import { audit } from "@/lib/accounting/post";
import { recordItemPriceChange } from "@/lib/item-price-history";
import { friendlyError } from "@/lib/errors";
import {
  BASE_UNIT_ERROR,
  isBaseUnit,
  isItemKind,
  tracksStock,
} from "@/lib/items";
import { parseQtyToMilli } from "@/lib/quantity";
import { resolveItemSku } from "@/lib/sku";
import {
  clearServiceConsumables,
  syncServiceConsumables,
  type ServiceConsumableLinkInput,
} from "@/lib/service-consumables";
import {
  checkboxField,
  optionalField,
  paisaField,
  requiredField,
  textField,
  type ActionState,
} from "@/lib/forms";

function parseServiceLinks(formData: FormData): ServiceConsumableLinkInput[] {
  const raw = String(formData.get("serviceLinks") ?? "").trim();
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Could not read the linked consumables. Refresh the page and try again.");
  }
  if (!Array.isArray(parsed)) {
    throw new Error("Could not read the linked consumables. Refresh the page and try again.");
  }
  const links: ServiceConsumableLinkInput[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as { consumableItemId?: unknown; qty?: unknown };
    const consumableItemId = String(row.consumableItemId ?? "").trim();
    if (!consumableItemId) continue;
    const qtyText = String(row.qty ?? "").trim();
    let defaultQtyMilli = 0;
    if (qtyText) {
      try {
        defaultQtyMilli = parseQtyToMilli(qtyText);
      } catch {
        throw new Error("Default quantities must be numbers with up to 3 decimals.");
      }
    }
    if (defaultQtyMilli < 0) throw new Error("Default quantity cannot be negative.");
    links.push({ consumableItemId, defaultQtyMilli });
  }
  return links;
}

export async function saveItemAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("masters.items");
  try {
    const id = textField(formData, "id");
    const kind = requiredField(formData, "kind", "Item kind");
    if (!isItemKind(kind)) throw new Error("Choose a valid item kind.");
    const name = requiredField(formData, "name", "Item name", 120);
    const skuInput = optionalField(formData, "sku", 60);
    const barcode = optionalField(formData, "barcode", 60);
    let unit = requiredField(formData, "unit", "Unit", 20).trim();
    if (kind === "SALON_CONSUMABLE") {
      unit = unit.toLowerCase();
      if (!isBaseUnit(unit)) throw new Error(BASE_UNIT_ERROR);
    }
    const salePricePaisa = paisaField(formData, "salePrice", "Sale price");
    const purchasePricePaisa = paisaField(formData, "purchasePrice", "Purchase cost");
    const notes = optionalField(formData, "notes", 500);
    const active = checkboxField(formData, "active");
    const supplierItemCode = optionalField(formData, "supplierItemCode", 60);
    const shelfLifeRaw = optionalField(formData, "shelfLifeDays", 6);
    let shelfLifeDays: number | null = null;
    if (shelfLifeRaw) {
      const n = Number(shelfLifeRaw);
      if (!Number.isInteger(n) || n < 1 || n > 3650) {
        throw new Error("Shelf life must be a whole number of days between 1 and 3650.");
      }
      shelfLifeDays = n;
    }
    const requireBatchExpiry = checkboxField(formData, "requireBatchExpiry");
    const categoryId = textField(formData, "categoryId").trim() || null;
    const serviceLinks = kind === "SERVICE" ? parseServiceLinks(formData) : [];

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

    const baseData = {
      kind,
      name,
      barcode,
      unit,
      salePricePaisa,
      purchasePricePaisa,
      reorderLevelMilli,
      requireBatchExpiry: tracksStock(kind) ? requireBatchExpiry : false,
      shelfLifeDays: tracksStock(kind) ? shelfLifeDays : null,
      supplierItemCode,
      notes,
      active,
      categoryId,
    };

    await prisma.$transaction(async (tx) => {
      if (categoryId) {
        const category = await tx.category.findUnique({ where: { id: categoryId }, select: { id: true } });
        if (!category) throw new Error("Choose a valid category.");
      }
      let itemId = id;
      if (id) {
        const existing = await tx.item.findUnique({ where: { id } });
        if (!existing) throw new Error("Item not found.");
        if (
          existing.kind === "SALON_CONSUMABLE" &&
          existing.unit !== unit &&
          existing.stockQtyMilli !== 0
        ) {
          throw new Error("This consumable already has stock. Its unit cannot be changed.");
        }
        const priceChanges: string[] = [];
        const changedAt = new Date();
        if (existing.purchasePricePaisa !== purchasePricePaisa) {
          await recordItemPriceChange(tx, {
            itemId: id,
            field: "COST",
            oldPaisa: existing.purchasePricePaisa,
            newPaisa: purchasePricePaisa,
            changedById: user.id,
            now: changedAt,
          });
          priceChanges.push(`cost ${existing.purchasePricePaisa} -> ${purchasePricePaisa}`);
        }
        if (existing.salePricePaisa !== salePricePaisa) {
          await recordItemPriceChange(tx, {
            itemId: id,
            field: "SALE",
            oldPaisa: existing.salePricePaisa,
            newPaisa: salePricePaisa,
            changedById: user.id,
            now: changedAt,
          });
          priceChanges.push(`sale ${existing.salePricePaisa} -> ${salePricePaisa}`);
        }
        const sku = await resolveItemSku(tx, {
          kind,
          sku: skuInput,
          currentSku: existing.sku,
          itemId: id,
        });
        await tx.item.update({ where: { id }, data: { ...baseData, sku } });
        if (existing.sku && existing.sku !== sku) {
          await tx.itemSkuHistory.create({
            data: { itemId: id, sku: existing.sku, changedById: user.id },
          });
          priceChanges.push(`SKU ${existing.sku} -> ${sku}`);
        }
        await audit(tx, {
          userId: user.id,
          action: "ITEM_UPDATE",
          entity: "Item",
          entityId: id,
          details: `${kind} ${name} (${sku})${
            priceChanges.length ? ` (changed: ${priceChanges.join(", ")})` : ""
          }`,
        });
      } else {
        const sku = await resolveItemSku(tx, { kind, sku: skuInput });
        const created = await tx.item.create({ data: { ...baseData, sku } });
        itemId = created.id;
        await audit(tx, {
          userId: user.id,
          action: "ITEM_CREATE",
          entity: "Item",
          entityId: created.id,
          details: `${kind} ${name} (${sku})`,
        });
      }

      if (kind === "SERVICE") {
        await syncServiceConsumables(tx, {
          serviceItemId: itemId,
          links: serviceLinks,
          userId: user.id,
        });
      } else if (id) {
        await clearServiceConsumables(tx, {
          serviceItemId: itemId,
          serviceName: name,
          userId: user.id,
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
  revalidatePath("/pos");
  revalidatePath("/inventory");
  revalidatePath("/inventory/expiry");
  revalidatePath("/");
  redirect("/masters/items?saved=1");
}
