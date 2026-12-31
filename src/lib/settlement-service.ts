// QR / wallet settlement service.
// Pending collections are posted sales and due receipts paid into a QR_SETTLEMENT
// bank account. Recording a settlement posts a JOURNAL voucher that moves the money
// from the QR settlement clearing account to an actual bank account and records any
// provider fee, then links the settled sale payments and due receipts to the settlement.

import type { Prisma } from "@prisma/client";
import { CODES } from "@/lib/coa";
import { dualDate, nepalToday } from "@/lib/dates";
import { MAX_PAISA, formatNPR } from "@/lib/money";
import { accountIdByCode, audit, postVoucher, type Tx } from "@/lib/accounting/post";
import { isProviderCode, providerLabel } from "@/lib/payments";

export type QrCollectionReader = Pick<Prisma.TransactionClient, "salePayment" | "dueReceipt">;

export type PendingQrCollectionGroup = {
  key: string;
  sourceBankAccountId: string;
  sourceBankAccountName: string;
  bsDate: string;
  /** Provider stored on the sale payments, or null for due receipts / sales without a provider. */
  provider: string | null;
  salesCount: number;
  receiptsCount: number;
  count: number;
  grossPaisa: number;
  /** Provider fees already posted to Bank Charges when the sales were posted. */
  postedFeePaisa: number;
  /** Amount currently sitting in the QR settlement ledger for these collections. */
  netPaisa: number;
};

export function pendingGroupKey(
  sourceBankAccountId: string,
  bsDate: string,
  provider: string | null,
): string {
  return `${sourceBankAccountId}|${bsDate}|${provider ?? ""}`;
}

/**
 * List all unsettled QR collections paid into QR_SETTLEMENT bank accounts. Sales and
 * due receipts are grouped by settlement account, collection BS date and provider.
 * Sale payments with a provider form provider groups; due receipts and sales without a
 * provider form the unspecified group, where the provider is chosen at settlement.
 */
export async function listPendingQrCollections(
  db: QrCollectionReader,
): Promise<PendingQrCollectionGroup[]> {
  const [salePayments, dueReceipts] = await Promise.all([
    db.salePayment.findMany({
      where: {
        mode: "BANK",
        settlementId: null,
        bankAccount: { type: "QR_SETTLEMENT" },
        sale: { voucher: { status: { not: "REVERSED" } } },
      },
      select: {
        amountPaisa: true,
        feePaisa: true,
        provider: true,
        bankAccountId: true,
        bankAccount: { select: { name: true } },
        sale: { select: { bsDate: true } },
      },
    }),
    db.dueReceipt.findMany({
      where: {
        mode: "BANK",
        settlementId: null,
        bankAccount: { type: "QR_SETTLEMENT" },
        voucher: { status: { not: "REVERSED" } },
      },
      select: {
        amountPaisa: true,
        bankAccountId: true,
        bankAccount: { select: { name: true } },
        bsDate: true,
      },
    }),
  ]);

  const groupMap = new Map<string, PendingQrCollectionGroup>();
  const getGroup = (
    sourceBankAccountId: string,
    sourceBankAccountName: string,
    bsDate: string,
    provider: string | null,
  ) => {
    const key = pendingGroupKey(sourceBankAccountId, bsDate, provider);
    let group = groupMap.get(key);
    if (!group) {
      group = {
        key,
        sourceBankAccountId,
        sourceBankAccountName,
        bsDate,
        provider,
        salesCount: 0,
        receiptsCount: 0,
        count: 0,
        grossPaisa: 0,
        postedFeePaisa: 0,
        netPaisa: 0,
      };
      groupMap.set(key, group);
    }
    return group;
  };

  for (const p of salePayments) {
    if (!p.bankAccountId || !p.bankAccount) continue;
    const group = getGroup(p.bankAccountId, p.bankAccount.name, p.sale.bsDate, p.provider ?? null);
    group.salesCount += 1;
    group.count += 1;
    group.grossPaisa += p.amountPaisa;
    group.postedFeePaisa += p.feePaisa;
  }
  for (const r of dueReceipts) {
    if (!r.bankAccountId || !r.bankAccount) continue;
    const group = getGroup(r.bankAccountId, r.bankAccount.name, r.bsDate, null);
    group.receiptsCount += 1;
    group.count += 1;
    group.grossPaisa += r.amountPaisa;
  }
  for (const group of groupMap.values()) {
    group.netPaisa = group.grossPaisa - group.postedFeePaisa;
  }

  return [...groupMap.values()].sort((a, b) => {
    if (a.bsDate !== b.bsDate) return a.bsDate < b.bsDate ? 1 : -1;
    if (a.sourceBankAccountName !== b.sourceBankAccountName) {
      return a.sourceBankAccountName.localeCompare(b.sourceBankAccountName);
    }
    const aLabel = a.provider ? providerLabel(a.provider) : "\uffff";
    const bLabel = b.provider ? providerLabel(b.provider) : "\uffff";
    return aLabel.localeCompare(bLabel);
  });
}

