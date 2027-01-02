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
import { buildReport, REPORT_DEFS } from "../src/lib/reports/builders";
import { buildCustomerStatement } from "../src/lib/reports/party-statements";
import { resolvePeriod } from "../src/lib/reports/period";
import { documentToCsv } from "../src/lib/reports/csv";
import { documentToPdf } from "../src/lib/reports/pdf";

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

/** Verify PDF xref offsets point at each object header, including the embedded logo. */
function pdfXrefOk(bytes: Uint8Array): boolean {
  let text = "";
  for (const b of bytes) text += String.fromCharCode(b);
  const m = /startxref\n(\d+)\n%%EOF/.exec(text);
  if (!m) return false;
  const xrefAt = Number(m[1]);
  if (!text.startsWith("xref\n", xrefAt)) return false;
  const header = /^xref\n0 (\d+)\n/.exec(text.slice(xrefAt));
  if (!header) return false;
  const count = Number(header[1]);
  const base = xrefAt + header[0].length;
  if (text.slice(base, base + 20) !== "0000000000 65535 f \n") return false;
  for (let id = 1; id < count; id += 1) {
    const entry = text.slice(base + id * 20, base + (id + 1) * 20);
    const offset = Number(entry.slice(0, 10));
    if (!entry.endsWith(" 00000 n \n") || !text.startsWith(`${id} 0 obj\n`, offset)) return false;
  }
  return true;
}

