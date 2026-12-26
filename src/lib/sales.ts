// Sale / receipt display helpers.

export const PAYMENT_MODE_LABELS: Record<string, string> = {
  CASH: "Cash",
  BANK: "Bank / QR",
  CREDIT: "Credit (due)",
};

export const PAYMENT_MODE_ORDER = ["CASH", "BANK", "CREDIT"] as const;
export type PaymentMode = (typeof PAYMENT_MODE_ORDER)[number];

/** "Rs. 500.00" style amount for receipts is in money.ts; this is for short labels. */
export function paymentModeLabel(mode: string, bankName?: string | null): string {
  const base = PAYMENT_MODE_LABELS[mode] ?? mode;
  return mode === "BANK" && bankName ? `${base} - ${bankName}` : base;
}
