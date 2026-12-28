-- CreateTable
CREATE TABLE "ServiceConsumable" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "serviceItemId" TEXT NOT NULL,
    "consumableItemId" TEXT NOT NULL,
    "defaultQtyMilli" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ServiceConsumable_serviceItemId_fkey" FOREIGN KEY ("serviceItemId") REFERENCES "Item" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ServiceConsumable_consumableItemId_fkey" FOREIGN KEY ("consumableItemId") REFERENCES "Item" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SaleConsumable" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "saleId" TEXT NOT NULL,
    "saleItemId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "itemName" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "qtyMilli" INTEGER NOT NULL,
    "unitCostPaisa" INTEGER NOT NULL,
    "costPaisa" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SaleConsumable_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SaleConsumable_saleItemId_fkey" FOREIGN KEY ("saleItemId") REFERENCES "SaleItem" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SaleConsumable_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SalesReturnConsumable" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "salesReturnId" TEXT NOT NULL,
    "saleConsumableId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "itemName" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "qtyMilli" INTEGER NOT NULL,
    "unitCostPaisa" INTEGER NOT NULL,
    "costPaisa" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SalesReturnConsumable_salesReturnId_fkey" FOREIGN KEY ("salesReturnId") REFERENCES "SalesReturn" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SalesReturnConsumable_saleConsumableId_fkey" FOREIGN KEY ("saleConsumableId") REFERENCES "SaleConsumable" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SalesReturnConsumable_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "ServiceConsumable_consumableItemId_idx" ON "ServiceConsumable"("consumableItemId");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceConsumable_serviceItemId_consumableItemId_key" ON "ServiceConsumable"("serviceItemId", "consumableItemId");

-- CreateIndex
CREATE INDEX "SaleConsumable_saleId_idx" ON "SaleConsumable"("saleId");

-- CreateIndex
CREATE INDEX "SaleConsumable_saleItemId_idx" ON "SaleConsumable"("saleItemId");

-- CreateIndex
CREATE INDEX "SaleConsumable_itemId_idx" ON "SaleConsumable"("itemId");

-- CreateIndex
CREATE INDEX "SalesReturnConsumable_salesReturnId_idx" ON "SalesReturnConsumable"("salesReturnId");

-- CreateIndex
CREATE INDEX "SalesReturnConsumable_saleConsumableId_idx" ON "SalesReturnConsumable"("saleConsumableId");

-- CreateIndex
CREATE INDEX "SalesReturnConsumable_itemId_idx" ON "SalesReturnConsumable"("itemId");
