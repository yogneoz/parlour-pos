-- AlterTable
ALTER TABLE "PurchaseLine" ADD COLUMN "batchNo" TEXT;
ALTER TABLE "PurchaseLine" ADD COLUMN "expiryDate" DATETIME;

-- CreateTable
CREATE TABLE "SalesReturn" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "returnNo" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "customerId" TEXT,
    "adDate" DATETIME NOT NULL,
    "bsDate" TEXT NOT NULL,
    "bsFiscalYear" TEXT NOT NULL,
    "subtotalPaisa" INTEGER NOT NULL,
    "discountPaisa" INTEGER NOT NULL DEFAULT 0,
    "vatPaisa" INTEGER NOT NULL DEFAULT 0,
    "totalPaisa" INTEGER NOT NULL,
    "restockCostPaisa" INTEGER NOT NULL DEFAULT 0,
    "refundMode" TEXT NOT NULL,
    "bankAccountId" TEXT,
    "voucherId" TEXT NOT NULL,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SalesReturn_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SalesReturn_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "SalesReturn_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "SalesReturn_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "Voucher" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SalesReturn_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SalesReturnLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "salesReturnId" TEXT NOT NULL,
    "saleItemId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "itemName" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "qtyMilli" INTEGER NOT NULL,
    "unitPricePaisa" INTEGER NOT NULL,
    "grossPaisa" INTEGER NOT NULL,
    "discountPaisa" INTEGER NOT NULL DEFAULT 0,
    "vatPaisa" INTEGER NOT NULL DEFAULT 0,
    "netPaisa" INTEGER NOT NULL,
    "restockQtyMilli" INTEGER NOT NULL DEFAULT 0,
    "unitCostPaisa" INTEGER NOT NULL DEFAULT 0,
    "restockCostPaisa" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "SalesReturnLine_salesReturnId_fkey" FOREIGN KEY ("salesReturnId") REFERENCES "SalesReturn" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SalesReturnLine_saleItemId_fkey" FOREIGN KEY ("saleItemId") REFERENCES "SaleItem" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SalesReturnLine_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PurchaseReturn" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "returnNo" TEXT NOT NULL,
    "purchaseId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "adDate" DATETIME NOT NULL,
    "bsDate" TEXT NOT NULL,
    "bsFiscalYear" TEXT NOT NULL,
    "netPaisa" INTEGER NOT NULL,
    "vatPaisa" INTEGER NOT NULL DEFAULT 0,
    "totalPaisa" INTEGER NOT NULL,
    "voucherId" TEXT NOT NULL,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PurchaseReturn_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "Purchase" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PurchaseReturn_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PurchaseReturn_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "Voucher" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PurchaseReturn_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PurchaseReturnLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "purchaseReturnId" TEXT NOT NULL,
    "purchaseLineId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "itemName" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "qtyMilli" INTEGER NOT NULL,
    "unitCostPaisa" INTEGER NOT NULL,
    "netPaisa" INTEGER NOT NULL,
    "vatPaisa" INTEGER NOT NULL DEFAULT 0,
    "totalPaisa" INTEGER NOT NULL,
    CONSTRAINT "PurchaseReturnLine_purchaseReturnId_fkey" FOREIGN KEY ("purchaseReturnId") REFERENCES "PurchaseReturn" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PurchaseReturnLine_purchaseLineId_fkey" FOREIGN KEY ("purchaseLineId") REFERENCES "PurchaseLine" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PurchaseReturnLine_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "CustomerWallet" (
    "customerId" TEXT NOT NULL PRIMARY KEY,
    "balancePaisa" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "CustomerWallet_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WalletTransaction" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "customerId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "amountPaisa" INTEGER NOT NULL,
    "balanceAfterPaisa" INTEGER NOT NULL,
    "mode" TEXT,
    "bankAccountId" TEXT,
    "note" TEXT,
    "voucherId" TEXT,
    "adDate" DATETIME NOT NULL,
    "bsDate" TEXT NOT NULL,
    "bsFiscalYear" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WalletTransaction_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WalletTransaction_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "WalletTransaction_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "Voucher" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "WalletTransaction_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Staff" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL DEFAULT '',
    "commissionRateBp" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Appointment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "customerId" TEXT,
    "customerName" TEXT NOT NULL DEFAULT '',
    "customerPhone" TEXT NOT NULL DEFAULT '',
    "staffId" TEXT,
    "adDate" DATETIME NOT NULL,
    "bsDate" TEXT NOT NULL,
    "bsFiscalYear" TEXT NOT NULL,
    "startTime" TEXT NOT NULL,
    "durationMinutes" INTEGER NOT NULL DEFAULT 30,
    "status" TEXT NOT NULL DEFAULT 'BOOKED',
    "notes" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Appointment_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Appointment_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Appointment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Stocktake" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "stocktakeNo" TEXT NOT NULL,
    "adDate" DATETIME NOT NULL,
    "bsDate" TEXT NOT NULL,
    "bsFiscalYear" TEXT NOT NULL,
    "note" TEXT,
    "voucherId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Stocktake_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "Voucher" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Stocktake_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "StocktakeLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "stocktakeId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "itemName" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "systemQtyMilli" INTEGER NOT NULL,
    "countedQtyMilli" INTEGER NOT NULL,
    "diffQtyMilli" INTEGER NOT NULL,
    "unitCostPaisa" INTEGER NOT NULL,
    "valuePaisa" INTEGER NOT NULL,
    CONSTRAINT "StocktakeLine_stocktakeId_fkey" FOREIGN KEY ("stocktakeId") REFERENCES "Stocktake" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StocktakeLine_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ItemBatch" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "itemId" TEXT NOT NULL,
    "batchNo" TEXT NOT NULL DEFAULT '',
    "expiryDate" DATETIME,
    "qtyMilli" INTEGER NOT NULL,
    "remainingQtyMilli" INTEGER NOT NULL,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ItemBatch_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ItemBatch_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "FiscalYearClose" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "fiscalYear" TEXT NOT NULL,
    "fromAd" DATETIME NOT NULL,
    "toAd" DATETIME NOT NULL,
    "closedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedById" TEXT NOT NULL,
    "closingVoucherId" TEXT,
    "netProfitPaisa" INTEGER NOT NULL DEFAULT 0,
    "totalIncomePaisa" INTEGER NOT NULL DEFAULT 0,
    "totalExpensePaisa" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "FiscalYearClose_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "FiscalYearClose_closingVoucherId_fkey" FOREIGN KEY ("closingVoucherId") REFERENCES "Voucher" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BackupConfig" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT DEFAULT 1,
    "dailyEnabled" BOOLEAN NOT NULL DEFAULT true,
    "secondaryDir" TEXT NOT NULL DEFAULT '',
    "lastDailyDateBs" TEXT NOT NULL DEFAULT '',
    "lastDailyAt" DATETIME,
    "lastDailyStatus" TEXT NOT NULL DEFAULT '',
    "lastDailyMessage" TEXT NOT NULL DEFAULT '',
    "lastOffsiteAt" DATETIME,
    "lastOffsiteStatus" TEXT NOT NULL DEFAULT '',
    "lastOffsiteMessage" TEXT NOT NULL DEFAULT '',
    "updatedAt" DATETIME NOT NULL
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Purchase" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "purchaseNo" TEXT NOT NULL,
    "supplierBillNo" TEXT,
    "vendorId" TEXT NOT NULL,
    "adDate" DATETIME NOT NULL,
    "bsDate" TEXT NOT NULL,
    "bsFiscalYear" TEXT NOT NULL,
    "totalPaisa" INTEGER NOT NULL,
    "paymentMode" TEXT NOT NULL,
    "bankAccountId" TEXT,
    "voucherId" TEXT NOT NULL,
    "vatPaisa" INTEGER NOT NULL DEFAULT 0,
    "vatRatePercent" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Purchase_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Purchase_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Purchase_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "Voucher" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Purchase_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Purchase" ("adDate", "bankAccountId", "bsDate", "bsFiscalYear", "createdAt", "createdById", "id", "notes", "paymentMode", "purchaseNo", "supplierBillNo", "totalPaisa", "vendorId", "voucherId") SELECT "adDate", "bankAccountId", "bsDate", "bsFiscalYear", "createdAt", "createdById", "id", "notes", "paymentMode", "purchaseNo", "supplierBillNo", "totalPaisa", "vendorId", "voucherId" FROM "Purchase";
