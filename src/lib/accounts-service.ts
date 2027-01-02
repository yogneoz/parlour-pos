// Chart of Accounts save rules: group and ledger shape, parent inheritance, unique codes,
// bank-ledger rules under 1020, and BankAccount sync. Runs inside the caller's transaction.

import { audit, type Tx } from "@/lib/accounting/post";
import { assertBankAccountChangeAllowed } from "@/lib/bank-account-guards";
import { isBankType } from "@/lib/banks";
import {
  CLASSIFICATIONS_BY_TYPE,
  CODES,
  normalBalanceFor,
  type AccountClass,
  type AccountType,
} from "@/lib/coa";

const ACCOUNT_TYPES = Object.keys(CLASSIFICATIONS_BY_TYPE) as AccountType[];

export type SaveAccountInput = {
  id: string;
  accountKind: string;
  code: string;
  name: string;
  type: string;
  classification: string;
  parentId: string | null;
  isCash: boolean;
  isTill: boolean;
  isBank: boolean;
  active: boolean;
  description: string | null;
  bankType: string | null;
  bankName: string | null;
  bankAccountNumber: string | null;
  bankBranch: string | null;
};

function requiredText(value: string | null, label: string, maxLength = 200): string {
  const text = (value ?? "").trim();
  if (!text) throw new Error(`${label} is required.`);
  if (text.length > maxLength) {
    throw new Error(`${label} must be at most ${maxLength} characters.`);
  }
  return text;
}

function shortText(value: string | null, label: string, maxLength: number): string {
  const text = (value ?? "").trim();
  if (text.length > maxLength) {
    throw new Error(`${label} must be at most ${maxLength} characters.`);
  }
  return text;
}

/** Create or update one account and keep its linked BankAccount in sync. */
export async function saveAccount(tx: Tx, input: SaveAccountInput, userId: string) {
  const id = input.id;
  const existing = id
    ? await tx.account.findUnique({
        where: { id },
        include: {
          bankAccount: true,
          _count: { select: { lines: true, children: true } },
        },
      })
    : null;
  if (id && !existing) throw new Error("Account not found.");
  if (existing?.isSystem) throw new Error("System accounts are locked and cannot be edited.");

  const codeOwner = await tx.account.findUnique({ where: { code: input.code }, select: { id: true } });
  if (codeOwner && codeOwner.id !== id) {
    throw new Error(`Code ${input.code} is already used by another account.`);
  }

  const parentId = input.parentId;
  if (id && parentId === id) throw new Error("An account cannot be its own parent.");
  let parent: {
    id: string;
    code: string;
    type: string;
    classification: string;
    isGroup: boolean;
  } | null = null;
  if (parentId) {
    parent = await tx.account.findUnique({
      where: { id: parentId },
      select: { id: true, code: true, type: true, classification: true, isGroup: true },
    });
    if (!parent || !parent.isGroup) throw new Error("Parent must be a group account.");
  }

  let isGroup: boolean;
  let typeRaw = input.type.trim();
  let classRaw = input.classification.trim();
  if (id) {
    isGroup = existing!.isGroup;
  } else {
    if (input.accountKind !== "group" && input.accountKind !== "ledger") {
      throw new Error("Choose whether to add a group or a ledger.");
    }
    isGroup = input.accountKind === "group";
    if (!isGroup) {
      if (!parent) throw new Error("Choose a parent group for this ledger.");
      // Child ledgers inherit type and class from their parent group.
      typeRaw = parent.type;
      classRaw = parent.classification;
    }
  }

  if (parent?.code === CODES.BANK_GROUP && isGroup) {
    throw new Error("Bank Accounts (1020) holds bank ledgers only. Add a child ledger instead.");
  }

  if (parent && (parent.type !== typeRaw || parent.classification !== classRaw)) {
    throw new Error(
      isGroup
        ? "Child group type and class must match its parent group."
        : "Child ledger type and class must match its parent group.",
    );
  }

  const type = typeRaw as AccountType;
  if (!ACCOUNT_TYPES.includes(type)) throw new Error("Choose a valid account type.");
  const classification = classRaw as AccountClass;
  if (!CLASSIFICATIONS_BY_TYPE[type].includes(classification)) {
    throw new Error("Group does not match the account type.");
  }
  const normalBalance = normalBalanceFor(classification);
  const underBankGroup = !isGroup && parent?.code === CODES.BANK_GROUP;
  if (underBankGroup) {
    const codeNumber = Number(input.code);
    if (!Number.isInteger(codeNumber) || codeNumber < 1021 || codeNumber > 1099) {
      throw new Error("Bank ledgers under 1020 must use a code from 1021 to 1099.");
    }
  }

  const isCash = isGroup ? false : input.isCash;
  const isTill = isGroup ? false : input.isTill;
  // Ledgers under 1020 are always bank ledgers. The flag is locked there.
  const isBank = isGroup ? false : underBankGroup || input.isBank;
  if (!isGroup && (isCash || isTill || isBank) && type !== "ASSET") {
    throw new Error("Cash, Bank and Till flags apply to Asset ledgers only.");
  }

  let bank: {
    bankName: string;
    accountNumber: string;
    branch: string;
    type: string;
  } | null = null;
  if (isBank) {
    const bankType = requiredText(input.bankType, "Bank account type");
    if (!isBankType(bankType)) throw new Error("Choose a valid bank account type.");
    bank = {
      bankName: requiredText(input.bankName, "Bank / wallet name", 120),
      accountNumber: requiredText(input.bankAccountNumber, "Bank account number", 60),
      branch: shortText(input.bankBranch, "Branch", 120),
      type: bankType,
    };
  }

  if (existing) {
    if (
      (existing._count.lines > 0 || existing._count.children > 0) &&
      (existing.type !== type || existing.classification !== classification)
    ) {
      throw new Error(
        "This account has postings or child accounts. Its type and class cannot change. Only code, name, parent, flags and description can change.",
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
    if (existing.bankAccount && !isBank) {
      if (existing._count.lines > 0) {
        throw new Error("This bank account has postings. You cannot remove the Bank account mark.");
      }
      try {
        await tx.bankAccount.delete({ where: { id: existing.bankAccount.id } });
      } catch {
        throw new Error("This bank account is in use. You cannot remove the Bank account mark.");
      }
    }
  }

  const accountData = {
    code: input.code,
    name: input.name,
    type,
    classification,
    normalBalance,
    parentId,
    isGroup,
    isCash,
    isTill,
    isBank,
    active: input.active,
    description: input.description,
  };
  const saved = existing
    ? await tx.account.update({ where: { id: existing.id }, data: accountData })
    : await tx.account.create({ data: accountData });

  if (bank) {
    if (existing?.bankAccount) {
      await assertBankAccountChangeAllowed(tx, {
        id: existing.bankAccount.id,
        existingType: existing.bankAccount.type,
        nextType: bank.type,
        existingActive: existing.bankAccount.active,
        nextActive: input.active,
      });
      await tx.bankAccount.update({
        where: { id: existing.bankAccount.id },
        data: { ...bank, name: input.name, active: input.active },
      });
    } else {
      await tx.bankAccount.create({
        data: { ...bank, name: input.name, accountId: saved.id, active: input.active },
      });
    }
  }

  await audit(tx, {
    userId,
    action: existing ? "ACCOUNT_UPDATE" : "ACCOUNT_CREATE",
    entity: "Account",
    entityId: saved.id,
    details: `${input.code} ${input.name}`,
  });
  return saved;
}
