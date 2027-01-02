// Journal voucher posting service. This is the only path that writes vouchers.
// Posted vouchers are immutable: there is no update or delete function here.

import type { Prisma } from "@prisma/client";
import { assertBalanced, type VoucherLineInput } from "@/lib/accounting/voucher";
import { CODES } from "@/lib/coa";
import { dualDate, nepalToday } from "@/lib/dates";
import { assertOpenFiscalYearForDate } from "@/lib/fiscal-year-lookup";

export type Tx = Prisma.TransactionClient;

type PartyTagType = "CUSTOMER" | "VENDOR" | "STAFF" | "STUDENT";
const PARTY_TAG_TYPES: readonly PartyTagType[] = ["CUSTOMER", "VENDOR", "STAFF", "STUDENT"];
const CONTROL_ACCOUNT_PARTY: Record<string, PartyTagType> = {
  [CODES.RECEIVABLE]: "CUSTOMER",
  [CODES.PAYABLE]: "VENDOR",
  [CODES.CUSTOMER_ADVANCES]: "CUSTOMER",
  [CODES.STAFF_ADVANCES]: "STAFF",
  [CODES.COMMISSION_PAYABLE]: "STAFF",
  [CODES.SALARY_PAYABLE]: "STAFF",
  [CODES.STUDENT_RECEIVABLE]: "STUDENT",
  [CODES.STUDENT_ADVANCES]: "STUDENT",
};

export type PostVoucherInput = {
  type: string;
  adDate: Date;
  narration?: string | null;
  createdById: string;
  lines: VoucherLineInput[];
};

const VOUCHER_PREFIX: Record<string, string> = {
  SALES: "INV",
  RECEIPT: "RCP",
  PAYMENT: "PAY",
  PURCHASE: "PUR",
  CONTRA: "CNT",
  JOURNAL: "JV",
  REVERSAL: "REV",
  CREDIT_NOTE: "CRN",
  DEBIT_NOTE: "DBN",
  STOCK_ADJUSTMENT: "STK",
  TILL_CLOSE: "TCL",
  SALES_RETURN: "SRN",
  PURCHASE_RETURN: "PRN",
  CLOSING: "CLS",
  OPENING: "OPN",
};

/** Next voucher number for a type in a fiscal year, e.g. TCL-2083-0001. */
export async function nextVoucherNo(tx: Tx, type: string, fiscalYear: string): Promise<string> {
  const prefix = VOUCHER_PREFIX[type] ?? "VCH";
  const year = fiscalYear.slice(0, 4);
  const head = `${prefix}-${year}-`;
  const start = head.length + 1; // SQLite substr is 1-indexed
  const rows = await tx.$queryRaw<Array<{ maxNo: number | bigint | null }>>`
    SELECT MAX(CAST(substr("voucherNo", ${start}) AS INTEGER)) AS maxNo
    FROM "Voucher"
    WHERE "type" = ${type}
      AND "bsFiscalYear" = ${fiscalYear}
      AND "voucherNo" LIKE ${`${head}%`}
      AND length(substr("voucherNo", ${start})) > 0
      AND substr("voucherNo", ${start}) NOT GLOB '*[^0-9]*'
  `;
  const rawMax = rows[0]?.maxNo ?? 0;
  const max = Number(rawMax);
  const next = Number.isSafeInteger(max) && max >= 0 ? max + 1 : 1;
  return `${head}${String(next).padStart(4, "0")}`;
}

/**
 * Validate and post a balanced voucher inside the caller's transaction.
 * Throws on imbalance, group/inactive accounts, or missing accounts.
 */
