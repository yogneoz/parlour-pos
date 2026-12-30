// Company profile constants and pure display helpers (safe in browser and server).

import { companyBillingType, type CompanyTaxProfile } from "@/lib/tax";

export const LOGO_PRESETS = [
  { id: "PARLOUR", label: "Parlour & Beauty", short: "PARLOUR" },
  { id: "RETAIL", label: "Retail & Store", short: "RETAIL" },
  { id: "CORPORATE", label: "Corporate HQ", short: "CORPORATE" },
  { id: "STUDIO", label: "Studio & Services", short: "STUDIO" },
] as const;

export type LogoPresetId = (typeof LOGO_PRESETS)[number]["id"];

export function isLogoPresetId(value: string): value is LogoPresetId {
  return LOGO_PRESETS.some((preset) => preset.id === value);
}

export function normalizeLogoPreset(value: string | null | undefined): LogoPresetId {
  return value && isLogoPresetId(value) ? value : "PARLOUR";
}

export function logoPresetLabel(value: string | null | undefined): string {
  const id = normalizeLogoPreset(value);
  return LOGO_PRESETS.find((preset) => preset.id === id)?.label ?? "Parlour & Beauty";
}

export function logoPresetShort(value: string | null | undefined): string {
  const id = normalizeLogoPreset(value);
  return LOGO_PRESETS.find((preset) => preset.id === id)?.short ?? "PARLOUR";
}

export function companyInitials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "PP";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0] ?? ""}${words[1][0] ?? ""}`.toUpperCase();
}

export type CompanyIdentity = CompanyTaxProfile & {
  panNo?: string | null;
  vatNo?: string | null;
};

/** Tax ID shown for the active billing type. */
export function companyTaxId(company: CompanyIdentity | null | undefined): string {
  if (!company) return "";
  if (companyBillingType(company) === "VAT") {
    return (company.vatNo || company.panNo || "").trim();
  }
  return (company.panNo || company.vatNo || "").trim();
}

export function companyTaxIdLabel(company: CompanyIdentity | null | undefined): "PAN No." | "VAT No." {
  return companyBillingType(company) === "VAT" ? "VAT No." : "PAN No.";
}
