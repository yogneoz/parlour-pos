// Chart of Accounts rule verification: groups vs child ledgers, unique codes,
// 1020 bank-ledger-only rules, the locked Bank flag, and BankAccount create/update sync.
// Runs inside one rolled-back transaction. Use a temporary database copy when testing.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { prisma, ensureWal } from "../src/lib/db";
import { saveAccount, type SaveAccountInput } from "../src/lib/accounts-service";
import { postVoucher } from "../src/lib/accounting/post";
import { CODES } from "../src/lib/coa";
import { nepalToday } from "../src/lib/dates";

let passed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

async function rejects(fn: () => Promise<unknown>, contains?: string): Promise<boolean> {
  try {
    await fn();
    return false;
  } catch (err) {
    if (!contains) return true;
    return err instanceof Error && err.message.toLowerCase().includes(contains.toLowerCase());
  }
}

class Rollback extends Error {}

function base(over: Partial<SaveAccountInput>): SaveAccountInput {
  return {
    id: "",
    accountKind: "ledger",
    code: "",
    name: "Verification Account",
    type: "EXPENSE",
    classification: "OPERATING_EXPENSE",
    parentId: null,
    isCash: false,
    isTill: false,
    isBank: false,
    active: true,
    description: null,
    bankType: null,
    bankName: null,
    bankAccountNumber: null,
    bankBranch: null,
    ...over,
  };
}

