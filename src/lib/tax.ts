// Billing type and VAT helpers.
// CompanyProfile.billingType is the single source of truth: PAN or VAT.
// PAN billing charges no VAT. VAT billing adds the saved whole-percent rate.
// Amounts are integer paisa; vatEnabled is kept in sync for older rows.

import { percentBpOfPaisa } from "@/lib/money";

export type BillingType = "PAN" | "VAT";

export type CompanyTaxProfile = {
  billingType?: string | null;
  vatEnabled?: boolean | null;
  vatRatePercent?: number | null;
};

export type VatSetting = { enabled: boolean; ratePercent: number };

export function normalizeBillingType(value: string | null | undefined): BillingType {
  return value === "VAT" ? "VAT" : "PAN";
}

/** Billing type for a company row. Falls back to vatEnabled for rows without billingType. */
export function companyBillingType(company: CompanyTaxProfile | null | undefined): BillingType {
  if (company?.billingType === "VAT" || company?.billingType === "PAN") {
    return company.billingType;
  }
  return company?.vatEnabled ? "VAT" : "PAN";
}

export function vatSettingsFromCompany(company: CompanyTaxProfile | null | undefined): VatSetting {
  const enabled = companyBillingType(company) === "VAT";
  return {
    enabled,
    ratePercent: enabled ? (company?.vatRatePercent ?? 0) : 0,
  };
}

export function vatForTaxable(
  company: CompanyTaxProfile | null | undefined,
  taxablePaisa: number,
): { vatPaisa: number; ratePercent: number } {
  if (companyBillingType(company) !== "VAT" || (company?.vatRatePercent ?? 0) <= 0) {
    return { vatPaisa: 0, ratePercent: 0 };
  }
  const rate = Math.trunc(company?.vatRatePercent ?? 0);
  if (rate < 1 || rate > 100) throw new Error("VAT rate must be between 1 and 100.");
  const base = Math.max(0, Math.trunc(taxablePaisa));
  return { vatPaisa: percentBpOfPaisa(base, rate * 100), ratePercent: rate };
}