DROP TABLE "Purchase";
ALTER TABLE "new_Purchase" RENAME TO "Purchase";
CREATE UNIQUE INDEX "Purchase_purchaseNo_key" ON "Purchase"("purchaseNo");
CREATE UNIQUE INDEX "Purchase_voucherId_key" ON "Purchase"("voucherId");
CREATE INDEX "Purchase_vendorId_idx" ON "Purchase"("vendorId");
CREATE INDEX "Purchase_adDate_idx" ON "Purchase"("adDate");
CREATE INDEX "Purchase_bsFiscalYear_idx" ON "Purchase"("bsFiscalYear");
CREATE TABLE "new_Sale" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "invoiceNo" TEXT NOT NULL,
    "adDate" DATETIME NOT NULL,
    "bsDate" TEXT NOT NULL,
    "bsFiscalYear" TEXT NOT NULL,
    "customerId" TEXT,
    "cashierId" TEXT NOT NULL,
    "tillSessionId" TEXT NOT NULL,
    "voucherId" TEXT NOT NULL,
    "subtotalPaisa" INTEGER NOT NULL,
    "discountPaisa" INTEGER NOT NULL DEFAULT 0,
    "totalPaisa" INTEGER NOT NULL,
    "costTotalPaisa" INTEGER NOT NULL DEFAULT 0,
    "vatPaisa" INTEGER NOT NULL DEFAULT 0,
    "vatRatePercent" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Sale_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Sale_cashierId_fkey" FOREIGN KEY ("cashierId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Sale_tillSessionId_fkey" FOREIGN KEY ("tillSessionId") REFERENCES "TillSession" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Sale_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "Voucher" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Sale" ("adDate", "bsDate", "bsFiscalYear", "cashierId", "costTotalPaisa", "createdAt", "customerId", "discountPaisa", "id", "invoiceNo", "notes", "subtotalPaisa", "tillSessionId", "totalPaisa", "voucherId") SELECT "adDate", "bsDate", "bsFiscalYear", "cashierId", "costTotalPaisa", "createdAt", "customerId", "discountPaisa", "id", "invoiceNo", "notes", "subtotalPaisa", "tillSessionId", "totalPaisa", "voucherId" FROM "Sale";
