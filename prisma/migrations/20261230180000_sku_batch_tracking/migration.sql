-- Batch movement links: every stock ledger movement can record which batches it added to or consumed.
CREATE TABLE "StockBatchMovement" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "stockMovementId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "qtyMilli" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StockBatchMovement_stockMovementId_fkey" FOREIGN KEY ("stockMovementId") REFERENCES "StockMovement" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StockBatchMovement_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ItemBatch" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "StockBatchMovement_stockMovementId_idx" ON "StockBatchMovement"("stockMovementId");
CREATE INDEX "StockBatchMovement_batchId_idx" ON "StockBatchMovement"("batchId");
