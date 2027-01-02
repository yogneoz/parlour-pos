-- Fiscal year master table. Users create each fiscal year explicitly with its BS start and end dates.
CREATE TABLE "FiscalYear" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "startBsDate" TEXT NOT NULL,
    "endBsDate" TEXT NOT NULL,
    "startAdDate" DATETIME NOT NULL,
    "endAdDate" DATETIME NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" DATETIME,
    CONSTRAINT "FiscalYear_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "FiscalYear_name_key" ON "FiscalYear"("name");
CREATE INDEX "FiscalYear_startAdDate_endAdDate_idx" ON "FiscalYear"("startAdDate", "endAdDate");
CREATE INDEX "FiscalYear_status_idx" ON "FiscalYear"("status");

-- Voucher -> FiscalYear relation. Nullable only for legacy rows; postVoucher always sets it.
ALTER TABLE "Voucher" ADD COLUMN "fiscalYearId" TEXT REFERENCES "FiscalYear"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Voucher_fiscalYearId_idx" ON "Voucher"("fiscalYearId");

-- FiscalYearClose -> FiscalYear relation.
ALTER TABLE "FiscalYearClose" ADD COLUMN "fiscalYearId" TEXT REFERENCES "FiscalYear"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "FiscalYearClose_fiscalYearId_key" ON "FiscalYearClose"("fiscalYearId");

-- Backfill one master row for every fiscal year already used by posted vouchers or closes.
-- BsDayRecord supplies the BS start and end day of each already-used period.
INSERT INTO "FiscalYear" (
    "id", "name", "startBsDate", "endBsDate", "startAdDate", "endAdDate",
    "status", "createdAt", "updatedAt", "closedAt"
)
SELECT
    'fy_' || REPLACE(d."bsFiscalYear", '/', '_'),
    d."bsFiscalYear",
    d."startBsDate",
    d."endBsDate",
    d."startAdDate",
    d."endAdDate",
    CASE WHEN c."fiscalYear" IS NULL THEN 'OPEN' ELSE 'CLOSED' END,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP,
    c."closedAt"
FROM (
    SELECT
        "bsFiscalYear",
        MIN("bsDate") AS "startBsDate",
        MAX("bsDate") AS "endBsDate",
        MIN("adDate") AS "startAdDate",
        MAX("adDate") AS "endAdDate"
    FROM "BsDayRecord"
    WHERE "bsFiscalYear" IN (
        SELECT DISTINCT "bsFiscalYear" FROM "Voucher"
        UNION
        SELECT DISTINCT "fiscalYear" FROM "FiscalYearClose"
    )
    GROUP BY "bsFiscalYear"
) AS d
LEFT JOIN "FiscalYearClose" AS c ON c."fiscalYear" = d."bsFiscalYear";

-- Link existing vouchers and closes to their fiscal year master row.
UPDATE "Voucher"
SET "fiscalYearId" = (
    SELECT "id" FROM "FiscalYear" WHERE "FiscalYear"."name" = "Voucher"."bsFiscalYear"
)
WHERE "fiscalYearId" IS NULL;

UPDATE "FiscalYearClose"
SET "fiscalYearId" = (
    SELECT "id" FROM "FiscalYear" WHERE "FiscalYear"."name" = "FiscalYearClose"."fiscalYear"
)
WHERE "fiscalYearId" IS NULL;