DROP TABLE "Sale";
ALTER TABLE "new_Sale" RENAME TO "Sale";
CREATE UNIQUE INDEX "Sale_invoiceNo_key" ON "Sale"("invoiceNo");
CREATE UNIQUE INDEX "Sale_voucherId_key" ON "Sale"("voucherId");
CREATE INDEX "Sale_adDate_idx" ON "Sale"("adDate");
CREATE INDEX "Sale_bsFiscalYear_idx" ON "Sale"("bsFiscalYear");
CREATE INDEX "Sale_customerId_idx" ON "Sale"("customerId");
CREATE INDEX "Sale_tillSessionId_idx" ON "Sale"("tillSessionId");
CREATE TABLE "new_SaleItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "saleId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "itemName" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "qtyMilli" INTEGER NOT NULL,
    "unitPricePaisa" INTEGER NOT NULL,
    "lineTotalPaisa" INTEGER NOT NULL,
    "discountPaisa" INTEGER NOT NULL DEFAULT 0,
    "unitCostPaisa" INTEGER NOT NULL DEFAULT 0,
    "costPaisa" INTEGER NOT NULL DEFAULT 0,
    "staffId" TEXT,
    "staffName" TEXT,
    "commissionRateBp" INTEGER NOT NULL DEFAULT 0,
    "commissionPaisa" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "SaleItem_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SaleItem_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SaleItem_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_SaleItem" ("costPaisa", "id", "itemId", "itemName", "kind", "lineTotalPaisa", "qtyMilli", "saleId", "unit", "unitCostPaisa", "unitPricePaisa") SELECT "costPaisa", "id", "itemId", "itemName", "kind", "lineTotalPaisa", "qtyMilli", "saleId", "unit", "unitCostPaisa", "unitPricePaisa" FROM "SaleItem";
