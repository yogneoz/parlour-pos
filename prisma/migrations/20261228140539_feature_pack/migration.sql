-- AlterTable
ALTER TABLE "Purchase" ADD COLUMN "dueBsDate" TEXT;
ALTER TABLE "Purchase" ADD COLUMN "dueDate" DATETIME;

-- AlterTable
ALTER TABLE "Sale" ADD COLUMN "dueBsDate" TEXT;
ALTER TABLE "Sale" ADD COLUMN "dueDate" DATETIME;

-- AlterTable
ALTER TABLE "User" ADD COLUMN "passwordHash" TEXT;

-- CreateTable
CREATE TABLE "Category" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "ItemPriceHistory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "itemId" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "oldPaisa" INTEGER NOT NULL,
    "newPaisa" INTEGER NOT NULL,
    "changedById" TEXT,
    "changedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ItemPriceHistory_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ItemPriceHistory_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PaymentSettlement" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "settlementNo" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "adDate" DATETIME NOT NULL,
    "bsDate" TEXT NOT NULL,
    "bsFiscalYear" TEXT NOT NULL,
    "grossPaisa" INTEGER NOT NULL,
    "feePaisa" INTEGER NOT NULL DEFAULT 0,
    "netPaisa" INTEGER NOT NULL,
    "bankAccountId" TEXT NOT NULL,
    "reference" TEXT,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaymentSettlement_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PaymentSettlement_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "VatReturn" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "periodKey" TEXT NOT NULL,
    "bsFiscalYear" TEXT NOT NULL,
    "taxableSalesPaisa" INTEGER NOT NULL DEFAULT 0,
    "outputVatPaisa" INTEGER NOT NULL DEFAULT 0,
    "taxablePurchasesPaisa" INTEGER NOT NULL DEFAULT 0,
    "inputVatPaisa" INTEGER NOT NULL DEFAULT 0,
    "creditBroughtForwardPaisa" INTEGER NOT NULL DEFAULT 0,
    "netPayablePaisa" INTEGER NOT NULL DEFAULT 0,
    "creditCarriedForwardPaisa" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "filedOnAd" DATETIME,
    "acknowledgementNo" TEXT,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "VatReturn_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PasskeyCredential" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "credentialId" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "counter" INTEGER NOT NULL DEFAULT 0,
    "rpId" TEXT NOT NULL,
    "label" TEXT NOT NULL DEFAULT '',
    "transports" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" DATETIME,
    CONSTRAINT "PasskeyCredential_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Customer" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "creditLimitPaisa" INTEGER NOT NULL DEFAULT 0,
    "creditDays" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Customer" ("active", "address", "createdAt", "creditLimitPaisa", "id", "name", "notes", "phone", "updatedAt") SELECT "active", "address", "createdAt", "creditLimitPaisa", "id", "name", "notes", "phone", "updatedAt" FROM "Customer";
DROP TABLE "Customer";
ALTER TABLE "new_Customer" RENAME TO "Customer";
CREATE INDEX "Customer_name_idx" ON "Customer"("name");
CREATE TABLE "new_Item" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sku" TEXT,
    "barcode" TEXT,
    "unit" TEXT NOT NULL DEFAULT 'pcs',
    "salePricePaisa" INTEGER NOT NULL DEFAULT 0,
    "purchasePricePaisa" INTEGER NOT NULL DEFAULT 0,
    "reorderLevelMilli" INTEGER NOT NULL DEFAULT 0,
    "stockQtyMilli" INTEGER NOT NULL DEFAULT 0,
    "avgCostPaisa" INTEGER NOT NULL DEFAULT 0,
    "categoryId" TEXT,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Item_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Item" ("active", "avgCostPaisa", "barcode", "createdAt", "id", "kind", "name", "notes", "purchasePricePaisa", "reorderLevelMilli", "salePricePaisa", "sku", "stockQtyMilli", "unit", "updatedAt") SELECT "active", "avgCostPaisa", "barcode", "createdAt", "id", "kind", "name", "notes", "purchasePricePaisa", "reorderLevelMilli", "salePricePaisa", "sku", "stockQtyMilli", "unit", "updatedAt" FROM "Item";
DROP TABLE "Item";
ALTER TABLE "new_Item" RENAME TO "Item";
CREATE UNIQUE INDEX "Item_sku_key" ON "Item"("sku");
CREATE UNIQUE INDEX "Item_barcode_key" ON "Item"("barcode");
CREATE INDEX "Item_kind_idx" ON "Item"("kind");
CREATE INDEX "Item_name_idx" ON "Item"("name");
CREATE INDEX "Item_categoryId_idx" ON "Item"("categoryId");
CREATE TABLE "new_SalePayment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "saleId" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "amountPaisa" INTEGER NOT NULL,
    "accountId" TEXT,
    "bankAccountId" TEXT,
    "provider" TEXT,
    "providerTxnId" TEXT,
    "feePaisa" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "SalePayment_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SalePayment_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_SalePayment" ("accountId", "amountPaisa", "bankAccountId", "id", "mode", "saleId") SELECT "accountId", "amountPaisa", "bankAccountId", "id", "mode", "saleId" FROM "SalePayment";
DROP TABLE "SalePayment";
ALTER TABLE "new_SalePayment" RENAME TO "SalePayment";
CREATE INDEX "SalePayment_saleId_idx" ON "SalePayment"("saleId");
CREATE TABLE "new_Vendor" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "contactPerson" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "creditDays" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Vendor" ("active", "address", "contactPerson", "createdAt", "id", "name", "notes", "phone", "updatedAt") SELECT "active", "address", "contactPerson", "createdAt", "id", "name", "notes", "phone", "updatedAt" FROM "Vendor";
DROP TABLE "Vendor";
ALTER TABLE "new_Vendor" RENAME TO "Vendor";
CREATE INDEX "Vendor_name_idx" ON "Vendor"("name");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "Category_name_key" ON "Category"("name");

-- CreateIndex
CREATE INDEX "ItemPriceHistory_itemId_changedAt_idx" ON "ItemPriceHistory"("itemId", "changedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentSettlement_settlementNo_key" ON "PaymentSettlement"("settlementNo");

-- CreateIndex
CREATE INDEX "PaymentSettlement_provider_adDate_idx" ON "PaymentSettlement"("provider", "adDate");

-- CreateIndex
CREATE UNIQUE INDEX "VatReturn_periodKey_key" ON "VatReturn"("periodKey");

-- CreateIndex
CREATE UNIQUE INDEX "PasskeyCredential_credentialId_key" ON "PasskeyCredential"("credentialId");

-- CreateIndex
CREATE INDEX "PasskeyCredential_userId_idx" ON "PasskeyCredential"("userId");
