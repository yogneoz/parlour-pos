// QR / wallet provider settlement records. A sale already credits the bank ledger
// with the net amount (payment amount minus provider fee, fee posted to 6050 Bank
// Charges). Registering a settlement here records that the provider paid the money
// into the shop bank account, with the provider statement reference.

import { dualDate, nepalToday } from "@/lib/dates";
import { MAX_PAISA } from "@/lib/money";
import { audit, type Tx } from "@/lib/accounting/post";
import { isProviderCode, providerLabel } from "@/lib/payments";

export type RecordSettlementInput = {
  provider: string;
  adDate?: Date;
  grossPaisa: number;
  feePaisa: number;
  bankAccountId: string;
  reference?: string | null;
  note?: string | null;
  userId: string;
};

export async function recordSettlement(tx: Tx, input: RecordSettlementInput) {
  const provider = input.provider.trim();
  if (!isProviderCode(provider)) throw new Error("Choose a valid QR / wallet provider.");
  const gross = input.grossPaisa;
  const fee = input.feePaisa;
  if (!Number.isInteger(gross) || gross <= 0) {
    throw new Error("Enter a gross amount greater than zero.");
  }
  if (gross > MAX_PAISA) throw new Error("Gross amount is too large.");
  if (!Number.isInteger(fee) || fee < 0) throw new Error("Fee must be zero or more.");
  if (fee >= gross) throw new Error("Fee must be less than the gross amount.");
  const net = gross - fee;

  const bank = await tx.bankAccount.findUnique({
    where: { id: input.bankAccountId },
    include: { account: { select: { active: true } } },
  });
  if (!bank || !bank.active || !bank.account.active) {
    throw new Error("Choose an active bank account.");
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
      bankAccountId: bank.id,
      reference: reference || null,
      note: note || null,
      createdById: input.userId,
    },
  });

  await audit(tx, {
    userId: input.userId,
    action: "SETTLEMENT_RECORD",
    entity: "PaymentSettlement",
    entityId: settlement.id,
    details: `${settlementNo}: ${providerLabel(provider)} gross ${gross}, fee ${fee}, net ${net} paisa to ${bank.name}`,
  });

  return settlement;
}
