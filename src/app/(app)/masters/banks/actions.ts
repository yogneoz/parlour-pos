"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth/current-user";
import { audit } from "@/lib/accounting/post";
import { assertBankAccountChangeAllowed } from "@/lib/bank-account-guards";
import { CODES } from "@/lib/coa";
import { isBankType } from "@/lib/banks";
import { friendlyError } from "@/lib/errors";
import {
  checkboxField,
  optionalField,
  requiredField,
  shortField,
  textField,
  type ActionState,
} from "@/lib/forms";

export async function saveBankAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("finance.banks");
  try {
    const id = textField(formData, "id");
    const name = requiredField(formData, "name", "Display name", 120);
    const bankName = requiredField(formData, "bankName", "Bank name", 120);
    const accountNumber = requiredField(formData, "accountNumber", "Account number", 60);
    const branch = shortField(formData, "branch", "Branch", 120);
    const type = requiredField(formData, "type", "Account type");
    if (!isBankType(type)) throw new Error("Choose a valid bank account type.");
    const active = checkboxField(formData, "active");
    const notes = optionalField(formData, "notes", 500);
    const ledgerDescription = `${bankName} · ${accountNumber}${branch ? ` · ${branch}` : ""}`;

    await prisma.$transaction(async (tx) => {
      if (id) {
        const existing = await tx.bankAccount.findUnique({ where: { id } });
        if (!existing) throw new Error("Bank account not found.");
        await assertBankAccountChangeAllowed(tx, {
          id,
          existingType: existing.type,
          nextType: type,
          existingActive: existing.active,
          nextActive: active,
        });
        await tx.bankAccount.update({
          where: { id },
          data: { name, bankName, accountNumber, branch, type, active, notes },
        });
        await tx.account.update({
          where: { id: existing.accountId },
          data: { name, active, description: ledgerDescription },
        });
        await audit(tx, {
          userId: user.id,
          action: "BANK_UPDATE",
          entity: "BankAccount",
          entityId: id,
          details: `${name} (${bankName} ${accountNumber})`,
        });
      } else {
        const group = await tx.account.findUnique({ where: { code: CODES.BANK_GROUP } });
        if (!group) throw new Error("Bank Accounts group (1020) is missing. Run the seed.");
        const children = await tx.account.findMany({
          where: { parentId: group.id },
          select: { code: true },
        });
        let maxCode = Number(CODES.BANK_GROUP);
        for (const c of children) {
          const n = Number(c.code);
          if (Number.isInteger(n) && n > maxCode) maxCode = n;
        }
        const code = String(maxCode + 1);
        if (Number(code) >= 1100) throw new Error("No free bank account codes remain under 1020.");

        const ledger = await tx.account.create({
          data: {
            code,
            name,
            type: "ASSET",
            classification: "CURRENT_ASSET",
            normalBalance: "DEBIT",
            parentId: group.id,
            isBank: true,
            isSystem: false,
            description: ledgerDescription,
          },
        });
        const bank = await tx.bankAccount.create({
          data: { name, bankName, accountNumber, branch, type, active, notes, accountId: ledger.id },
        });
        await audit(tx, {
          userId: user.id,
          action: "BANK_CREATE",
          entity: "BankAccount",
          entityId: bank.id,
          details: `${code} ${name} (${bankName} ${accountNumber})`,
        });
      }
    });
  } catch (err) {
    return { error: friendlyError(err) };
  }
  revalidatePath("/masters/banks");
  revalidatePath("/accounts");
  revalidatePath("/till");
  redirect("/masters/banks?saved=1");
}