export type RecordSettlementInput = {
  provider: string;
  adDate?: Date;
  sourceBankAccountId: string;
  collectionBsDate: string;
  /** Provider of the pending sale group; null/empty settles due receipts and sales with no provider. */
  collectionProvider?: string | null;
  bankAccountId: string;
  grossPaisa: number;
  feePaisa: number;
  reference?: string | null;
  note?: string | null;
  userId: string;
};

export async function recordSettlement(tx: Tx, input: RecordSettlementInput) {
  const provider = input.provider.trim();
  if (!isProviderCode(provider)) throw new Error("Choose a valid QR / wallet provider.");

  const collectionProvider = (input.collectionProvider ?? "").trim();
  if (collectionProvider && !isProviderCode(collectionProvider)) {
    throw new Error("Choose a valid QR / wallet provider for the collection group.");
  }
  if (collectionProvider && collectionProvider !== provider) {
    throw new Error("The settlement provider must match the provider on the pending sale payments.");
  }

  const collectionBsDate = input.collectionBsDate.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(collectionBsDate)) {
    throw new Error("Choose a pending QR collection group.");
  }

  const source = await tx.bankAccount.findUnique({
    where: { id: input.sourceBankAccountId },
    include: { account: { select: { active: true } } },
  });
  if (!source || source.type !== "QR_SETTLEMENT") {
    throw new Error("Choose a QR settlement account.");
  }
  if (!source.account.active) {
    throw new Error("The QR settlement ledger is inactive.");
  }

  const [saleRows, receiptRows] = await Promise.all([
    tx.salePayment.findMany({
      where: {
        mode: "BANK",
        settlementId: null,
        bankAccountId: source.id,
        provider: collectionProvider || null,
        sale: {
          bsDate: collectionBsDate,
          voucher: { status: { not: "REVERSED" } },
        },
      },
      select: { id: true, amountPaisa: true, feePaisa: true },
    }),
    collectionProvider
      ? Promise.resolve([])
      : tx.dueReceipt.findMany({
          where: {
            mode: "BANK",
            settlementId: null,
            bankAccountId: source.id,
            bsDate: collectionBsDate,
            voucher: { status: { not: "REVERSED" } },
          },
          select: { id: true, amountPaisa: true },
        }),
  ]);
  if (saleRows.length === 0 && receiptRows.length === 0) {
    throw new Error("No pending QR collections found for this group. Reload the page and try again.");
  }

  const gross = saleRows.reduce((s, r) => s + r.amountPaisa, 0) + receiptRows.reduce((s, r) => s + r.amountPaisa, 0);
  const postedFee = saleRows.reduce((s, r) => s + r.feePaisa, 0);
  if (!Number.isInteger(input.grossPaisa) || input.grossPaisa <= 0) {
    throw new Error("Enter a gross amount greater than zero.");
  }
  if (input.grossPaisa !== gross) {
    throw new Error(`Gross amount must match the pending collections (${formatNPR(gross)}).`);
  }
  if (gross > MAX_PAISA) throw new Error("Gross amount is too large.");

  const fee = input.feePaisa;
  if (!Number.isInteger(fee) || fee < 0) {
    throw new Error("Fee must be zero or more.");
  }
  if (fee < postedFee) {
    throw new Error(`Fee must be at least the fee already posted at sale (${formatNPR(postedFee)}).`);
  }
  if (fee >= gross) throw new Error("Fee must be less than the gross amount.");
  const net = gross - fee;
  if (net > MAX_PAISA) throw new Error("Net amount is too large.");
  const additionalFee = fee - postedFee;
  const sourceCredit = gross - postedFee;

  const bank = await tx.bankAccount.findUnique({
    where: { id: input.bankAccountId },
    include: { account: { select: { active: true } } },
  });
  if (!bank || !bank.active || !bank.account.active) {
    throw new Error("Choose an active bank account.");
  }
  if (bank.type !== "CURRENT" && bank.type !== "SAVINGS") {
    throw new Error("Settlement must go to an actual bank account (current or savings).");
  }

  const reference = (input.reference ?? "").trim();
  if (reference.length > 80) throw new Error("Reference must be at most 80 characters.");
  const note = (input.note ?? "").trim();
  if (note.length > 300) throw new Error("Note must be at most 300 characters.");

  const dual = dualDate(input.adDate ?? nepalToday());
  const head = `SET-${dual.bsFiscalYear.slice(0, 4)}-`;
  const existing = await tx.paymentSettlement.findMany({
    where: { settlementNo: { startsWith: head } },
    select: { settlementNo: true },
  });
  let max = 0;
  for (const row of existing) {
    const n = Number(row.settlementNo.slice(head.length));
    if (Number.isInteger(n) && n > max) max = n;
  }
  const settlementNo = `${head}${String(max + 1).padStart(4, "0")}`;

  const lines = [
    { accountId: bank.accountId, debitPaisa: net, creditPaisa: 0 },
    ...(additionalFee > 0
      ? [
          {
            accountId: await accountIdByCode(tx, CODES.BANK_CHARGES),
            debitPaisa: additionalFee,
            creditPaisa: 0,
          },
        ]
      : []),
    { accountId: source.accountId, debitPaisa: 0, creditPaisa: sourceCredit },
  ];
  const voucher = await postVoucher(tx, {
    type: "JOURNAL",
    adDate: dual.adDate,
    narration: `QR settlement ${settlementNo} - ${providerLabel(provider)} to ${bank.name}`,
    createdById: input.userId,
    lines,
  });

  const settlement = await tx.paymentSettlement.create({
    data: {
      settlementNo,
      provider,
      adDate: dual.adDate,
      bsDate: dual.bsDate,
      bsFiscalYear: dual.bsFiscalYear,
      grossPaisa: gross,
      feePaisa: fee,
      netPaisa: net,
      sourceBankAccountId: source.id,
      bankAccountId: bank.id,
      voucherId: voucher.id,
      reference: reference || null,
      note: note || null,
      createdById: input.userId,
    },
    include: { voucher: true },
  });

  const linkedSales = await tx.salePayment.updateMany({
    where: { id: { in: saleRows.map((r) => r.id) }, settlementId: null },
    data: { settlementId: settlement.id },
  });
  const linkedReceipts = await tx.dueReceipt.updateMany({
    where: { id: { in: receiptRows.map((r) => r.id) }, settlementId: null },
    data: { settlementId: settlement.id },
  });
  if (linkedSales.count !== saleRows.length || linkedReceipts.count !== receiptRows.length) {
    throw new Error("Pending QR collections changed. Reload the page and try again.");
  }

  await audit(tx, {
    userId: input.userId,
    action: "SETTLEMENT_RECORD",
    entity: "PaymentSettlement",
    entityId: settlement.id,
    details:
      `${settlementNo} (${voucher.voucherNo}): ${providerLabel(provider)} gross ${gross}, fee ${fee}, ` +
      `net ${net} paisa from ${source.name} to ${bank.name}; settled ${saleRows.length} sale payment(s) ` +
      `and ${receiptRows.length} due receipt(s)`,
  });

  return settlement;
}