const LOGO_DATA =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const JPEG_LOGO_DATA =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAgAAAQABAAD//gAPTGF2YzYzLjEuMTAxAP/bAEMACAoKCwoLDQ0NDQ0NEA8QEBAQEBAQEBAQEBISEhUVFRISEhAQEhIUFBUVFxcXFRUVFRcXGRkZHh4cHCMjJCsrM//EAEwAAQEAAAAAAAAAAAAAAAAAAAAFAQEBAAAAAAAAAAAAAAAAAAAFBxABAAAAAAAAAAAAAAAAAAAAABEBAAAAAAAAAAAAAAAAAAAAAP/AABEIAAgACAMBIgACEQADEQD/2gAMAwEAAhEDEQA/AIICnEn/2Q==";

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

      section("Report letterheads, CSV and PDF (rolled back)");
      const period = resolvePeriod({ fy: "all" });
      const ledgerAccount = await tx.account.findFirst({
        where: { isGroup: false },
        orderBy: { code: "asc" },
        select: { id: true },
      });
      const reportDocs = await Promise.all(
        REPORT_DEFS.map((def) =>
          buildReport(tx, def.slug, period, ledgerAccount ? { accountId: ledgerAccount.id } : {}),
        ),
      );
      check(
        "every report carries company address, tax ID, contact details and logo",
        reportDocs.length === REPORT_DEFS.length &&
          reportDocs.every(
            (doc) =>
              doc.company?.name === "Shree Beauty & Glow" &&
              doc.company?.address === "New Road, Kathmandu" &&
              doc.company?.city === "Kathmandu" &&
              doc.company?.phone === "01-4250000" &&
              doc.company?.email === "info@example.com" &&
              doc.company?.website === "https://example.com" &&
              doc.company?.taxLabel === "PAN No." &&
              doc.company?.taxId === "30000000" &&
              doc.company?.registrationNo === "REG-2075-88412" &&
              doc.company?.logoDataUrl === LOGO_DATA,
          ),
      );

      const report = reportDocs[0];
      const reportCsv = documentToCsv(report);
      check(
        "report CSV header has address, tax ID, contact details and logo marker",
        reportCsv.includes("Shree Beauty & Glow") &&
          reportCsv.includes("Address: New Road, Kathmandu") &&
          reportCsv.includes("Phone: 01-4250000") &&
          reportCsv.includes("Email: info@example.com") &&
          reportCsv.includes("Website: https://example.com") &&
          reportCsv.includes("PAN No.: 30000000") &&
          reportCsv.includes("Registration No.: REG-2075-88412") &&
          reportCsv.includes("Logo: uploaded"),
      );
      const injectionCsv = documentToCsv({
        title: "CSV Safety",
        subtitle: "",
        meta: [],
        blocks: [
          {
            kind: "table",
            columns: [{ label: "Value" }],
            rows: [
              ["=2+2"],
              ["+1"],
              ["-1"],
              ["@SUM(A1)"],
              ["\tTab"],
              ["plain text"],
            ],
          },
        ],
      });
      check(
        "report CSV neutralises spreadsheet formula cells",
        injectionCsv.includes("'=2+2") &&
          injectionCsv.includes("'+1") &&
          injectionCsv.includes("'-1") &&
          injectionCsv.includes("'@SUM(A1)") &&
          injectionCsv.includes("'\tTab") &&
          injectionCsv.includes("plain text"),
        injectionCsv,
      );
      const reportPdf = documentToPdf(report);
      const reportPdfText = Buffer.from(reportPdf).toString("latin1");
      check(
        "report PDF header has company details",
        reportPdfText.startsWith("%PDF-1.4\n") &&
          reportPdfText.includes("(Shree Beauty & Glow)") &&
          reportPdfText.includes("(New Road, Kathmandu)") &&
          reportPdfText.includes("Phone: 01-4250000") &&
          reportPdfText.includes("Email: info@example.com") &&
          reportPdfText.includes("Website: https://example.com") &&
          reportPdfText.includes("PAN No.: 30000000") &&
          reportPdfText.includes("Reg. No.: REG-2075-88412"),
      );
      check(
        "report PDF embeds the uploaded logo as an image",
        pdfXrefOk(reportPdf) &&
          reportPdfText.includes("/Subtype /Image") &&
          reportPdfText.includes("/ColorSpace /DeviceRGB") &&
          reportPdfText.includes("/XObject << /Im1 5 0 R >>") &&
          reportPdfText.includes("/Im1 Do"),
      );

      const headerCustomer = await tx.customer.create({
        data: { name: "Report Header Test Customer" },
      });
      const statement = await buildCustomerStatement(tx, period, {
        customerId: headerCustomer.id,
      });
      check(
        "customer statement carries the same company letterhead",
        statement.company?.address === "New Road, Kathmandu" &&
          statement.company?.taxId === "30000000" &&
          statement.company?.phone === "01-4250000" &&
          statement.company?.logoDataUrl === LOGO_DATA &&
          documentToCsv(statement).includes("PAN No.: 30000000") &&
          Buffer.from(documentToPdf(statement)).toString("latin1").includes("/Subtype /Image"),
      );

      section("JPEG company logo in PDF export (rolled back)");
      const jpegSaved = await updateShopProfile(tx, {
        name: saved.name,
        logoDataUrl: JPEG_LOGO_DATA,
        actorId: admin.id,
      });
      const jpegReport = await buildReport(tx, "trial-balance", period);
      const jpegPdf = documentToPdf(jpegReport);
      const jpegPdfText = Buffer.from(jpegPdf).toString("latin1");
      const jpegBytes = Buffer.from(JPEG_LOGO_DATA.split(",")[1], "base64");
      check(
        "JPEG logo embeds in PDF as a DCTDecode RGB image",
        jpegSaved.logoDataUrl === JPEG_LOGO_DATA &&
          jpegReport.company?.logoDataUrl === JPEG_LOGO_DATA &&
          pdfXrefOk(jpegPdf) &&
          jpegPdfText.includes(
            "/Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length 223",
          ) &&
          jpegPdfText.includes("/XObject << /Im1 5 0 R >>") &&
          jpegPdfText.includes("/Im1 Do") &&
          jpegPdfText.includes(jpegBytes.toString("latin1")) &&
          jpegPdfText.includes("(Shree Beauty & Glow)") &&
          documentToCsv(jpegReport).includes("Logo: uploaded"),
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