async function main() {
  await ensureWal();
  const counts = async () => ({
    accounts: await prisma.account.count(),
    banks: await prisma.bankAccount.count(),
    audits: await prisma.auditLog.count(),
    vouchers: await prisma.voucher.count(),
    lines: await prisma.voucherLine.count(),
  });
  const before = await counts();
  let rolledBack = false;

  try {
    await prisma.$transaction(async (tx) => {
      const admin = await tx.user.findUniqueOrThrow({ where: { username: "admin" } });
      const bankGroup = await tx.account.findUniqueOrThrow({ where: { code: CODES.BANK_GROUP } });
      const till = await tx.account.findUniqueOrThrow({ where: { code: CODES.CASH_TILL } });
      const capital = await tx.account.findUniqueOrThrow({ where: { code: CODES.CAPITAL } });
      const today = nepalToday();

      const save = (over: Partial<SaveAccountInput>) => saveAccount(tx, base(over), admin.id);
      const rejectSave = (over: Partial<SaveAccountInput>, contains: string) =>
        rejects(() => save(over), contains);

      const usedCodes = new Set(
        (await tx.account.findMany({ select: { code: true } })).map((a) => a.code),
      );
      const freeCode = (min: number, max: number): string => {
        for (let n = min; n <= max; n++) {
          const code = String(n);
          if (!usedCodes.has(code)) {
            usedCodes.add(code);
            return code;
          }
        }
        throw new Error(`No free account code in ${min}-${max}`);
      };
      const postJournal = (accountId: string, narration: string) =>
        postVoucher(tx, {
          type: "JOURNAL",
          adDate: today,
          narration,
          createdById: admin.id,
          lines: [
            { accountId, debitPaisa: 100, creditPaisa: 0 },
            { accountId: capital.id, debitPaisa: 0, creditPaisa: 100 },
          ],
        });

      // ------------------------------------------------------------------
      section("Groups versus child ledgers");
      const groupCode = freeCode(6100, 6199);
      const topGroup = await save({
        accountKind: "group",
        code: groupCode,
        name: "Verification Group",
        isCash: true,
        isTill: true,
        isBank: true,
      });
      check(
        "group is created without ledger flags and without a parent",
        topGroup.isGroup &&
          topGroup.parentId === null &&
          !topGroup.isCash &&
          !topGroup.isTill &&
          !topGroup.isBank,
        JSON.stringify(topGroup),
      );

      check(
        "new account needs group or ledger mode",
        await rejectSave(
          { accountKind: "other", code: freeCode(6100, 6199), name: "No Mode" },
          "Choose whether to add a group or a ledger",
        ),
      );

      check(
        "ledger without a parent group is rejected",
        await rejectSave(
          { code: freeCode(6200, 6299), name: "Parentless Ledger" },
          "Choose a parent group for this ledger",
        ),
      );

      check(
        "parent must be a group account",
        await rejectSave(
          {
            accountKind: "group",
            code: freeCode(6100, 6199),
            name: "Group Under Ledger",
            parentId: till.id,
          },
          "Parent must be a group account",
        ),
      );

      const childCode = freeCode(6200, 6299);
      const childLedger = await save({
        code: childCode,
        name: "Verification Child Ledger",
        parentId: topGroup.id,
        type: "LIABILITY",
        classification: "NON_CURRENT_LIABILITY",
      });
      check(
        "child ledger is not a group and inherits type, class and normal balance from its parent",
        !childLedger.isGroup &&
          childLedger.parentId === topGroup.id &&
          childLedger.type === topGroup.type &&
          childLedger.classification === topGroup.classification &&
          childLedger.normalBalance === topGroup.normalBalance,
        JSON.stringify(childLedger),
      );

      const childGroupCode = freeCode(6300, 6399);
      check(
        "child group with a different type or class from its parent is rejected",
        await rejectSave(
          {
            accountKind: "group",
            code: childGroupCode,
            name: "Mismatched Child Group",
            parentId: topGroup.id,
            type: "LIABILITY",
            classification: "NON_CURRENT_LIABILITY",
          },
          "Child group type and class must match its parent group",
        ),
      );

      const childGroup = await save({
        accountKind: "group",
        code: childGroupCode,
        name: "Verification Child Group",
        parentId: topGroup.id,
      });
      check(
        "child group with matching type and class is saved under its parent group",
        childGroup.isGroup && childGroup.parentId === topGroup.id,
        JSON.stringify(childGroup),
      );

      check(
        "posting to a group account is rejected",
        await rejects(() => postJournal(topGroup.id, "Group posting check"), "group account"),
      );
      const postedChild = await postJournal(childLedger.id, "Child ledger posting check");
      check(
        "child ledger accepts a posting line",
        postedChild.lines.some(
          (l) => l.accountId === childLedger.id && l.debitPaisa === 100 && l.creditPaisa === 0,
        ),
        JSON.stringify(postedChild.lines),
      );

      // ------------------------------------------------------------------
      section("Unique account codes");
      check(
        "new group with an existing code is rejected",
        await rejectSave(
          { accountKind: "group", code: groupCode, name: "Duplicate Group" },
          `Code ${groupCode} is already used by another account`,
        ),
      );
      check(
        "new ledger with an existing code is rejected",
        await rejectSave(
          { code: childCode, name: "Duplicate Ledger", parentId: topGroup.id },
          `Code ${childCode} is already used by another account`,
        ),
      );
      check(
        "editing an account to another account's code is rejected",
        await rejectSave(
          { id: childLedger.id, code: groupCode, name: childLedger.name, parentId: topGroup.id },
          `Code ${groupCode} is already used by another account`,
        ),
      );

      const renamedChild = await save({
        id: childLedger.id,
        accountKind: "group",
        code: childCode,
        name: "Verification Child Ledger Renamed",
        parentId: topGroup.id,
      });
      check(
        "edit can keep its own code and cannot turn a ledger into a group",
        renamedChild.code === childCode &&
          !renamedChild.isGroup &&
          renamedChild.name === "Verification Child Ledger Renamed",
        JSON.stringify(renamedChild),
      );

      const editedGroup = await save({
        id: topGroup.id,
        accountKind: "ledger",
        code: groupCode,
        name: "Verification Group Renamed",
      });
      check(
        "edit cannot turn a group into a ledger",
        editedGroup.isGroup && editedGroup.name === "Verification Group Renamed",
        JSON.stringify(editedGroup),
      );

      // ------------------------------------------------------------------
      section("1020 Bank Accounts holds bank ledgers only");
      check(
        "child group under 1020 is rejected",
        await rejectSave(
          {
            accountKind: "group",
            code: freeCode(1021, 1099),
            name: "Bank Child Group",
            parentId: bankGroup.id,
            type: bankGroup.type,
            classification: bankGroup.classification,
          },
          "holds bank ledgers only",
        ),
      );

      check(
        "ledger under 1020 with a code outside 1021-1099 is rejected",
        await rejectSave(
          {
            code: freeCode(6100, 6199),
            name: "Wrong Range Bank",
            parentId: bankGroup.id,
            bankType: "CURRENT",
            bankName: "Range Bank",
            bankAccountNumber: "1000",
          },
          "code from 1021 to 1099",
        ),
      );

      check(
        "ledger under 1020 needs a bank account type",
        await rejectSave(
          {
            code: freeCode(1021, 1099),
            name: "Bank Missing Type",
            parentId: bankGroup.id,
            bankName: "Missing Type Bank",
            bankAccountNumber: "1001",
          },
          "Bank account type is required",
        ),
      );

      check(
        "bank account type must be a known type",
        await rejectSave(
          {
            code: freeCode(1021, 1099),
            name: "Bank Bad Type",
            parentId: bankGroup.id,
            bankType: "CRYPTO",
            bankName: "Bad Type Bank",
            bankAccountNumber: "1002",
          },
          "Choose a valid bank account type",
        ),
      );

      check(
        "ledger under 1020 needs a bank or wallet name",
        await rejectSave(
          {
            code: freeCode(1021, 1099),
            name: "Bank Missing Name",
            parentId: bankGroup.id,
            bankType: "CURRENT",
            bankAccountNumber: "1003",
          },
          "Bank / wallet name is required",
        ),
      );

      check(
        "ledger under 1020 needs an account number",
        await rejectSave(
          {
            code: freeCode(1021, 1099),
            name: "Bank Missing Number",
            parentId: bankGroup.id,
            bankType: "CURRENT",
            bankName: "Missing Number Bank",
          },
          "Bank account number is required",
        ),
      );

      const bankCode = freeCode(1021, 1099);
      const bankLedger = await save({
        code: bankCode,
        name: "Verification Bank Ledger",
        parentId: bankGroup.id,
        type: "LIABILITY",
        classification: "NON_CURRENT_LIABILITY",
        isBank: false,
        bankType: "CURRENT",
        bankName: "Verification Bank",
        bankAccountNumber: "123456789",
        bankBranch: "Kathmandu",
      });
      check(
        "ledger under 1020 forces the Bank flag on create and inherits 1020's asset type and class",
        bankLedger.isBank &&
          !bankLedger.isGroup &&
          bankLedger.parentId === bankGroup.id &&
          bankLedger.type === bankGroup.type &&
          bankLedger.classification === bankGroup.classification,
        JSON.stringify(bankLedger),
      );

      const linkedBank = await tx.bankAccount.findUnique({
        where: { accountId: bankLedger.id },
      });
      check(
        "creating a bank ledger creates one linked BankAccount with matching details",
        !!linkedBank &&
          linkedBank.name === "Verification Bank Ledger" &&
          linkedBank.bankName === "Verification Bank" &&
          linkedBank.accountNumber === "123456789" &&
          linkedBank.branch === "Kathmandu" &&
          linkedBank.type === "CURRENT" &&
          linkedBank.active === true,
        JSON.stringify(linkedBank),
      );

      // ------------------------------------------------------------------
      section("Locked Bank flag and BankAccount update sync");
      await tx.bankAccount.update({
        where: { accountId: bankLedger.id },
        data: { notes: "keep this note" },
      });
      const bankBefore = await tx.bankAccount.findUniqueOrThrow({
        where: { accountId: bankLedger.id },
      });
      const updatedBankLedger = await save({
        id: bankLedger.id,
        code: bankCode,
        name: "Verification Bank Ledger Renamed",
        parentId: bankGroup.id,
        type: bankGroup.type,
        classification: bankGroup.classification,
        isBank: false,
        active: false,
        bankType: "SAVINGS",
        bankName: "Verification Bank Two",
        bankAccountNumber: "987654321",
        bankBranch: "Pokhara",
      });
      check(
        "editing a ledger under 1020 keeps the Bank flag on even when unchecked",
        updatedBankLedger.isBank === true &&
          updatedBankLedger.active === false &&
          updatedBankLedger.name === "Verification Bank Ledger Renamed",
        JSON.stringify(updatedBankLedger),
      );
      const bankAfter = await tx.bankAccount.findUniqueOrThrow({
        where: { accountId: bankLedger.id },
      });
      const linkedCount = await tx.bankAccount.count({ where: { accountId: bankLedger.id } });
      check(
        "editing a bank ledger updates its one BankAccount row and keeps its note",
        bankAfter.id === bankBefore.id &&
          linkedCount === 1 &&
          bankAfter.name === "Verification Bank Ledger Renamed" &&
          bankAfter.active === false &&
          bankAfter.bankName === "Verification Bank Two" &&
          bankAfter.accountNumber === "987654321" &&
          bankAfter.branch === "Pokhara" &&
          bankAfter.type === "SAVINGS" &&
          bankAfter.notes === "keep this note",
        JSON.stringify(bankAfter),
      );

      const assetGroup = await save({
        accountKind: "group",
        code: freeCode(1400, 1499),
        name: "Verification Asset Group",
        type: "ASSET",
        classification: "CURRENT_ASSET",
      });
      const movableLedger = await save({
        code: freeCode(1400, 1499),
        name: "Verification Movable Bank",
        parentId: assetGroup.id,
        isBank: true,
        type: "ASSET",
        classification: "CURRENT_ASSET",
        bankType: "WALLET",
        bankName: "Wallet Co",
        bankAccountNumber: "WALLET-1",
      });
      const movableBank = await tx.bankAccount.findUnique({
        where: { accountId: movableLedger.id },
      });
      check(
        "Bank checkbox outside 1020 creates its linked BankAccount",
        movableLedger.isBank && !!movableBank && movableBank.type === "WALLET",
        JSON.stringify({ movableLedger, movableBank }),
      );

      const unbanked = await save({
        id: movableLedger.id,
        code: movableLedger.code,
        name: movableLedger.name,
        parentId: assetGroup.id,
        type: "ASSET",
        classification: "CURRENT_ASSET",
        isBank: false,
      });
      const removedBank = await tx.bankAccount.findUnique({
        where: { accountId: movableLedger.id },
      });
      check(
        "removing the Bank flag outside 1020 deletes its unused BankAccount",
        !unbanked.isBank && removedBank === null,
        JSON.stringify({ unbanked, removedBank }),
      );

      check(
        "moving a ledger under 1020 forces bank details on edit",
        await rejectSave(
          {
            id: movableLedger.id,
            code: freeCode(1021, 1099),
            name: movableLedger.name,
            parentId: bankGroup.id,
            type: bankGroup.type,
            classification: bankGroup.classification,
            isBank: false,
          },
          "Bank account type is required",
        ),
      );

      const postedLedger = await save({
        code: freeCode(1400, 1499),
        name: "Verification Posted Bank",
        parentId: assetGroup.id,
        isBank: true,
        type: "ASSET",
        classification: "CURRENT_ASSET",
        bankType: "CURRENT",
        bankName: "Posted Bank",
        bankAccountNumber: "555666",
      });
      await postJournal(postedLedger.id, "Bank flag removal lock check");
      check(
        "removing the Bank flag from a bank ledger with postings is blocked",
        await rejectSave(
          {
            id: postedLedger.id,
            code: postedLedger.code,
            name: postedLedger.name,
            parentId: assetGroup.id,
            type: "ASSET",
            classification: "CURRENT_ASSET",
            isBank: false,
          },
          "cannot remove the Bank account mark",
        ),
      );
      const postedAfter = await tx.account.findUniqueOrThrow({ where: { id: postedLedger.id } });
      const postedBankAfter = await tx.bankAccount.findUnique({
        where: { accountId: postedLedger.id },
      });
      check(
        "blocked removal keeps the Bank flag and the BankAccount",
        postedAfter.isBank && !!postedBankAfter,
        JSON.stringify({ postedAfter, postedBankAfter }),
      );

      throw new Rollback();
    });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
    rolledBack = true;
  }

  check("verification transaction rolled back", rolledBack);
  const after = await counts();
  check(
    "database counts are unchanged after rollback",
    JSON.stringify(after) === JSON.stringify(before),
    JSON.stringify({ before, after }),
  );

  console.log(`\n${passed} checks passed, ${failures.length} failed`);
  if (failures.length > 0) {
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
