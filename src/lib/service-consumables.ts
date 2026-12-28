// Service-to-consumable links. A link stores the consumables a service usually uses and an
// optional default amount. Staff enter the actual used quantity on the POS bill.

import { audit, type Tx } from "@/lib/accounting/post";
import { formatQtyFromMilli } from "@/lib/quantity";

export type ServiceConsumableLinkInput = {
  consumableItemId: string;
  defaultQtyMilli: number;
};

/** Replace the linked consumables for a service and write one audit row when anything changes. */
export async function syncServiceConsumables(
  tx: Tx,
  input: {
    serviceItemId: string;
    links: ServiceConsumableLinkInput[];
    userId: string;
  },
): Promise<ServiceConsumableLinkInput[]> {
  const service = await tx.item.findUnique({
    where: { id: input.serviceItemId },
    select: { id: true, name: true, kind: true },
  });
  if (!service) throw new Error("Service item not found.");
  if (service.kind !== "SERVICE") {
    throw new Error("Consumables can be linked only to a service item.");
  }

  const normalized: ServiceConsumableLinkInput[] = [];
  const seen = new Set<string>();
  for (const raw of input.links) {
    const consumableItemId = (raw.consumableItemId ?? "").trim();
    if (!consumableItemId) continue;
    if (seen.has(consumableItemId)) {
      throw new Error("Each consumable can be linked only once to the same service.");
    }
    if (!Number.isInteger(raw.defaultQtyMilli) || raw.defaultQtyMilli < 0) {
      throw new Error("Default quantity must be zero or more, with up to 3 decimals.");
    }
    seen.add(consumableItemId);
    normalized.push({ consumableItemId, defaultQtyMilli: raw.defaultQtyMilli });
  }

  const consumables = normalized.length
    ? await tx.item.findMany({
        where: { id: { in: normalized.map((l) => l.consumableItemId) } },
        select: { id: true, name: true, unit: true, kind: true },
      })
    : [];
  const consumableById = new Map(consumables.map((c) => [c.id, c]));
  for (const link of normalized) {
    const item = consumableById.get(link.consumableItemId);
    if (!item) throw new Error("A linked consumable no longer exists.");
    if (item.kind !== "SALON_CONSUMABLE") {
      throw new Error(`${item.name} is not a salon consumable.`);
    }
  }

  const existing = await tx.serviceConsumable.findMany({
    where: { serviceItemId: service.id },
  });
  const existingByConsumable = new Map(existing.map((row) => [row.consumableItemId, row]));
  const nextIds = new Set(normalized.map((l) => l.consumableItemId));
  const removed = existing.filter((row) => !nextIds.has(row.consumableItemId));

  if (removed.length > 0) {
    await tx.serviceConsumable.deleteMany({
      where: {
        serviceItemId: service.id,
        consumableItemId: { in: removed.map((r) => r.consumableItemId) },
      },
    });
  }

  let changed = removed.length > 0;
  for (const link of normalized) {
    const previous = existingByConsumable.get(link.consumableItemId);
    if (!previous) {
      await tx.serviceConsumable.create({
        data: {
          serviceItemId: service.id,
          consumableItemId: link.consumableItemId,
          defaultQtyMilli: link.defaultQtyMilli,
        },
      });
      changed = true;
    } else if (previous.defaultQtyMilli !== link.defaultQtyMilli) {
      await tx.serviceConsumable.update({
        where: { id: previous.id },
        data: { defaultQtyMilli: link.defaultQtyMilli },
      });
      changed = true;
    }
  }

  if (changed) {
    const parts = normalized.map((link) => {
      const item = consumableById.get(link.consumableItemId)!;
      return `${item.name} ${formatQtyFromMilli(link.defaultQtyMilli)} ${item.unit}`;
    });
    await audit(tx, {
      userId: input.userId,
      action: "SERVICE_CONSUMABLE_UPDATE",
      entity: "Item",
      entityId: service.id,
      details: `${service.name}: ${parts.length > 0 ? parts.join(", ") : "no consumables linked"}`,
    });
  }

  return normalized;
}

/** Remove all consumable links when an item is no longer a service. */
export async function clearServiceConsumables(
  tx: Tx,
  input: { serviceItemId: string; serviceName: string; userId: string },
): Promise<number> {
  const result = await tx.serviceConsumable.deleteMany({
    where: { serviceItemId: input.serviceItemId },
  });
  if (result.count > 0) {
    await audit(tx, {
      userId: input.userId,
      action: "SERVICE_CONSUMABLE_UPDATE",
      entity: "Item",
      entityId: input.serviceItemId,
      details: `${input.serviceName}: no consumables linked`,
    });
  }
  return result.count;
}
