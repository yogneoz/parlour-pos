// Staff master and commission settings. Commission rates are stored in basis points
// (1000 bp = 10.00%). Every function runs inside the caller's transaction.

import { audit, type Tx } from "@/lib/accounting/post";

export type StaffInput = {
  name: string;
  phone?: string | null;
  commissionRateBp: number;
  active?: boolean;
  userId: string;
};

function validateStaff(input: StaffInput) {
  const name = input.name.trim();
  if (!name) throw new Error("Staff name is required.");
  if (name.length > 80) throw new Error("Staff name must be at most 80 characters.");
  const phone = (input.phone ?? "").trim();
  if (phone.length > 30) throw new Error("Phone must be at most 30 characters.");
  const bp = input.commissionRateBp;
  if (!Number.isInteger(bp) || bp < 0 || bp > 10000) {
    throw new Error("Commission must be between 0 and 100% with up to 2 decimals.");
  }
  return { name, phone, commissionRateBp: bp };
}

export async function createStaff(tx: Tx, input: StaffInput) {
  const data = validateStaff(input);
  const staff = await tx.staff.create({
    data: { ...data, active: input.active ?? true },
  });
  await audit(tx, {
    userId: input.userId,
    action: "STAFF_CREATE",
    entity: "Staff",
    entityId: staff.id,
    details: `${staff.name}, commission ${(staff.commissionRateBp / 100).toFixed(2)}%`,
  });
  return staff;
}

export async function updateStaff(
  tx: Tx,
  input: StaffInput & { id: string },
) {
  const existing = await tx.staff.findUnique({ where: { id: input.id } });
  if (!existing) throw new Error("Staff member not found.");
  const data = validateStaff(input);
  const staff = await tx.staff.update({
    where: { id: input.id },
    data: { ...data, active: input.active ?? existing.active },
  });
  await audit(tx, {
    userId: input.userId,
    action: "STAFF_UPDATE",
    entity: "Staff",
    entityId: staff.id,
    details: `${staff.name}, commission ${(staff.commissionRateBp / 100).toFixed(2)}%, ${staff.active ? "active" : "inactive"}`,
  });
  return staff;
}
