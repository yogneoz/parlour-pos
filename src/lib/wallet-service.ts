// Customer wallet (prepaid packages / advances / gift credit).
// Top-up: Dr Cash in Till or Bank / Cr Customer Advances & Package Liabilities (2100).
// Sale payment with WALLET debits 2100 in sales-service. Reversals restore the wallet
// balance in reversal-service.

import { CODES } from "@/lib/coa";
import { dualDate, nepalToday } from "@/lib/dates";
import { formatNPR, MAX_PAISA } from "@/lib/money";
import { accountIdByCode, audit, postVoucher, type Tx } from "@/lib/accounting/post";
import { assertRegularBankForDirectPayment } from "@/lib/bank-account-guards";

export type WalletTopUpInput = {
  customerId: string;
  amountPaisa: number;
  mode: "CASH" | "BANK";
  bankAccountId?: string | null;
  note?: string | null;
  adDate?: Date;
  userId: string;
};

export async function topUpWallet(tx: Tx, input: WalletTopUpInput) {
  const { customerId, amountPaisa, mode, bankAccountId = null, userId } = input;
  if (!Number.isInteger(amountPaisa) || amountPaisa <= 0) {
    throw new Error("Enter a top-up amount greater than zero.");
  }
  if (amountPaisa > MAX_PAISA) throw new Error("Amount is too large.");
  if (mode !== "CASH" && mode !== "BANK") throw new Error("Choose Cash or Bank for the top-up.");

  const customer = await tx.customer.findUnique({ where: { id: customerId } });
  if (!customer) throw new Error("Customer not found.");
  if (!customer.active) throw new Error(`${customer.name} is inactive.`);

  const dual = dualDate(input.adDate ?? nepalToday());
  const advancesId = await accountIdByCode(tx, CODES.CUSTOMER_ADVANCES);
  const tillId = await accountIdByCode(tx, CODES.CASH_TILL);

  let debitAccountId: string;
  let openTill: { id: string } | null = null;
  let bank: { id: string; name: string; accountId: string } | null = null;
  if (mode === "CASH") {
    openTill = await tx.tillSession.findFirst({ where: { status: "OPEN" }, select: { id: true } });
    if (!openTill) throw new Error("Open the till first for a cash top-up.");
    debitAccountId = tillId;
  } else {
    if (!bankAccountId) throw new Error("Choose a bank account.");
    const row = await tx.bankAccount.findUnique({
      where: { id: bankAccountId },
      include: { account: { select: { active: true } } },
    });
    if (!row || !row.active || !row.account.active) {
      throw new Error("Choose an active bank account.");
    }
    assertRegularBankForDirectPayment(row);
    bank = { id: row.id, name: row.name, accountId: row.accountId };
    debitAccountId = row.accountId;
  }

  const voucher = await postVoucher(tx, {
    type: "RECEIPT",
    adDate: dual.adDate,
    narration: `Wallet top-up - ${customer.name}`,
    createdById: userId,
    lines: [
      { accountId: debitAccountId, debitPaisa: amountPaisa, creditPaisa: 0 },
      {
        accountId: advancesId,
        debitPaisa: 0,
        creditPaisa: amountPaisa,
        partyType: "CUSTOMER",
        partyId: customer.id,
      },
    ],
  });

  const wallet = await tx.customerWallet.upsert({
    where: { customerId: customer.id },
    update: { balancePaisa: { increment: amountPaisa } },
    create: { customerId: customer.id, balancePaisa: amountPaisa },
  });

  const transaction = await tx.walletTransaction.create({
    data: {
      customerId: customer.id,
      type: "TOPUP",
      amountPaisa,
      balanceAfterPaisa: wallet.balancePaisa,
      mode,
      bankAccountId: bank?.id ?? null,
      note: input.note?.trim() || null,
      voucherId: voucher.id,
      adDate: dual.adDate,
      bsDate: dual.bsDate,
      bsFiscalYear: dual.bsFiscalYear,
      createdById: userId,
    },
  });

  if (mode === "CASH" && openTill) {
    await tx.tillMovement.create({
      data: {
        tillSessionId: openTill.id,
        type: "CASH_IN",
        amountPaisa,
        accountId: advancesId,
        voucherId: voucher.id,
        note: `Wallet top-up ${voucher.voucherNo} - ${customer.name}`,
        adDate: dual.adDate,
        bsDate: dual.bsDate,
        bsFiscalYear: dual.bsFiscalYear,
        createdById: userId,
      },
    });
  }

  await audit(tx, {
    userId,
    action: "WALLET_TOPUP",
    entity: "WalletTransaction",
    entityId: transaction.id,
    details: `${voucher.voucherNo}: ${customer.name} top-up ${formatNPR(amountPaisa)} by ${mode}, balance ${formatNPR(wallet.balancePaisa)}`,
  });

  return { transaction, voucher, balancePaisa: wallet.balancePaisa };
}

/** Current wallet balance for a customer (0 when no wallet row exists yet). */
export async function walletBalancePaisa(tx: Tx, customerId: string): Promise<number> {
  const wallet = await tx.customerWallet.findUnique({ where: { customerId } });
  return wallet?.balancePaisa ?? 0;
}