export async function postVoucher(tx: Tx, input: PostVoucherInput) {
  const { totalDebit } = assertBalanced({
    type: input.type,
    narration: input.narration,
    lines: input.lines,
  });

  const accountIds = [...new Set(input.lines.map((l) => l.accountId))];
  const accounts = await tx.account.findMany({
    where: { id: { in: accountIds } },
    select: { id: true, code: true, isGroup: true, active: true },
  });
  if (accounts.length !== accountIds.length) {
    throw new Error("A voucher line refers to an account that does not exist.");
  }
  if (accounts.some((a) => a.isGroup)) {
    throw new Error("Cannot post to a group account. Choose a ledger account.");
  }
  if (accounts.some((a) => !a.active)) {
    throw new Error("Cannot post to an inactive account.");
  }

  // Party tags must be complete, valid and correct for every control account.
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const partyIds: Record<PartyTagType, Set<string>> = {
    CUSTOMER: new Set(),
    VENDOR: new Set(),
    STAFF: new Set(),
    STUDENT: new Set(),
  };
  for (const line of input.lines) {
    const tagRaw = (line.partyType ?? null) as string | null;
    const tagId = line.partyId ?? null;
    if ((tagRaw === null) !== (tagId === null || tagId === "")) {
      throw new Error("A party-tagged voucher line needs both a party type and a party id.");
    }
    const account = accountById.get(line.accountId)!;
    const required = CONTROL_ACCOUNT_PARTY[account.code];
    if (required && (tagRaw !== required || !tagId)) {
      throw new Error(`Account ${account.code} needs a ${required} party tag.`);
    }
    if (tagRaw !== null) {
      if (!PARTY_TAG_TYPES.includes(tagRaw as PartyTagType)) {
        throw new Error("A voucher line has an unknown party type.");
      }
      if (!tagId) {
        throw new Error("A party-tagged voucher line needs both a party type and a party id.");
      }
      partyIds[tagRaw as PartyTagType].add(tagId);
    }
  }
  const [customers, vendors, staff, students] = await Promise.all([
    partyIds.CUSTOMER.size
      ? tx.customer.findMany({
          where: { id: { in: [...partyIds.CUSTOMER] } },
          select: { id: true },
        })
      : [],
    partyIds.VENDOR.size
      ? tx.vendor.findMany({
          where: { id: { in: [...partyIds.VENDOR] } },
          select: { id: true },
        })
      : [],
    partyIds.STAFF.size
      ? tx.staff.findMany({
          where: { id: { in: [...partyIds.STAFF] } },
          select: { id: true },
        })
      : [],
    partyIds.STUDENT.size
      ? tx.student.findMany({
          where: { id: { in: [...partyIds.STUDENT] } },
          select: { id: true },
        })
      : [],
  ]);
  const partyChecks: Array<[PartyTagType, Set<string>, number, string]> = [
    ["CUSTOMER", partyIds.CUSTOMER, customers.length, "customer"],
    ["VENDOR", partyIds.VENDOR, vendors.length, "vendor"],
    ["STAFF", partyIds.STAFF, staff.length, "staff member"],
    ["STUDENT", partyIds.STUDENT, students.length, "student"],
  ];
  for (const [, ids, found, label] of partyChecks) {
    if (ids.size !== found) {
      throw new Error(`A voucher line refers to a ${label} that does not exist.`);
    }
  }

  const { adDate, bsDate } = dualDate(input.adDate);
  const fiscalYear = await assertOpenFiscalYearForDate(tx, adDate);
  const voucherNo = await nextVoucherNo(tx, input.type, fiscalYear.name);

  return tx.voucher.create({
    data: {
      voucherNo,
      type: input.type,
      adDate,
      bsDate,
      bsFiscalYear: fiscalYear.name,
      fiscalYearId: fiscalYear.id,
      narration: input.narration ?? null,
      totalPaisa: totalDebit,
      createdById: input.createdById,
      lines: {
        create: input.lines.map((l) => ({
          accountId: l.accountId,
          debitPaisa: l.debitPaisa,
          creditPaisa: l.creditPaisa,
          partyType: l.partyType ?? null,
          partyId: l.partyId ?? null,
          narration: l.narration ?? null,
        })),
      },
    },
    include: { lines: true },
  });
}

export async function audit(
  tx: Tx,
  entry: {
    userId?: string | null;
    action: string;
    entity: string;
    entityId?: string | null;
    details?: string | null;
  },
): Promise<void> {
  await tx.auditLog.create({
    data: {
      userId: entry.userId ?? null,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      details: entry.details ?? null,
    },
  });
}

export async function accountIdByCode(tx: Tx, code: string): Promise<string> {
  const account = await tx.account.findUnique({ where: { code }, select: { id: true } });
  if (!account) throw new Error(`System account ${code} is missing. Run the seed.`);
  return account.id;
}

/**
 * Post a REVERSAL voucher that swaps every debit and credit of an original voucher,
 * then mark the original as REVERSED. This is the only permitted change to a posted voucher.
 * Domain side effects (stock, dues, till) must be handled by the caller.
 */
export async function reverseVoucher(
  tx: Tx,
  input: { voucherId: string; userId: string; adDate?: Date; narration?: string },
) {
  const original = await tx.voucher.findUnique({
    where: { id: input.voucherId },
    include: { lines: true },
  });
  if (!original) throw new Error("Voucher not found.");
  if (original.status === "REVERSED") throw new Error("This voucher is already reversed.");
  if (original.type === "REVERSAL") throw new Error("A reversal voucher cannot be reversed.");
  if (original.type === "CLOSING") throw new Error("A year-end closing voucher cannot be reversed.");
  const lockedYear = await tx.fiscalYearClose.findUnique({
    where: { fiscalYear: original.bsFiscalYear },
    select: { fiscalYear: true },
  });
  const linkedYear = original.fiscalYearId
    ? await tx.fiscalYear.findUnique({
        where: { id: original.fiscalYearId },
        select: { name: true, status: true },
      })
    : null;
  if (lockedYear || linkedYear?.status === "CLOSED") {
    throw new Error(
      `Cannot reverse ${original.voucherNo}: fiscal year ${lockedYear?.fiscalYear ?? linkedYear?.name} is closed.`,
    );
  }

  const reversal = await postVoucher(tx, {
    type: "REVERSAL",
    adDate: input.adDate ?? nepalToday(),
    narration: input.narration ?? `Reversal of ${original.voucherNo}`,
    createdById: input.userId,
    lines: original.lines.map((l) => ({
      accountId: l.accountId,
      debitPaisa: l.creditPaisa,
      creditPaisa: l.debitPaisa,
      partyType:
        l.partyType === "CUSTOMER" || l.partyType === "VENDOR" || l.partyType === "STAFF" || l.partyType === "STUDENT"
          ? l.partyType
          : null,
      partyId: l.partyId,
      narration: l.narration,
    })),
  });

  await tx.voucher.update({
    where: { id: original.id },
    data: { status: "REVERSED", reversedById: reversal.id },
  });
  await audit(tx, {
    userId: input.userId,
    action: "VOUCHER_REVERSE",
    entity: "Voucher",
    entityId: original.id,
    details: `${original.voucherNo} reversed by ${reversal.voucherNo}`,
  });
  return reversal;
}
