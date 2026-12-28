// QR / wallet payment provider codes. Kept local (no cloud calls).

export const PAYMENT_PROVIDERS = [
  { code: "ESEWA", label: "eSewa" },
  { code: "KHALTI", label: "Khalti" },
  { code: "NEPALPAY", label: "Nepal Pay" },
  { code: "FONEPAY", label: "Fonepay" },
  { code: "BANK_QR", label: "Bank QR" },
  { code: "OTHER", label: "Other" },
] as const;

export type ProviderCode = (typeof PAYMENT_PROVIDERS)[number]["code"];

export function isProviderCode(value: string): value is ProviderCode {
  return PAYMENT_PROVIDERS.some((p) => p.code === value);
}

export function providerLabel(code: string | null | undefined): string {
  if (!code) return "";
  return PAYMENT_PROVIDERS.find((p) => p.code === code)?.label ?? code;
}
