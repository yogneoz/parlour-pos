-- Dual-date snapshots for the remaining business dates.
-- Existing rows get empty strings; run `npm run db:backfill-dates` after `prisma migrate deploy`
-- to fill them from the BS calendar.

ALTER TABLE "PurchaseLine" ADD COLUMN "expiryBsDate" TEXT;
ALTER TABLE "ItemBatch" ADD COLUMN "expiryBsDate" TEXT;

ALTER TABLE "FiscalYearClose" ADD COLUMN "fromBs" TEXT NOT NULL DEFAULT '';
ALTER TABLE "FiscalYearClose" ADD COLUMN "toBs" TEXT NOT NULL DEFAULT '';
ALTER TABLE "FiscalYearClose" ADD COLUMN "closedBsDate" TEXT NOT NULL DEFAULT '';

ALTER TABLE "VatReturn" ADD COLUMN "filedOnBsDate" TEXT;

ALTER TABLE "ItemPriceHistory" ADD COLUMN "changedBsDate" TEXT NOT NULL DEFAULT '';
