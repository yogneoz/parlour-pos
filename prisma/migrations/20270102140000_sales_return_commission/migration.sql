-- Store the staff commission reversed by each sales return line so the voucher,
-- report and later returns agree on the amount.
ALTER TABLE "SalesReturnLine" ADD COLUMN "commissionPaisa" INTEGER NOT NULL DEFAULT 0;
