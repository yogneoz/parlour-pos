-- Drop the database default on FiscalYear.updatedAt so migrations match schema.prisma.
-- Prisma @updatedAt sets updatedAt in the client. SQLite needs a table rebuild to remove a column default.
-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_FiscalYear" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "startBsDate" TEXT NOT NULL,
    "endBsDate" TEXT NOT NULL,
    "startAdDate" DATETIME NOT NULL,
    "endAdDate" DATETIME NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "closedAt" DATETIME,
    CONSTRAINT "FiscalYear_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_FiscalYear" ("closedAt", "createdAt", "createdById", "endAdDate", "endBsDate", "id", "name", "startAdDate", "startBsDate", "status", "updatedAt") SELECT "closedAt", "createdAt", "createdById", "endAdDate", "endBsDate", "id", "name", "startAdDate", "startBsDate", "status", "updatedAt" FROM "FiscalYear";
DROP TABLE "FiscalYear";
ALTER TABLE "new_FiscalYear" RENAME TO "FiscalYear";
CREATE UNIQUE INDEX "FiscalYear_name_key" ON "FiscalYear"("name");
CREATE INDEX "FiscalYear_startAdDate_endAdDate_idx" ON "FiscalYear"("startAdDate", "endAdDate");
CREATE INDEX "FiscalYear_status_idx" ON "FiscalYear"("status");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
