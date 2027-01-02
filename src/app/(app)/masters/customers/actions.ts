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
  paisaField,
  requiredField,
  shortField,
  textField,
  type ActionState,
} from "@/lib/forms";

export async function saveCustomerAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("masters.customers");
  try {
    const id = textField(formData, "id");
    const name = requiredField(formData, "name", "Customer name", 120);
    const phone = shortField(formData, "phone", "Phone", 30);
    const address = shortField(formData, "address", "Address", 200);
    const creditLimitPaisa = paisaField(formData, "creditLimit", "Credit limit");
    const creditDaysRaw = textField(formData, "creditDays").trim();
    const creditDays = normalizeCreditDays(creditDaysRaw === "" ? 0 : Number(creditDaysRaw));
    const notes = optionalField(formData, "notes", 500);
    const active = checkboxField(formData, "active");

    await prisma.$transaction(async (tx) => {
      if (id) {
        const existing = await tx.customer.findUnique({ where: { id } });
        if (!existing) throw new Error("Customer not found.");
        await tx.customer.update({
          where: { id },
          data: { name, phone, address, creditLimitPaisa, creditDays, notes, active },
        });
        await audit(tx, {
          userId: user.id,
          action: "CUSTOMER_UPDATE",
          entity: "Customer",
          entityId: id,
          details: name,
        });
      } else {
        const created = await tx.customer.create({
          data: { name, phone, address, creditLimitPaisa, creditDays, notes, active },
        });
        await audit(tx, {
          userId: user.id,
          action: "CUSTOMER_CREATE",
          entity: "Customer",
          entityId: created.id,
          details: name,
        });
      }
    });
  } catch (err) {
    return { error: friendlyError(err) };
  }
  revalidatePath("/masters/customers");
  revalidatePath("/");
  redirect("/masters/customers?saved=1");
}
