// Bank account master helpers.

export const BANK_TYPE_LABELS = {
  CURRENT: "Current Account",
  SAVINGS: "Savings Account",
  QR_SETTLEMENT: "QR Settlement",
  WALLET: "Digital Wallet",
} as const;

export type BankType = keyof typeof BANK_TYPE_LABELS;

export const BANK_TYPES = Object.keys(BANK_TYPE_LABELS) as BankType[];

export function isBankType(value: string): value is BankType {
  return value in BANK_TYPE_LABELS;
}
