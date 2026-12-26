"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requireAdmin } from "@/lib/auth/current-user";
import { audit } from "@/lib/accounting/post";
import {
  CLASSIFICATIONS_BY_TYPE,
  normalBalanceFor,
  type AccountClass,
  type AccountType,
} from "@/lib/coa";
import { friendlyError } from "@/lib/errors";
import {
  checkboxField,
  optionalField,
  requiredField,
  textField,
  type ActionState,
} from "@/lib/forms";

const ACCOUNT_TYPES = Object.keys(CLASSIFICATIONS_BY_TYPE) as AccountType[];

export async function saveAccountAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireAdmin();
  try {
    const id = textField(formData, "id");
    const code = requiredField(formData, "code", "Code", 10);
    if (!/^\d{3,6}$/.test(code)) throw new Error("Code must be 3 to 6 digits, e.g. 1110.");
    const name = requiredField(formData, "name", "Account name", 120);
    const type = requiredField(formData, "type", "Type") as AccountType;
    if (!ACCOUNT_TYPES.includes(type)) throw new Error("Choose a valid account type.");
    const classification = requiredField(formData, "classification", "Group") as AccountClass;
    if (!CLASSIFICATIONS_BY_TYPE[type].includes(classification)) {
      throw new Error("Group does not match the account type.");
    }
    const parentId = textField(formData, "parentId") || null;
    const isGroup = checkboxField(formData, "isGroup");
    const isCash = isGroup ? false : checkboxField(formData, "isCash");
    const active = checkboxField(formData, "active");
    const description = optionalField(formData, "description", 300);
    const normalBalance = normalBalanceFor(classification);

    if (id && parentId === id) throw new Error("An account cannot be its own parent.");
    if (parentId) {
      const parent = await prisma.account.findUnique({ where: { id: parentId } });
      if (!parent || !parent.isGroup) throw new Error("Parent must be a group account.");
    }

    await prisma.$transaction(async (tx) => {
      if (id) {
        const existing = await tx.account.findUnique({
          where: { id },
          include: { _count: { select: { lines: true } } },
        });
        if (!existing) throw new Error("Account not found.");
        if (existing.isSystem) throw new Error("System accounts are locked and cannot be edited.");
        if (
          existing._count.lines > 0 &&
          (existing.type !== type || existing.classification !== classification)
        ) {
          throw new Error(
            "This account has postings. Its type and group cannot change. Only name, parent, flags and description can change.",
          );
        }
        if (existing.isGroup && parentId) {
          // Prevent a parent loop (a group placed under its own child).
          let cursor: string | null = parentId;
          while (cursor) {
            if (cursor === id) throw new Error("A group cannot be placed under its own child.");
            const node: { parentId: string | null } | null = await tx.account.findUnique({
              where: { id: cursor },
              select: { parentId: true },
            });
            cursor = node?.parentId ?? null;
          }
        }
        await tx.account.update({
          where: { id },
          data: {
            code,
            name,
            type,
            classification,
            normalBalance,
            parentId,
            isGroup,
            isCash,
            active,
            description,
          },
        });
        await audit(tx, {
          userId: user.id,
          action: "ACCOUNT_UPDATE",
          entity: "Account",
          entityId: id,
          details: `${code} ${name}`,
        });
      } else {
        const created = await tx.account.create({
          data: {
            code,
            name,
            type,
            classification,
            normalBalance,
            parentId,
            isGroup,
            isCash,
            active,
            description,
          },
        });
        await audit(tx, {
          userId: user.id,
          action: "ACCOUNT_CREATE",
          entity: "Account",
          entityId: created.id,
          details: `${code} ${name}`,
        });
      }
    });
  } catch (err) {
    return { error: friendlyError(err) };
  }
  revalidatePath("/accounts");
  revalidatePath("/");
  redirect("/accounts?saved=1");
}
