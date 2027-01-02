"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { friendlyError } from "@/lib/errors";
import { optionalField, paisaField, shortField, textField, type ActionState } from "@/lib/forms";
import { updateShopProfile } from "@/lib/security-service";

export async function updateCompanySetupAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("admin.company");
  try {
    const name = textField(formData, "name");
    if (!name) throw new Error("Company name is required.");
    if (name.length > 120) throw new Error("Company name must be at most 120 characters.");

    const address = shortField(formData, "address", "Registered office address", 200);
    if (!address) throw new Error("Registered office address is required.");

    const billingType = textField(formData, "billingType");
    if (billingType !== "PAN" && billingType !== "VAT") {
      throw new Error("Choose PAN or VAT as the billing type.");
    }

    const panNo = shortField(formData, "panNo", "PAN Tax ID Number", 30);
    const vatNo = shortField(formData, "vatNo", "VAT Tax ID Number", 30);
    if (billingType === "PAN" && !panNo) {
      throw new Error("PAN Tax ID Number is required for PAN billing.");
    }
    if (billingType === "VAT" && !vatNo) {
      throw new Error("VAT Tax ID Number is required for VAT billing.");
    }

    const rateRaw = textField(formData, "vatRatePercent");
    const vatRatePercent = rateRaw === "" ? (billingType === "VAT" ? 13 : 0) : Number(rateRaw);
    if (!Number.isInteger(vatRatePercent) || vatRatePercent < 0 || vatRatePercent > 100) {
      throw new Error("Default tax rate must be a whole number between 0 and 100.");
    }
    if (billingType === "VAT" && vatRatePercent < 1) {
      throw new Error("VAT rate must be a whole number between 1 and 100.");
    }

    const logoDataUrl = optionalField(formData, "logoDataUrl", 500_000) ?? "";
    const logoPreset = shortField(formData, "logoPreset", "Logo preset", 20) || "PARLOUR";
    const discountApprovalThresholdPaisa = paisaField(
      formData,
      "discountApprovalThresholdPaisa",
      "Discount approval threshold",
    );

    await prisma.$transaction((tx) =>
      updateShopProfile(tx, {
        name,
        address,
        phone: shortField(formData, "phone", "Contact phone", 30),
        panNo,
        vatNo,
        billingType,
        vatRatePercent,
        legalName: shortField(formData, "legalName", "Legal entity name", 160),
        registrationNo: shortField(formData, "registrationNo", "Registration number", 60),
        tagline: shortField(formData, "tagline", "Tagline", 120),
        email: shortField(formData, "email", "Email", 120),
        website: shortField(formData, "website", "Website", 160),
        city: shortField(formData, "city", "City / municipality", 80),
        logoPreset,
        logoDataUrl,
        discountApprovalThresholdPaisa,
        actorId: user.id,
      }),
    );
  } catch (err) {
    return { error: friendlyError(err, "Could not save the company profile.") };
  }
  revalidatePath("/", "layout");
  redirect("/settings/company?saved=1");
}
