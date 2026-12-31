-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_DueReceipt" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "receiptNo" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "amountPaisa" INTEGER NOT NULL,
    "mode" TEXT NOT NULL,
    "bankAccountId" TEXT,
    "voucherId" TEXT NOT NULL,
    "adDate" DATETIME NOT NULL,
    "bsDate" TEXT NOT NULL,
    "bsFiscalYear" TEXT NOT NULL,
    "note" TEXT,
    "settlementId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DueReceipt_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "DueReceipt_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "DueReceipt_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "Voucher" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "DueReceipt_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "PaymentSettlement" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "DueReceipt_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_DueReceipt" ("adDate", "amountPaisa", "bankAccountId", "bsDate", "bsFiscalYear", "createdAt", "createdById", "customerId", "id", "mode", "note", "receiptNo", "voucherId") SELECT "adDate", "amountPaisa", "bankAccountId", "bsDate", "bsFiscalYear", "createdAt", "createdById", "customerId", "id", "mode", "note", "receiptNo", "voucherId" FROM "DueReceipt";
DROP TABLE "DueReceipt";
ALTER TABLE "new_DueReceipt" RENAME TO "DueReceipt";
CREATE UNIQUE INDEX "DueReceipt_receiptNo_key" ON "DueReceipt"("receiptNo");
CREATE UNIQUE INDEX "DueReceipt_voucherId_key" ON "DueReceipt"("voucherId");
CREATE INDEX "DueReceipt_customerId_idx" ON "DueReceipt"("customerId");
CREATE INDEX "DueReceipt_settlementId_idx" ON "DueReceipt"("settlementId");
CREATE INDEX "DueReceipt_adDate_idx" ON "DueReceipt"("adDate");
CREATE INDEX "DueReceipt_bsFiscalYear_idx" ON "DueReceipt"("bsFiscalYear");
CREATE TABLE "new_PaymentSettlement" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "settlementNo" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "adDate" DATETIME NOT NULL,
    "bsDate" TEXT NOT NULL,
    "bsFiscalYear" TEXT NOT NULL,
    "grossPaisa" INTEGER NOT NULL,
    "feePaisa" INTEGER NOT NULL DEFAULT 0,
    "netPaisa" INTEGER NOT NULL,
    "sourceBankAccountId" TEXT NOT NULL,
    "bankAccountId" TEXT NOT NULL,
    "voucherId" TEXT,
    "reference" TEXT,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaymentSettlement_sourceBankAccountId_fkey" FOREIGN KEY ("sourceBankAccountId") REFERENCES "BankAccount" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PaymentSettlement_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PaymentSettlement_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "Voucher" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "PaymentSettlement_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_PaymentSettlement" ("adDate", "bankAccountId", "bsDate", "bsFiscalYear", "createdAt", "createdById", "feePaisa", "grossPaisa", "id", "netPaisa", "note", "provider", "reference", "settlementNo", "sourceBankAccountId") SELECT "adDate", "bankAccountId", "bsDate", "bsFiscalYear", "createdAt", "createdById", "feePaisa", "grossPaisa", "id", "netPaisa", "note", "provider", "reference", "settlementNo", "bankAccountId" FROM "PaymentSettlement";
DROP TABLE "PaymentSettlement";
ALTER TABLE "new_PaymentSettlement" RENAME TO "PaymentSettlement";
CREATE UNIQUE INDEX "PaymentSettlement_settlementNo_key" ON "PaymentSettlement"("settlementNo");
CREATE UNIQUE INDEX "PaymentSettlement_voucherId_key" ON "PaymentSettlement"("voucherId");
CREATE INDEX "PaymentSettlement_provider_adDate_idx" ON "PaymentSettlement"("provider", "adDate");
CREATE INDEX "PaymentSettlement_sourceBankAccountId_adDate_idx" ON "PaymentSettlement"("sourceBankAccountId", "adDate");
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
    "settlementId" TEXT,
    CONSTRAINT "SalePayment_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SalePayment_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "SalePayment_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "PaymentSettlement" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_SalePayment" ("accountId", "amountPaisa", "bankAccountId", "feePaisa", "id", "mode", "provider", "providerTxnId", "saleId") SELECT "accountId", "amountPaisa", "bankAccountId", "feePaisa", "id", "mode", "provider", "providerTxnId", "saleId" FROM "SalePayment";
DROP TABLE "SalePayment";
ALTER TABLE "new_SalePayment" RENAME TO "SalePayment";
CREATE INDEX "SalePayment_saleId_idx" ON "SalePayment"("saleId");
CREATE INDEX "SalePayment_settlementId_idx" ON "SalePayment"("settlementId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

