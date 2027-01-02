-- Index audit follow-ups: date-order register indexes, filtered foreign keys,
-- and removal of single-column indexes covered by composites.

-- Voucher
DROP INDEX "Voucher_adDate_idx";
DROP INDEX "Voucher_bsFiscalYear_idx";
DROP INDEX "Voucher_type_idx";
CREATE INDEX "Voucher_adDate_createdAt_idx" ON "Voucher"("adDate", "createdAt");
CREATE INDEX "Voucher_bsFiscalYear_adDate_idx" ON "Voucher"("bsFiscalYear", "adDate");

-- Main registers: date range filter + newest-first ordering
DROP INDEX "Sale_adDate_idx";
CREATE INDEX "Sale_adDate_createdAt_idx" ON "Sale"("adDate", "createdAt");

DROP INDEX "DueReceipt_adDate_idx";
CREATE INDEX "DueReceipt_adDate_createdAt_idx" ON "DueReceipt"("adDate", "createdAt");

DROP INDEX "Purchase_adDate_idx";
CREATE INDEX "Purchase_adDate_createdAt_idx" ON "Purchase"("adDate", "createdAt");

DROP INDEX "VendorPayment_adDate_idx";
CREATE INDEX "VendorPayment_adDate_createdAt_idx" ON "VendorPayment"("adDate", "createdAt");

DROP INDEX "SalesReturn_adDate_idx";
CREATE INDEX "SalesReturn_adDate_createdAt_idx" ON "SalesReturn"("adDate", "createdAt");

DROP INDEX "PurchaseReturn_adDate_idx";
CREATE INDEX "PurchaseReturn_adDate_createdAt_idx" ON "PurchaseReturn"("adDate", "createdAt");

DROP INDEX "WalletTransaction_adDate_idx";
CREATE INDEX "WalletTransaction_adDate_createdAt_idx" ON "WalletTransaction"("adDate", "createdAt");

DROP INDEX "StockAdjustment_adDate_idx";
CREATE INDEX "StockAdjustment_adDate_createdAt_idx" ON "StockAdjustment"("adDate", "createdAt");

DROP INDEX "Stocktake_adDate_idx";
CREATE INDEX "Stocktake_adDate_createdAt_idx" ON "Stocktake"("adDate", "createdAt");

DROP INDEX "PayrollRun_adDate_idx";
CREATE INDEX "PayrollRun_adDate_createdAt_idx" ON "PayrollRun"("adDate", "createdAt");

DROP INDEX "StaffAdvance_adDate_idx";
CREATE INDEX "StaffAdvance_adDate_createdAt_idx" ON "StaffAdvance"("adDate", "createdAt");

DROP INDEX "StaffAdvanceRepayment_adDate_idx";
CREATE INDEX "StaffAdvanceRepayment_adDate_createdAt_idx" ON "StaffAdvanceRepayment"("adDate", "createdAt");

DROP INDEX "StaffPayment_adDate_idx";
CREATE INDEX "StaffPayment_adDate_createdAt_idx" ON "StaffPayment"("adDate", "createdAt");

-- Academy fee registers
CREATE INDEX "StudentFeeReceipt_adDate_createdAt_idx" ON "StudentFeeReceipt"("adDate", "createdAt");
CREATE INDEX "FeeAdjustment_adDate_createdAt_idx" ON "FeeAdjustment"("adDate", "createdAt");

-- Settlement register and bank account guard lookups
CREATE INDEX "PaymentSettlement_adDate_idx" ON "PaymentSettlement"("adDate");
CREATE INDEX "PaymentSettlement_bankAccountId_idx" ON "PaymentSettlement"("bankAccountId");
CREATE INDEX "SalePayment_bankAccountId_settlementId_idx" ON "SalePayment"("bankAccountId", "settlementId");
CREATE INDEX "DueReceipt_bankAccountId_settlementId_idx" ON "DueReceipt"("bankAccountId", "settlementId");

-- Remove single-column indexes covered by (bsFiscalYear, bsQuarter)
DROP INDEX "BsDayRecord_bsFiscalYear_idx";
DROP INDEX "BsMonth_bsFiscalYear_idx";
