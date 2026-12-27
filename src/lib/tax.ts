// VAT helper. CompanyProfile.vatEnabled and vatRatePercent decide whether VAT is added.
// Rates are whole percent (13 -> 13%). Amounts are integer paisa.

import { percentBpOfPaisa } from "@/lib/money";

export type VatSetting = { vatEnabled: boolean; vatRatePercent: number };

export function vatForTaxable(
  company: VatSetting,
  taxablePaisa: number,
): { vatPaisa: number; ratePercent: number } {
  if (!company.vatEnabled || company.vatRatePercent <= 0) {
    return { vatPaisa: 0, ratePercent: 0 };
  }
  const rate = Math.trunc(company.vatRatePercent);
  if (rate < 1 || rate > 100) throw new Error("VAT rate must be between 1 and 100.");
  const base = Math.max(0, Math.trunc(taxablePaisa));
  return { vatPaisa: percentBpOfPaisa(base, rate * 100), ratePercent: rate };
}
