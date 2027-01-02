import type { Metadata } from "next";
import { requirePermission } from "@/lib/auth/current-user";
import { normalizeLogoPreset } from "@/lib/company";
import { prisma } from "@/lib/db";
import { formatDualDate, nepalToday } from "@/lib/dates";
import { companyBillingType } from "@/lib/tax";
import { CompanySetupForm, type CompanySetupValues } from "./company-setup-form";

export const metadata: Metadata = { title: "Company Profile & Setup" };
export const dynamic = "force-dynamic";

export default async function CompanyProfileSetupPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string }>;
}) {
  await requirePermission("admin.company");
  const { saved } = await searchParams;
  const company = await prisma.companyProfile.findUnique({ where: { id: 1 } });

  const profile: CompanySetupValues = {
    name: company?.name ?? "Parlour POS",
    address: company?.address ?? "",
    phone: company?.phone ?? "",
    panNo: company?.panNo ?? "",
    vatNo: company?.vatNo ?? "",
    billingType: companyBillingType(company),
    vatRatePercent: company?.vatRatePercent ?? 13,
    legalName: company?.legalName ?? "",
    registrationNo: company?.registrationNo ?? "",
    tagline: company?.tagline ?? "",
    email: company?.email ?? "",
    website: company?.website ?? "",
    city: company?.city ?? "",
    logoPreset: normalizeLogoPreset(company?.logoPreset),
    logoDataUrl: company?.logoDataUrl ?? "",
    discountApprovalThresholdPaisa: Math.max(0, company?.discountApprovalThresholdPaisa ?? 0),
  };

  return (
    <CompanySetupForm
      profile={profile}
      saved={saved === "1"}
      todayLabel={formatDualDate(nepalToday())}
    />
  );
}
