"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth/current-user";
import { audit } from "@/lib/accounting/post";
import { friendlyError } from "@/lib/errors";
import { normalizeCreditDays } from "@/lib/credit";
import {
  checkboxField,
  optionalField,
  requiredField,
  shortField,
  textField,
  type ActionState,
} from "@/lib/forms";

export async function saveVendorAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("masters.vendors");
  try {
    const id = textField(formData, "id");
    const name = requiredField(formData, "name", "Vendor name", 120);
    const contactPerson = shortField(formData, "contactPerson", "Contact person", 120);
    const phone = shortField(formData, "phone", "Phone", 30);
    const address = shortField(formData, "address", "Address", 200);
    const creditDaysRaw = textField(formData, "creditDays").trim();
    const creditDays = normalizeCreditDays(creditDaysRaw === "" ? 0 : Number(creditDaysRaw));
    const notes = optionalField(formData, "notes", 500);
    const active = checkboxField(formData, "active");

    await prisma.$transaction(async (tx) => {
      if (id) {
        const existing = await tx.vendor.findUnique({ where: { id } });
        if (!existing) throw new Error("Vendor not found.");
        await tx.vendor.update({
          where: { id },
          data: { name, contactPerson, phone, address, creditDays, notes, active },
        });
        await audit(tx, {
          userId: user.id,
          action: "VENDOR_UPDATE",
          entity: "Vendor",
          entityId: id,
          details: name,
        });
      } else {
        const created = await tx.vendor.create({
          data: { name, contactPerson, phone, address, creditDays, notes, active },
        });
        await audit(tx, {
          userId: user.id,
          action: "VENDOR_CREATE",
          entity: "Vendor",
          entityId: created.id,
          details: name,
        });
      }
    });
  } catch (err) {
    return { error: friendlyError(err) };
  }
  revalidatePath("/masters/vendors");
  revalidatePath("/");
  redirect("/masters/vendors?saved=1");
}
