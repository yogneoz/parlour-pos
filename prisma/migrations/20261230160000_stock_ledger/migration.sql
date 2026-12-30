-- Stock ledger foundation: item book value, stock movement ledger.
-- After `prisma migrate deploy`, run `npm run db:backfill-stock` once on an existing
-- database to post the cutover opening entry for stock already on hand.

ALTER TABLE "Item" ADD COLUMN "stockValuePaisa" INTEGER NOT NULL DEFAULT 0;

-- Initialise the book value of stock already on hand (integer round half up, no floats).
UPDATE "Item"
SET "stockValuePaisa" = ("stockQtyMilli" * "avgCostPaisa" + 500) / 1000
WHERE "stockQtyMilli" > 0 AND "avgCostPaisa" > 0;

CREATE TABLE "StockMovement" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "itemId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "qtyMilli" INTEGER NOT NULL,
    "unitCostPaisa" INTEGER NOT NULL DEFAULT 0,
    "valuePaisa" INTEGER NOT NULL,
    "wacAfterPaisa" INTEGER NOT NULL DEFAULT 0,
    "adDate" DATETIME NOT NULL,
    "bsDate" TEXT NOT NULL,
    "bsFiscalYear" TEXT NOT NULL,
    "voucherId" TEXT,
    "sourceType" TEXT,
    "sourceId" TEXT,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StockMovement_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StockMovement_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "Voucher" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "StockMovement_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "StockMovement_itemId_adDate_idx" ON "StockMovement"("itemId", "adDate");
CREATE INDEX "StockMovement_adDate_idx" ON "StockMovement"("adDate");
CREATE INDEX "StockMovement_voucherId_idx" ON "StockMovement"("voucherId");
CREATE INDEX "StockMovement_sourceType_sourceId_idx" ON "StockMovement"("sourceType", "sourceId");
