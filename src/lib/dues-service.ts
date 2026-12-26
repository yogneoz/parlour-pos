// Customer due collection (Receipt voucher). Dr Cash/Bank, Cr Accounts Receivable (customer).

import { CODES } from "@/lib/coa";
import { dualDate, nepalToday } from "@/lib/dates";
import { MAX_PAISA, formatNPR } from "@/lib/money";
import { accountIdByCode, audit, postVoucher, type Tx } from "@/lib/accounting/post";
import { partyBalancePaisa } from "@/lib/accounting/parties";

export type CollectDueInput = {
  customerId: string;
  amountPaisa: number;
  mode: "CASH" | "BANK";
  bankAccountId?: string | null;
  note?: string | null;
  userId: string;
  adDate?: Date;
};

export async function collectCustomerDue(tx: Tx, input: CollectDueInput) {
  const { customerId, amountPaisa, mode, bankAccountId = null, userId } = input;

  if (!Number.isInteger(amountPaisa) || amountPaisa <= 0) {
    throw new Error("Enter an amount greater than zero.");
  }
  if (amountPaisa > MAX_PAISA) throw new Error("Amount is too large.");

  const customer = await tx.customer.findUnique({ where: { id: customerId } });
  if (!customer) throw new Error("Customer not found.");
  if (!customer.active) throw new Error(`${customer.name} is inactive.`);

  const outstanding = await partyBalancePaisa(tx, {
    accountCode: CODES.RECEIVABLE,
    partyType: "CUSTOMER",
    partyId: customerId,
  });
  if (outstanding <= 0) throw new Error(`${customer.name} has no outstanding due.`);
  if (amountPaisa > outstanding) {
    throw new Error(`Amount is more than the outstanding due (${formatNPR(outstanding)}).`);
  }

  const arId = await accountIdByCode(tx, CODES.RECEIVABLE);
  const tillId = await accountIdByCode(tx, CODES.CASH_TILL);

  let debitAccountId: string;
  let sessionId: string | null = null;
  if (mode === "CASH") {
    const session = await tx.tillSession.findFirst({ where: { status: "OPEN" } });
    if (!session) throw new Error("Open the till to collect cash.");
    sessionId = session.id;
    debitAccountId = tillId;
  } else if (mode === "BANK") {
    if (!bankAccountId) throw new Error("Choose a bank account.");
    const bank = await tx.bankAccount.findUnique({
      where: { id: bankAccountId },
      include: { account: { select: { active: true } } },
    });
    if (!bank || !bank.active || !bank.account.active) {
      throw new Error("Choose an active bank account.");
    }
    debitAccountId = bank.accountId;
  } else {
    throw new Error("Choose Cash or Bank.");
  }

  const dual = dualDate(input.adDate ?? nepalToday());
  const voucher = await postVoucher(tx, {
    type: "RECEIPT",
    adDate: dual.adDate,
    narration: `Due collection - ${customer.name}`,
    createdById: userId,
    lines: [
      { accountId: debitAccountId, debitPaisa: amountPaisa, creditPaisa: 0 },
      {
        accountId: arId,
        debitPaisa: 0,
        creditPaisa: amountPaisa,
        partyType: "CUSTOMER",
        partyId: customerId,
      },
    ],
  });

  const receipt = await tx.dueReceipt.create({
    data: {
      receiptNo: voucher.voucherNo,
      customerId,
      amountPaisa,
      mode,
      bankAccountId: mode === "BANK" ? bankAccountId : null,
      voucherId: voucher.id,
      adDate: dual.adDate,
      bsDate: dual.bsDate,
      bsFiscalYear: dual.bsFiscalYear,
      note: input.note || null,
      createdById: userId,
    },
  });

  if (mode === "CASH" && sessionId) {
    await tx.tillMovement.create({
      data: {
        tillSessionId: sessionId,
        type: "DUE_COLLECTION",
        amountPaisa,
        accountId: tillId,
        voucherId: voucher.id,
        note: `Due from ${customer.name} (${voucher.voucherNo})`,
        adDate: dual.adDate,
        bsDate: dual.bsDate,
        bsFiscalYear: dual.bsFiscalYear,
        createdById: userId,
      },
    });
  }

  await audit(tx, {
    userId,
    action: "DUE_COLLECT",
    entity: "DueReceipt",
    entityId: receipt.id,
    details: `${voucher.voucherNo}: ${customer.name} paid ${amountPaisa} paisa by ${mode}`,
  });

  return { receipt, voucher };
}
