-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_TillSession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionNo" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "adDate" DATETIME NOT NULL,
    "bsDate" TEXT NOT NULL,
    "bsFiscalYear" TEXT NOT NULL,
    "openingFloatPaisa" INTEGER NOT NULL,
    "openingDenomsJson" TEXT,
    "openedById" TEXT NOT NULL,
    "openedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedById" TEXT,
    "closedAt" DATETIME,
    "expectedCashPaisa" INTEGER,
    "actualCashPaisa" INTEGER,
    "differencePaisa" INTEGER,
    "closingDenomsJson" TEXT,
    "closeNote" TEXT,
    "closeVoucherId" TEXT,
    "openingAccountId" TEXT,
    "openingVoucherId" TEXT,
    "closingAccountId" TEXT,
    "handoverVoucherId" TEXT,
    CONSTRAINT "TillSession_openedById_fkey" FOREIGN KEY ("openedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "TillSession_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "TillSession_closeVoucherId_fkey" FOREIGN KEY ("closeVoucherId") REFERENCES "Voucher" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "TillSession_openingAccountId_fkey" FOREIGN KEY ("openingAccountId") REFERENCES "Account" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "TillSession_closingAccountId_fkey" FOREIGN KEY ("closingAccountId") REFERENCES "Account" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "TillSession_openingVoucherId_fkey" FOREIGN KEY ("openingVoucherId") REFERENCES "Voucher" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "TillSession_handoverVoucherId_fkey" FOREIGN KEY ("handoverVoucherId") REFERENCES "Voucher" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_TillSession" ("actualCashPaisa", "adDate", "bsDate", "bsFiscalYear", "closeNote", "closeVoucherId", "closedAt", "closedById", "closingDenomsJson", "differencePaisa", "expectedCashPaisa", "id", "openedAt", "openedById", "openingDenomsJson", "openingFloatPaisa", "sessionNo", "status") SELECT "actualCashPaisa", "adDate", "bsDate", "bsFiscalYear", "closeNote", "closeVoucherId", "closedAt", "closedById", "closingDenomsJson", "differencePaisa", "expectedCashPaisa", "id", "openedAt", "openedById", "openingDenomsJson", "openingFloatPaisa", "sessionNo", "status" FROM "TillSession";
DROP TABLE "TillSession";
ALTER TABLE "new_TillSession" RENAME TO "TillSession";
CREATE UNIQUE INDEX "TillSession_sessionNo_key" ON "TillSession"("sessionNo");
CREATE UNIQUE INDEX "TillSession_closeVoucherId_key" ON "TillSession"("closeVoucherId");
CREATE UNIQUE INDEX "TillSession_openingVoucherId_key" ON "TillSession"("openingVoucherId");
CREATE UNIQUE INDEX "TillSession_handoverVoucherId_key" ON "TillSession"("handoverVoucherId");
CREATE INDEX "TillSession_status_idx" ON "TillSession"("status");
CREATE INDEX "TillSession_adDate_idx" ON "TillSession"("adDate");
CREATE INDEX "TillSession_bsFiscalYear_idx" ON "TillSession"("bsFiscalYear");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
