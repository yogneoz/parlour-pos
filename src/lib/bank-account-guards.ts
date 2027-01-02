// Guard bank account changes that would corrupt QR settlement history or expose
// historical bank payments as pending QR collections.

import type { Tx } from "@/lib/accounting/post";

export type BankChangeFacts = {
  existingType: string;
  nextType: string;
  existingActive: boolean;
  nextActive: boolean;
  paymentCount: number;
  pendingCount: number;
  settlementSourceCount: number;
  settlementDestinationCount: number;
};

/** QR settlement accounts only receive QR sale and due collections and settle through Settlements. */
export function assertRegularBankForDirectPayment(bank: {
  type: string;
  name?: string | null;
}): void {
  if (bank.type === "QR_SETTLEMENT") {
    throw new Error(
      "QR settlement accounts are only for QR collections. Choose a regular bank account, or use the Settlements page.",
    );
  }
}

/** Return a user-facing block reason, or null when the change is safe. */
export function bankChangeBlockReason(f: BankChangeFacts): string | null {
  const wasQr = f.existingType === "QR_SETTLEMENT";
  const isQr = f.nextType === "QR_SETTLEMENT";
  if (!wasQr && isQr && (f.paymentCount > 0 || f.settlementDestinationCount > 0)) {
    return "This bank account has payment or settlement history. Create a new QR settlement account instead of changing its type.";
  }
  if (
    wasQr &&
    !isQr &&
    (f.paymentCount > 0 || f.settlementSourceCount > 0 || f.settlementDestinationCount > 0)
  ) {
    return "This QR settlement account has collection or settlement history. Create a new account instead of changing its type.";
  }
  if (wasQr && f.existingActive && !f.nextActive && f.pendingCount > 0) {
    return "This QR settlement account has unsettled QR collections. Record those settlements before deactivating it.";
  }
  return null;
}

/** Check the database facts for an existing bank account update and throw on a blocked change. */
export async function assertBankAccountChangeAllowed(
  tx: Tx,
  input: {
    id: string;
    existingType: string;
    nextType: string;
    existingActive: boolean;
    nextActive: boolean;
  },
): Promise<void> {
  const typeChanged = input.existingType !== input.nextType;
  const deactivating = input.existingActive && !input.nextActive;
  if (!typeChanged && !deactivating) return;

  const wasQr = input.existingType === "QR_SETTLEMENT";
  const isQr = input.nextType === "QR_SETTLEMENT";
  // Only changes that add, remove or deactivate a QR settlement account can break history.
  if (!wasQr && !isQr) return;

  const checkPayments = typeChanged;
  const checkPending = deactivating && wasQr;
  const checkSource = typeChanged && wasQr;
  const checkDestination = typeChanged;

  const [salePayments, dueReceipts, pendingSalePayments, pendingDueReceipts, sourceSettlements, destinationSettlements] =
    await Promise.all([
      checkPayments
        ? tx.salePayment.count({ where: { bankAccountId: input.id } })
        : Promise.resolve(0),
      checkPayments
        ? tx.dueReceipt.count({ where: { bankAccountId: input.id } })
        : Promise.resolve(0),
      checkPending
        ? tx.salePayment.count({
            where: {
              bankAccountId: input.id,
              settlementId: null,
              mode: "BANK",
              sale: { voucher: { status: { not: "REVERSED" } } },
            },
          })
        : Promise.resolve(0),
      checkPending
        ? tx.dueReceipt.count({
            where: {
              bankAccountId: input.id,
              settlementId: null,
              mode: "BANK",
              voucher: { status: { not: "REVERSED" } },
            },
          })
        : Promise.resolve(0),
      checkSource
        ? tx.paymentSettlement.count({ where: { sourceBankAccountId: input.id } })
        : Promise.resolve(0),
      checkDestination
        ? tx.paymentSettlement.count({ where: { bankAccountId: input.id } })
        : Promise.resolve(0),
    ]);

  const reason = bankChangeBlockReason({
    existingType: input.existingType,
    nextType: input.nextType,
    existingActive: input.existingActive,
    nextActive: input.nextActive,
    paymentCount: salePayments + dueReceipts,
    pendingCount: pendingSalePayments + pendingDueReceipts,
    settlementSourceCount: sourceSettlements,
    settlementDestinationCount: destinationSettlements,
  });
  if (reason) throw new Error(reason);
}
