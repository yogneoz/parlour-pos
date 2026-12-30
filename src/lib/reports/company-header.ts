// Company letterhead for reports. Used by HTML sheets, CSV and PDF export so
// every output shows the same details as the printed receipt.

import type { Tx } from "@/lib/accounting/post";
import { companyTaxId, companyTaxIdLabel } from "@/lib/company";
import type { ReportCompany } from "@/lib/reports/types";

export type ReportCompanyProfile = {
  name?: string | null;
  tagline?: string | null;
  address?: string | null;
  city?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  registrationNo?: string | null;
  billingType?: string | null;
  vatEnabled?: boolean | null;
  panNo?: string | null;
  vatNo?: string | null;
  logoDataUrl?: string | null;
};

export function toReportCompany(profile: ReportCompanyProfile | null | undefined): ReportCompany {
  const c = profile ?? {};
  return {
    name: (c.name ?? "").trim() || "Parlour POS",
    tagline: (c.tagline ?? "").trim(),
    address: (c.address ?? "").trim(),
    city: (c.city ?? "").trim(),
    phone: (c.phone ?? "").trim(),
    email: (c.email ?? "").trim(),
    website: (c.website ?? "").trim(),
    taxLabel: companyTaxIdLabel(c),
    taxId: companyTaxId(c),
    registrationNo: (c.registrationNo ?? "").trim(),
    logoDataUrl: (c.logoDataUrl ?? "").trim(),
  };
}

export async function loadReportCompany(db: Tx): Promise<ReportCompany> {
  const company = await db.companyProfile.findUnique({ where: { id: 1 } });
  return toReportCompany(company);
}

/** Address line with city added only when the address does not already include it. */
export function reportAddressLine(company: ReportCompany): string {
  const city = company.city.trim();
  const address = company.address.trim();
  if (address && city && !address.toLowerCase().includes(city.toLowerCase())) {
    return `${address}, ${city}`;
  }
  return address || city;
}

export function reportContactLine(company: ReportCompany): string {
  return [
    company.phone ? `Phone: ${company.phone}` : "",
    company.email ? `Email: ${company.email}` : "",
    company.website ? `Website: ${company.website}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function reportTaxLine(company: ReportCompany): string {
  return [
    company.taxId ? `${company.taxLabel}: ${company.taxId}` : "",
    company.registrationNo ? `Reg. No.: ${company.registrationNo}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
