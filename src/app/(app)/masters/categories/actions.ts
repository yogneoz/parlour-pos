"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth/current-user";
import { audit } from "@/lib/accounting/post";
import { friendlyError } from "@/lib/errors";
import {
  checkboxField,
  optionalField,
  requiredField,
  textField,
  type ActionState,
} from "@/lib/forms";

export async function saveCategoryAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("masters.categories");
  try {
    const id = textField(formData, "id");
    const name = requiredField(formData, "name", "Category name", 60);
    const description = optionalField(formData, "description", 300);
    const active = checkboxField(formData, "active");

    await prisma.$transaction(async (tx) => {
      if (id) {
        const existing = await tx.category.findUnique({ where: { id } });
        if (!existing) throw new Error("Category not found.");
        await tx.category.update({ where: { id }, data: { name, description, active } });
        await audit(tx, {
          userId: user.id,
          action: "CATEGORY_UPDATE",
          entity: "Category",
          entityId: id,
          details: name,
        });
      } else {
        const created = await tx.category.create({ data: { name, description, active } });
        await audit(tx, {
          userId: user.id,
          action: "CATEGORY_CREATE",
          entity: "Category",
          entityId: created.id,
          details: name,
        });
      }
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { error: "A category with this name already exists." };
    }
    return { error: friendlyError(err) };
  }
  revalidatePath("/masters/categories");
  revalidatePath("/masters/items");
  revalidatePath("/pos");
  redirect("/masters/categories?saved=1");
}
