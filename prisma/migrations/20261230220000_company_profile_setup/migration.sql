-- Company profile identity fields and canonical PAN/VAT billing type.
-- Existing shops with VAT billing on stay VAT. All other shops start on PAN.

ALTER TABLE "CompanyProfile" ADD COLUMN "billingType" TEXT NOT NULL DEFAULT 'PAN';
ALTER TABLE "CompanyProfile" ADD COLUMN "legalName" TEXT NOT NULL DEFAULT '';
ALTER TABLE "CompanyProfile" ADD COLUMN "registrationNo" TEXT NOT NULL DEFAULT '';
ALTER TABLE "CompanyProfile" ADD COLUMN "tagline" TEXT NOT NULL DEFAULT '';
ALTER TABLE "CompanyProfile" ADD COLUMN "email" TEXT NOT NULL DEFAULT '';
ALTER TABLE "CompanyProfile" ADD COLUMN "website" TEXT NOT NULL DEFAULT '';
ALTER TABLE "CompanyProfile" ADD COLUMN "city" TEXT NOT NULL DEFAULT '';
ALTER TABLE "CompanyProfile" ADD COLUMN "logoPreset" TEXT NOT NULL DEFAULT 'PARLOUR';
ALTER TABLE "CompanyProfile" ADD COLUMN "logoDataUrl" TEXT NOT NULL DEFAULT '';

UPDATE "CompanyProfile" SET "billingType" = 'VAT' WHERE "vatEnabled" = 1;
