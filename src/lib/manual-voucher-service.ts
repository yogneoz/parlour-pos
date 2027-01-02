// Manual journal, expense, credit note and debit note posting. Takes the caller's transaction.
//
// - JOURNAL voucher: any balanced debit/credit lines (prefix JV).
// - EXPENSE voucher: PAYMENT voucher (prefix PAY) with at least one debit on an expense
//   or cost-of-sales account.
// - CREDIT_NOTE (prefix CRN) and DEBIT_NOTE (prefix DBN): balanced vouchers for returns and
//   adjustments; they do not change stock quantities.
// - Party: required when a line uses Accounts Receivable (1100) for a customer or Accounts
//   Payable (2000) for a vendor, so party sub-ledgers stay correct. A voucher cannot mix both.
// - Cash in Till (1000) is not allowed here: till cash must go through the till service so
//   the drawer and the ledger stay matched.
// - Other control accounts (customer advances, staff advances/payables, student accounts) and
//   QR settlement bank accounts are not allowed here: use their own transaction screens.

import { postVoucher, audit, type Tx } from "@/lib/accounting/post";
import { CODES } from "@/lib/coa";
import { formatNPR, MAX_PAISA } from "@/lib/money";

export const MANUAL_VOUCHER_BLOCKED_ACCOUNT_CODES: readonly string[] = [
  CODES.CUSTOMER_ADVANCES,
  CODES.STUDENT_RECEIVABLE,
  CODES.STAFF_ADVANCES,
  CODES.COMMISSION_PAYABLE,
  CODES.SALARY_PAYABLE,
  CODES.STUDENT_ADVANCES,
];

export type ManualVoucherKind = "JOURNAL" | "EXPENSE" | "CREDIT_NOTE" | "DEBIT_NOTE";

const VOUCHER_TYPES: Record<ManualVoucherKind, string> = {
  JOURNAL: "JOURNAL",
  EXPENSE: "PAYMENT",
  CREDIT_NOTE: "CREDIT_NOTE",
  DEBIT_NOTE: "DEBIT_NOTE",
};

const KIND_LABELS: Record<ManualVoucherKind, string> = {
  JOURNAL: "Journal",
  EXPENSE: "Expense",
  CREDIT_NOTE: "Credit Note",
  DEBIT_NOTE: "Debit Note",
};

export type ManualVoucherParty = {
  type: "CUSTOMER" | "VENDOR";
  id: string;
};

export type ManualVoucherLineInput = {
  accountId: string;
  debitPaisa: number;
  creditPaisa: number;
};

export type PostManualVoucherInput = {
  kind: ManualVoucherKind;
  adDate: Date;
  narration: string;
  party?: ManualVoucherParty | null;
  lines: ManualVoucherLineInput[];
  userId: string;
};