DROP TABLE "SaleItem";
ALTER TABLE "new_SaleItem" RENAME TO "SaleItem";
CREATE INDEX "SaleItem_saleId_idx" ON "SaleItem"("saleId");
CREATE INDEX "SaleItem_itemId_idx" ON "SaleItem"("itemId");
CREATE INDEX "SaleItem_staffId_idx" ON "SaleItem"("staffId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "SalesReturn_returnNo_key" ON "SalesReturn"("returnNo");

-- CreateIndex
CREATE UNIQUE INDEX "SalesReturn_voucherId_key" ON "SalesReturn"("voucherId");

-- CreateIndex
CREATE INDEX "SalesReturn_saleId_idx" ON "SalesReturn"("saleId");

-- CreateIndex
CREATE INDEX "SalesReturn_customerId_idx" ON "SalesReturn"("customerId");

-- CreateIndex
CREATE INDEX "SalesReturn_adDate_idx" ON "SalesReturn"("adDate");

-- CreateIndex
CREATE INDEX "SalesReturnLine_salesReturnId_idx" ON "SalesReturnLine"("salesReturnId");

-- CreateIndex
CREATE INDEX "SalesReturnLine_saleItemId_idx" ON "SalesReturnLine"("saleItemId");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseReturn_returnNo_key" ON "PurchaseReturn"("returnNo");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseReturn_voucherId_key" ON "PurchaseReturn"("voucherId");

-- CreateIndex
CREATE INDEX "PurchaseReturn_purchaseId_idx" ON "PurchaseReturn"("purchaseId");

-- CreateIndex
CREATE INDEX "PurchaseReturn_vendorId_idx" ON "PurchaseReturn"("vendorId");

-- CreateIndex
CREATE INDEX "PurchaseReturn_adDate_idx" ON "PurchaseReturn"("adDate");

-- CreateIndex
CREATE INDEX "PurchaseReturnLine_purchaseReturnId_idx" ON "PurchaseReturnLine"("purchaseReturnId");

-- CreateIndex
CREATE INDEX "PurchaseReturnLine_purchaseLineId_idx" ON "PurchaseReturnLine"("purchaseLineId");

-- CreateIndex
CREATE UNIQUE INDEX "WalletTransaction_voucherId_key" ON "WalletTransaction"("voucherId");

-- CreateIndex
CREATE INDEX "WalletTransaction_customerId_idx" ON "WalletTransaction"("customerId");

-- CreateIndex
CREATE INDEX "WalletTransaction_adDate_idx" ON "WalletTransaction"("adDate");

-- CreateIndex
CREATE INDEX "Staff_name_idx" ON "Staff"("name");

-- CreateIndex
CREATE INDEX "Appointment_adDate_idx" ON "Appointment"("adDate");

-- CreateIndex
CREATE INDEX "Appointment_staffId_idx" ON "Appointment"("staffId");

-- CreateIndex
CREATE INDEX "Appointment_customerId_idx" ON "Appointment"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "Stocktake_stocktakeNo_key" ON "Stocktake"("stocktakeNo");

-- CreateIndex
CREATE UNIQUE INDEX "Stocktake_voucherId_key" ON "Stocktake"("voucherId");

-- CreateIndex
CREATE INDEX "Stocktake_adDate_idx" ON "Stocktake"("adDate");

-- CreateIndex
CREATE INDEX "StocktakeLine_stocktakeId_idx" ON "StocktakeLine"("stocktakeId");

-- CreateIndex
CREATE INDEX "StocktakeLine_itemId_idx" ON "StocktakeLine"("itemId");

-- CreateIndex
CREATE INDEX "ItemBatch_itemId_idx" ON "ItemBatch"("itemId");

-- CreateIndex
CREATE INDEX "ItemBatch_expiryDate_idx" ON "ItemBatch"("expiryDate");

-- CreateIndex
CREATE UNIQUE INDEX "FiscalYearClose_fiscalYear_key" ON "FiscalYearClose"("fiscalYear");

-- CreateIndex
CREATE UNIQUE INDEX "FiscalYearClose_closingVoucherId_key" ON "FiscalYearClose"("closingVoucherId");
