// Company Profile & Setup checks: PAN/VAT billing type helpers, profile save,
// active tax ID validation, logo validation, audit trail and comma return guard.
// DB changes run inside one transaction that is rolled back.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { prisma, ensureWal } from "../src/lib/db";
import { companyTaxId, companyTaxIdLabel } from "../src/lib/company";
import { updateShopProfile } from "../src/lib/security-service";
import {
  companyBillingType,
  normalizeBillingType,
  vatForTaxable,
  vatSettingsFromCompany,
} from "../src/lib/tax";
import { saveVatReturn } from "../src/lib/vat-return-service";

let passed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

async function rejects(fn: () => Promise<unknown>, contains?: string): Promise<boolean> {
  try {
    await fn();
    return false;
  } catch (err) {
    if (!contains) return true;
    return err instanceof Error && err.message.toLowerCase().includes(contains.toLowerCase());
  }
}

class Rollback extends Error {}

const LOGO_DATA =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

async function main() {
  await ensureWal();

  section("Billing type policy helpers");
  check("normalizeBillingType accepts PAN", normalizeBillingType("PAN") === "PAN");
  check("normalizeBillingType accepts VAT", normalizeBillingType("VAT") === "VAT");
  check("normalizeBillingType falls back to PAN", normalizeBillingType("other") === "PAN");
  check(
    "legacy row without billingType uses vatEnabled",
    companyBillingType({ vatEnabled: true, vatRatePercent: 13 }) === "VAT" &&
      companyBillingType({ vatEnabled: false, vatRatePercent: 13 }) === "PAN",
  );
  check(
    "explicit PAN billing wins over a stale vatEnabled flag",
    companyBillingType({ billingType: "PAN", vatEnabled: true, vatRatePercent: 13 }) === "PAN",
  );
  const panVat = vatForTaxable({ billingType: "PAN", vatEnabled: true, vatRatePercent: 13 }, 50000);
  check("PAN billing adds no VAT", panVat.vatPaisa === 0 && panVat.ratePercent === 0);
  const vat = vatForTaxable({ billingType: "VAT", vatEnabled: true, vatRatePercent: 13 }, 50000);
  check("VAT billing adds VAT at the saved rate", vat.vatPaisa === 6500 && vat.ratePercent === 13);
  const panUi = vatSettingsFromCompany({ billingType: "PAN", vatRatePercent: 13 });
  check("PAN UI settings show VAT off at 0%", !panUi.enabled && panUi.ratePercent === 0);
  const vatUi = vatSettingsFromCompany({ billingType: "VAT", vatRatePercent: 13 });
  check("VAT UI settings show VAT on at 13%", vatUi.enabled && vatUi.ratePercent === 13);
  check(
    "tax ID helper follows billing type",
    companyTaxId({ billingType: "PAN", panNo: "111", vatNo: "222" }) === "111" &&
      companyTaxId({ billingType: "VAT", panNo: "111", vatNo: "222" }) === "222" &&
      companyTaxIdLabel({ billingType: "VAT" }) === "VAT No." &&
      companyTaxIdLabel({ billingType: "PAN" }) === "PAN No.",
  );

  const snapshot = async () => {
    const company = await prisma.companyProfile.findUniqueOrThrow({ where: { id: 1 } });
    return {
      audits: await prisma.auditLog.count(),
      company: {
        name: company.name,
        address: company.address,
        phone: company.phone,
        panNo: company.panNo,
        vatNo: company.vatNo,
        billingType: company.billingType,
        vatEnabled: company.vatEnabled,
        vatRatePercent: company.vatRatePercent,
        legalName: company.legalName,
        registrationNo: company.registrationNo,
        tagline: company.tagline,
        email: company.email,
        website: company.website,
        city: company.city,
        logoPreset: company.logoPreset,
        logoDataUrl: company.logoDataUrl,
      },
    };
  };
  const before = await snapshot();

  try {
    await prisma.$transaction(async (tx) => {
      const admin = await tx.user.findUniqueOrThrow({ where: { username: "admin" } });

      section("Company profile setup (rolled back)");
      const saved = await updateShopProfile(tx, {
        name: "  Shree Beauty & Glow  ",
        address: "  New Road, Kathmandu  ",
        phone: " 01-4250000 ",
        panNo: " 30000000 ",
        vatNo: " 40000000 ",
        billingType: "PAN",
        vatRatePercent: 0,
        legalName: " Shree Beauty & Glow Pvt. Ltd. ",
        registrationNo: " REG-2075-88412 ",
        tagline: " Care you can trust ",
        email: " info@example.com ",
        website: " https://example.com ",
        city: " Kathmandu ",
        logoPreset: "RETAIL",
        logoDataUrl: LOGO_DATA,
        actorId: admin.id,
      });
      check(
        "identity and contact fields are saved trimmed",
        saved.name === "Shree Beauty & Glow" &&
          saved.address === "New Road, Kathmandu" &&
          saved.phone === "01-4250000" &&
          saved.panNo === "30000000" &&
          saved.vatNo === "40000000" &&
          saved.legalName === "Shree Beauty & Glow Pvt. Ltd." &&
          saved.registrationNo === "REG-2075-88412" &&
          saved.tagline === "Care you can trust" &&
          saved.email === "info@example.com" &&
          saved.website === "https://example.com" &&
          saved.city === "Kathmandu",
      );
      check(
        "logo preset and uploaded logo are saved",
        saved.logoPreset === "RETAIL" && saved.logoDataUrl === LOGO_DATA,
      );
      check(
        "PAN billing keeps vatEnabled in sync",
        saved.billingType === "PAN" && saved.vatEnabled === false,
      );
      const auditRow = await tx.auditLog.findFirst({
        where: { action: "COMPANY_UPDATE", entity: "CompanyProfile" },
        orderBy: { createdAt: "desc" },
      });
      check(
        "profile save writes audit entry with actor and policy",
        auditRow?.userId === admin.id &&
          (auditRow?.details ?? "").includes("Shree Beauty & Glow") &&
          (auditRow?.details ?? "").includes("PAN billing (no VAT)"),
      );

      check(
        "PAN billing rejects an empty PAN number",
        await rejects(
          () =>
            updateShopProfile(tx, {
              name: "Shop",
              panNo: "",
              vatNo: "40000000",
              billingType: "PAN",
              vatRatePercent: 0,
              actorId: admin.id,
            }),
          "PAN Tax ID Number is required",
        ),
      );
      check(
        "VAT billing rejects an empty VAT number",
        await rejects(
          () =>
            updateShopProfile(tx, {
              name: "Shop",
              panNo: "30000000",
              vatNo: "",
              billingType: "VAT",
              vatRatePercent: 13,
              actorId: admin.id,
            }),
          "VAT Tax ID Number is required",
        ),
      );
      check(
        "VAT billing rejects a zero rate",
        await rejects(
          () =>
            updateShopProfile(tx, {
              name: "Shop",
              panNo: "30000000",
              vatNo: "40000000",
              billingType: "VAT",
              vatRatePercent: 0,
              actorId: admin.id,
            }),
          "between 1 and 100",
        ),
      );
      check(
        "fractional VAT rate rejected",
        await rejects(
          () =>
            updateShopProfile(tx, {
              name: "Shop",
              panNo: "30000000",
              vatNo: "40000000",
              billingType: "VAT",
              vatRatePercent: 13.5,
              actorId: admin.id,
            }),
          "whole number",
        ),
      );
      check(
        "invalid email rejected",
        await rejects(
          () =>
            updateShopProfile(tx, {
              name: "Shop",
              panNo: "30000000",
              vatNo: "40000000",
              billingType: "PAN",
              vatRatePercent: 0,
              email: "not-an-email",
              actorId: admin.id,
            }),
          "valid email",
        ),
      );
      check(
        "invalid logo preset rejected",
        await rejects(
          () =>
            updateShopProfile(tx, {
              name: "Shop",
              panNo: "30000000",
              vatNo: "40000000",
              billingType: "PAN",
              vatRatePercent: 0,
              logoPreset: "UNKNOWN",
              actorId: admin.id,
            }),
          "valid logo preset",
        ),
      );
      check(
        "non-image logo data rejected",
        await rejects(
          () =>
            updateShopProfile(tx, {
              name: "Shop",
              panNo: "30000000",
              vatNo: "40000000",
              billingType: "PAN",
              vatRatePercent: 0,
              logoDataUrl: "data:text/html;base64,PHNjcmlwdD4=",
              actorId: admin.id,
            }),
          "PNG or JPG",
        ),
      );

      section("VAT Returns follows billing type (rolled back)");
      check(
        "VAT Return save is blocked while billing type is PAN",
        await rejects(
          () =>
            saveVatReturn(tx, {
              periodKey: "2083-04",
              markFiled: false,
              userId: admin.id,
            }),
          "only when the company billing type is VAT",
        ),
      );

      const vatSaved = await updateShopProfile(tx, {
        name: "Shree Beauty & Glow",
        address: "New Road, Kathmandu",
        panNo: "30000000",
        vatNo: " 40000000 ",
        billingType: "VAT",
        vatRatePercent: 13,
        actorId: admin.id,
      });
      check(
        "switching to VAT keeps both tax IDs and turns VAT on",
        vatSaved.billingType === "VAT" &&
          vatSaved.vatEnabled === true &&
          vatSaved.vatRatePercent === 13 &&
          vatSaved.vatNo === "40000000" &&
          vatSaved.panNo === "30000000",
      );

      throw new Rollback();
    });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }

  section("Rollback safety");
  const after = await snapshot();
  check("company profile restored after test transaction", JSON.stringify(after) === JSON.stringify(before));
  if (JSON.stringify(after) !== JSON.stringify(before)) {
    console.log("before:", JSON.stringify(before));
    console.log("after:", JSON.stringify(after));
  }

  console.log(`\n${passed} checks passed, ${failures.length} failed.`);
  if (failures.length > 0) {
    console.error("Failed checks:");
    for (const f of failures) console.error(`  - ${f}`);
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