export async function postManualVoucher(tx: Tx, input: PostManualVoucherInput) {
  const { kind, adDate, narration, party = null, lines, userId } = input;

  if (!(kind in VOUCHER_TYPES)) {
    throw new Error("Choose Journal, Expense, Credit Note or Debit Note voucher.");
  }
  const text = (narration ?? "").trim();
  if (!text) throw new Error("Narration is required.");
  if (text.length > 300) throw new Error("Narration must be at most 300 characters.");

  if (!Array.isArray(lines) || lines.length < 2) {
    throw new Error("A voucher needs at least two lines.");
  }

  let totalDebit = 0;
  let totalCredit = 0;
  const cleaned = lines.map((line, index) => {
    const n = index + 1;
    const accountId = typeof line?.accountId === "string" ? line.accountId.trim() : "";
    if (!accountId) throw new Error(`Line ${n}: choose an account.`);
    const debitPaisa = line.debitPaisa;
    const creditPaisa = line.creditPaisa;
    if (
      !Number.isInteger(debitPaisa) ||
      !Number.isInteger(creditPaisa) ||
      debitPaisa < 0 ||
      creditPaisa < 0
    ) {
      throw new Error(`Line ${n}: enter valid debit and credit amounts.`);
    }
    if (debitPaisa > MAX_PAISA || creditPaisa > MAX_PAISA) {
      throw new Error(`Line ${n}: amount is too large.`);
    }
    if (debitPaisa > 0 && creditPaisa > 0) {
      throw new Error(`Line ${n}: enter either a debit or a credit, not both.`);
    }
    if (debitPaisa === 0 && creditPaisa === 0) {
      throw new Error(`Line ${n}: enter a debit or a credit amount.`);
    }
    if (totalDebit > MAX_PAISA - debitPaisa || totalCredit > MAX_PAISA - creditPaisa) {
      throw new Error("Voucher total is too large.");
    }
    totalDebit += debitPaisa;
    totalCredit += creditPaisa;
    return { accountId, debitPaisa, creditPaisa };
  });

  if (totalDebit !== totalCredit) {
    throw new Error(
      `Voucher is not balanced: debit ${formatNPR(totalDebit)}, credit ${formatNPR(totalCredit)}.`,
    );
  }

  const accountIds = [...new Set(cleaned.map((l) => l.accountId))];
  const accounts = await tx.account.findMany({
    where: { id: { in: accountIds } },
    select: {
      id: true,
      code: true,
      type: true,
      isGroup: true,
      isTill: true,
      active: true,
      bankAccount: { select: { type: true } },
    },
  });
  if (accounts.length !== accountIds.length) {
    throw new Error("A line refers to an account that does not exist.");
  }
  if (accounts.some((a) => a.isGroup)) {
    throw new Error("Cannot post to a group account. Choose a ledger account.");
  }
  if (accounts.some((a) => !a.active)) {
    throw new Error("Cannot post to an inactive account.");
  }
  if (accounts.some((a) => a.isTill || a.code === CODES.CASH_TILL)) {
    throw new Error(
      "Do not post directly to Cash in Till. Use Till → Cash out or Cash in so the drawer and ledger stay matched.",
    );
  }
  const blockedAccount = accounts.find((a) =>
    MANUAL_VOUCHER_BLOCKED_ACCOUNT_CODES.includes(a.code),
  );
  if (blockedAccount) {
    throw new Error(
      `Account ${blockedAccount.code} is controlled by its own transaction screen and cannot be posted from a manual voucher.`,
    );
  }
  if (accounts.some((a) => a.bankAccount?.type === "QR_SETTLEMENT")) {
    throw new Error(
      "Do not post directly to a QR settlement account. QR collections are settled from the Settlements page.",
    );
  }
  const accountById = new Map(accounts.map((a) => [a.id, a]));

  if (kind === "EXPENSE") {
    const hasExpenseDebit = cleaned.some(
      (l) =>
        l.debitPaisa > 0 &&
        (accountById.get(l.accountId)?.type === "EXPENSE" ||
          accountById.get(l.accountId)?.type === "COGS"),
    );
    if (!hasExpenseDebit) {
      throw new Error("An expense voucher needs at least one debit line on an expense or cost account.");
    }
  }

  const receivable = accounts.find((a) => a.code === CODES.RECEIVABLE);
  const payable = accounts.find((a) => a.code === CODES.PAYABLE);
  const touchesReceivable =
    !!receivable && cleaned.some((l) => l.accountId === receivable.id);
  const touchesPayable = !!payable && cleaned.some((l) => l.accountId === payable.id);

  let partyType: "CUSTOMER" | "VENDOR" | null = null;
  let partyId: string | null = null;
  let partyName = "";
  let partyAccountId: string | null = null;
  if (party) {
    if (party.type !== "CUSTOMER" && party.type !== "VENDOR") {
      throw new Error("Choose Customer or Vendor as the party type.");
    }
    if (!party.id) throw new Error("Choose a party or leave it empty.");
  }
  if (touchesReceivable && touchesPayable) {
    throw new Error(
      "A manual voucher cannot mix Accounts Receivable (1100) and Accounts Payable (2000).",
    );
  }
  if (party && party.type === "CUSTOMER") {
    const customer = await tx.customer.findUnique({
      where: { id: party.id },
      select: { id: true, name: true, active: true },
    });
    if (!customer || !customer.active) {
      throw new Error("Choose an active customer, or leave the party empty.");
    }
    if (!receivable || !touchesReceivable) {
      throw new Error("A customer party needs a line on Accounts Receivable (1100).");
    }
    partyType = "CUSTOMER";
    partyId = customer.id;
    partyName = customer.name;
    partyAccountId = receivable.id;
  } else if (party && party.type === "VENDOR") {
    const vendor = await tx.vendor.findUnique({
      where: { id: party.id },
      select: { id: true, name: true, active: true },
    });
    if (!vendor || !vendor.active) {
      throw new Error("Choose an active vendor, or leave the party empty.");
    }
    if (!payable || !touchesPayable) {
      throw new Error("A vendor party needs a line on Accounts Payable (2000).");
    }
    partyType = "VENDOR";
    partyId = vendor.id;
    partyName = vendor.name;
    partyAccountId = payable.id;
  } else if (touchesReceivable) {
    throw new Error("Choose a Customer party for Accounts Receivable (1100) lines.");
  } else if (touchesPayable) {
    throw new Error("Choose a Vendor party for Accounts Payable (2000) lines.");
  }

  const voucher = await postVoucher(tx, {
    type: VOUCHER_TYPES[kind],
    adDate,
    narration: text,
    createdById: userId,
    lines: cleaned.map((l) => ({
      accountId: l.accountId,
      debitPaisa: l.debitPaisa,
      creditPaisa: l.creditPaisa,
      partyType: partyAccountId && l.accountId === partyAccountId ? partyType : null,
      partyId: partyAccountId && l.accountId === partyAccountId ? partyId : null,
    })),
  });

  await audit(tx, {
    userId,
    action: "VOUCHER_POST",
    entity: "Voucher",
    entityId: voucher.id,
    details: `${voucher.voucherNo}: ${KIND_LABELS[kind]} voucher ${totalDebit} paisa posted${
      partyName ? `, party ${partyName}` : ""
    }`,
  });

  return voucher;
}
