-- SKU and batch follow-ups: item rules, SKU history, purchase batch links,
-- return condition / claim reason, and batch-level stocktake lines.

ALTER TABLE "Item" ADD COLUMN "requireBatchExpiry" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Item" ADD COLUMN "shelfLifeDays" INTEGER;
ALTER TABLE "Item" ADD COLUMN "supplierItemCode" TEXT;

ALTER TABLE "PurchaseLine" ADD COLUMN "batchId" TEXT;

ALTER TABLE "SalesReturn" ADD COLUMN "condition" TEXT NOT NULL DEFAULT 'RESTOCK';

ALTER TABLE "PurchaseReturn" ADD COLUMN "claimReason" TEXT;

ALTER TABLE "StocktakeLine" ADD COLUMN "batchId" TEXT;
ALTER TABLE "StocktakeLine" ADD COLUMN "batchNo" TEXT;

CREATE TABLE "ItemSkuHistory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "itemId" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "changedById" TEXT,
    "changedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ItemSkuHistory_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "ItemSkuHistory_itemId_changedAt_idx" ON "ItemSkuHistory"("itemId", "changedAt");
CREATE INDEX "ItemSkuHistory_sku_idx" ON "ItemSkuHistory"("sku");
CREATE INDEX "PurchaseLine_batchId_idx" ON "PurchaseLine"("batchId");
