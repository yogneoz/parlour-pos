-- CreateTable
CREATE TABLE "StaffSalaryRevision" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "staffId" TEXT NOT NULL,
    "monthlySalaryPaisa" INTEGER NOT NULL,
    "effectiveFromAd" DATETIME NOT NULL,
    "effectiveFromBs" TEXT NOT NULL,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffSalaryRevision_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StaffSalaryRevision_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "StaffAdvance" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "advanceNo" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "amountPaisa" INTEGER NOT NULL,
    "mode" TEXT NOT NULL,
    "bankAccountId" TEXT,
    "adDate" DATETIME NOT NULL,
    "bsDate" TEXT NOT NULL,
    "bsFiscalYear" TEXT NOT NULL,
    "voucherId" TEXT NOT NULL,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffAdvance_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StaffAdvance_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "StaffAdvance_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "Voucher" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StaffAdvance_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "StaffAdvanceRepayment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "receiptNo" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "amountPaisa" INTEGER NOT NULL,
    "mode" TEXT NOT NULL,
    "bankAccountId" TEXT,
    "adDate" DATETIME NOT NULL,
    "bsDate" TEXT NOT NULL,
    "bsFiscalYear" TEXT NOT NULL,
    "voucherId" TEXT NOT NULL,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffAdvanceRepayment_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StaffAdvanceRepayment_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "StaffAdvanceRepayment_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "Voucher" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StaffAdvanceRepayment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "StaffPayment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "paymentNo" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "salaryPaisa" INTEGER NOT NULL DEFAULT 0,
    "commissionPaisa" INTEGER NOT NULL DEFAULT 0,
    "amountPaisa" INTEGER NOT NULL,
    "mode" TEXT NOT NULL,
    "bankAccountId" TEXT,
    "adDate" DATETIME NOT NULL,
    "bsDate" TEXT NOT NULL,
    "bsFiscalYear" TEXT NOT NULL,
    "voucherId" TEXT NOT NULL,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffPayment_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StaffPayment_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "StaffPayment_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "Voucher" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StaffPayment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PayrollRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "payrollNo" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    "periodLabel" TEXT NOT NULL,
    "periodStartAd" DATETIME NOT NULL,
    "periodEndAd" DATETIME NOT NULL,
    "adDate" DATETIME NOT NULL,
    "bsDate" TEXT NOT NULL,
    "bsFiscalYear" TEXT NOT NULL,
    "basicTotalPaisa" INTEGER NOT NULL DEFAULT 0,
    "allowanceTotalPaisa" INTEGER NOT NULL DEFAULT 0,
    "advanceRecoveryTotalPaisa" INTEGER NOT NULL DEFAULT 0,
    "tdsTotalPaisa" INTEGER NOT NULL DEFAULT 0,
    "netTotalPaisa" INTEGER NOT NULL DEFAULT 0,
    "voucherId" TEXT NOT NULL,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PayrollRun_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "Voucher" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PayrollRun_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PayrollLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "payrollRunId" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "staffName" TEXT NOT NULL,
    "staffCode" TEXT,
    "basicSalaryPaisa" INTEGER NOT NULL DEFAULT 0,
    "allowancePaisa" INTEGER NOT NULL DEFAULT 0,
    "advanceRecoveryPaisa" INTEGER NOT NULL DEFAULT 0,
    "tdsPaisa" INTEGER NOT NULL DEFAULT 0,
    "netSalaryPaisa" INTEGER NOT NULL DEFAULT 0,
    "commissionBalancePaisa" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PayrollLine_payrollRunId_fkey" FOREIGN KEY ("payrollRunId") REFERENCES "PayrollRun" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PayrollLine_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Course" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "durationText" TEXT NOT NULL DEFAULT '',
    "defaultFeePaisa" INTEGER NOT NULL DEFAULT 0,
    "description" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Batch" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "batchNo" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "startAdDate" DATETIME,
    "startBsDate" TEXT,
    "endAdDate" DATETIME,
    "endBsDate" TEXT,
    "schedule" TEXT NOT NULL DEFAULT '',
    "instructorStaffId" TEXT,
    "capacity" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Batch_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Batch_instructorStaffId_fkey" FOREIGN KEY ("instructorStaffId") REFERENCES "Staff" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Student" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "studentNo" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL DEFAULT '',
    "guardianName" TEXT NOT NULL DEFAULT '',
    "guardianPhone" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "admissionAdDate" DATETIME,
    "admissionBsDate" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Enrollment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "invoiceNo" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "adDate" DATETIME NOT NULL,
    "bsDate" TEXT NOT NULL,
    "bsFiscalYear" TEXT NOT NULL,
    "grossFeePaisa" INTEGER NOT NULL,
    "discountPaisa" INTEGER NOT NULL DEFAULT 0,
    "netPayablePaisa" INTEGER NOT NULL,
    "dueAdDate" DATETIME,
    "dueBsDate" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "voucherId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Enrollment_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Enrollment_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "Batch" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Enrollment_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "Voucher" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Enrollment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "StudentFeeReceipt" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "receiptNo" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "enrollmentId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'FEE',
    "amountPaisa" INTEGER NOT NULL,
    "mode" TEXT NOT NULL,
    "bankAccountId" TEXT,
    "adDate" DATETIME NOT NULL,
    "bsDate" TEXT NOT NULL,
    "bsFiscalYear" TEXT NOT NULL,
    "voucherId" TEXT NOT NULL,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudentFeeReceipt_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StudentFeeReceipt_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "Enrollment" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "StudentFeeReceipt_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "StudentFeeReceipt_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "Voucher" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StudentFeeReceipt_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "FeeAdjustment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "adjustmentNo" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "enrollmentId" TEXT,
    "kind" TEXT NOT NULL,
    "amountPaisa" INTEGER NOT NULL,
    "mode" TEXT,
    "bankAccountId" TEXT,
    "adDate" DATETIME NOT NULL,
    "bsDate" TEXT NOT NULL,
    "bsFiscalYear" TEXT NOT NULL,
    "voucherId" TEXT NOT NULL,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FeeAdjustment_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "FeeAdjustment_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "Enrollment" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "FeeAdjustment_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "FeeAdjustment_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "Voucher" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "FeeAdjustment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Staff" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "staffCode" TEXT,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL DEFAULT '',
    "commissionRateBp" INTEGER NOT NULL DEFAULT 0,
    "payType" TEXT NOT NULL DEFAULT 'COMMISSION',
    "monthlySalaryPaisa" INTEGER NOT NULL DEFAULT 0,
    "payDay" INTEGER NOT NULL DEFAULT 1,
    "joinAdDate" DATETIME,
    "joinBsDate" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Staff" ("active", "commissionRateBp", "createdAt", "id", "name", "phone", "updatedAt") SELECT "active", "commissionRateBp", "createdAt", "id", "name", "phone", "updatedAt" FROM "Staff";
DROP TABLE "Staff";
ALTER TABLE "new_Staff" RENAME TO "Staff";
CREATE UNIQUE INDEX "Staff_staffCode_key" ON "Staff"("staffCode");
CREATE INDEX "Staff_name_idx" ON "Staff"("name");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "StaffSalaryRevision_staffId_effectiveFromAd_idx" ON "StaffSalaryRevision"("staffId", "effectiveFromAd");

-- CreateIndex
CREATE UNIQUE INDEX "StaffAdvance_advanceNo_key" ON "StaffAdvance"("advanceNo");

-- CreateIndex
CREATE UNIQUE INDEX "StaffAdvance_voucherId_key" ON "StaffAdvance"("voucherId");

-- CreateIndex
CREATE INDEX "StaffAdvance_staffId_idx" ON "StaffAdvance"("staffId");

-- CreateIndex
CREATE INDEX "StaffAdvance_adDate_idx" ON "StaffAdvance"("adDate");

-- CreateIndex
CREATE UNIQUE INDEX "StaffAdvanceRepayment_receiptNo_key" ON "StaffAdvanceRepayment"("receiptNo");

-- CreateIndex
CREATE UNIQUE INDEX "StaffAdvanceRepayment_voucherId_key" ON "StaffAdvanceRepayment"("voucherId");

-- CreateIndex
CREATE INDEX "StaffAdvanceRepayment_staffId_idx" ON "StaffAdvanceRepayment"("staffId");

-- CreateIndex
CREATE INDEX "StaffAdvanceRepayment_adDate_idx" ON "StaffAdvanceRepayment"("adDate");

-- CreateIndex
CREATE UNIQUE INDEX "StaffPayment_paymentNo_key" ON "StaffPayment"("paymentNo");

-- CreateIndex
CREATE UNIQUE INDEX "StaffPayment_voucherId_key" ON "StaffPayment"("voucherId");

-- CreateIndex
CREATE INDEX "StaffPayment_staffId_idx" ON "StaffPayment"("staffId");

-- CreateIndex
CREATE INDEX "StaffPayment_adDate_idx" ON "StaffPayment"("adDate");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollRun_payrollNo_key" ON "PayrollRun"("payrollNo");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollRun_voucherId_key" ON "PayrollRun"("voucherId");

-- CreateIndex
CREATE INDEX "PayrollRun_periodKey_idx" ON "PayrollRun"("periodKey");

-- CreateIndex
CREATE INDEX "PayrollRun_adDate_idx" ON "PayrollRun"("adDate");

-- CreateIndex
CREATE INDEX "PayrollLine_payrollRunId_idx" ON "PayrollLine"("payrollRunId");

-- CreateIndex
CREATE INDEX "PayrollLine_staffId_idx" ON "PayrollLine"("staffId");

-- CreateIndex
CREATE UNIQUE INDEX "Course_code_key" ON "Course"("code");

-- CreateIndex
CREATE INDEX "Course_name_idx" ON "Course"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Batch_batchNo_key" ON "Batch"("batchNo");

-- CreateIndex
CREATE INDEX "Batch_courseId_idx" ON "Batch"("courseId");

-- CreateIndex
CREATE INDEX "Batch_status_idx" ON "Batch"("status");

-- CreateIndex
CREATE UNIQUE INDEX "Student_studentNo_key" ON "Student"("studentNo");

-- CreateIndex
CREATE INDEX "Student_name_idx" ON "Student"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Enrollment_invoiceNo_key" ON "Enrollment"("invoiceNo");

-- CreateIndex
CREATE UNIQUE INDEX "Enrollment_voucherId_key" ON "Enrollment"("voucherId");

-- CreateIndex
CREATE INDEX "Enrollment_studentId_idx" ON "Enrollment"("studentId");

-- CreateIndex
CREATE INDEX "Enrollment_batchId_idx" ON "Enrollment"("batchId");

-- CreateIndex
CREATE INDEX "Enrollment_adDate_idx" ON "Enrollment"("adDate");

-- CreateIndex
CREATE UNIQUE INDEX "StudentFeeReceipt_receiptNo_key" ON "StudentFeeReceipt"("receiptNo");

-- CreateIndex
CREATE UNIQUE INDEX "StudentFeeReceipt_voucherId_key" ON "StudentFeeReceipt"("voucherId");

-- CreateIndex
CREATE INDEX "StudentFeeReceipt_studentId_idx" ON "StudentFeeReceipt"("studentId");

-- CreateIndex
CREATE INDEX "StudentFeeReceipt_enrollmentId_idx" ON "StudentFeeReceipt"("enrollmentId");

-- CreateIndex
CREATE UNIQUE INDEX "FeeAdjustment_adjustmentNo_key" ON "FeeAdjustment"("adjustmentNo");

-- CreateIndex
CREATE UNIQUE INDEX "FeeAdjustment_voucherId_key" ON "FeeAdjustment"("voucherId");

-- CreateIndex
CREATE INDEX "FeeAdjustment_studentId_idx" ON "FeeAdjustment"("studentId");

-- CreateIndex
CREATE INDEX "FeeAdjustment_enrollmentId_idx" ON "FeeAdjustment"("enrollmentId");

-- Backfill staff codes for staff created before payroll.
UPDATE "Staff" SET "staffCode" = 'STF-' || printf('%04d', rowid) WHERE "staffCode" IS NULL;

-- Add the new system accounts so existing databases get them with the migration.
INSERT OR IGNORE INTO "Account" ("id", "code", "name", "type", "classification", "normalBalance", "parentId", "isGroup", "isSystem", "isCash", "isTill", "isBank", "openingBalancePaisa", "active", "description", "createdAt", "updatedAt") VALUES
  ('sysacct-1150', '1150', 'Student Fee Receivable', 'ASSET', 'CURRENT_ASSET', 'DEBIT', NULL, false, true, false, false, false, 0, true, 'Academy student fee dues', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('sysacct-1300', '1300', 'Staff Advances', 'ASSET', 'CURRENT_ASSET', 'DEBIT', NULL, false, true, false, false, false, 0, true, 'Salary advances paid to staff and not yet recovered', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('sysacct-2160', '2160', 'Staff Salary Payable', 'LIABILITY', 'CURRENT_LIABILITY', 'CREDIT', NULL, false, true, false, false, false, 0, true, 'Monthly salaries accrued and not yet paid', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('sysacct-2170', '2170', 'Student Fee Advances', 'LIABILITY', 'CURRENT_LIABILITY', 'CREDIT', NULL, false, true, false, false, false, 0, true, 'Academy fees received before admission', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('sysacct-4210', '4210', 'Training Discount / Scholarship', 'INCOME', 'CONTRA_REVENUE', 'DEBIT', NULL, false, true, false, false, false, 0, true, 'Academy fee discounts, scholarships and waivers (contra-revenue)', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('sysacct-4400', '4400', 'Academy Training Fee Income', 'INCOME', 'REVENUE', 'CREDIT', NULL, false, true, false, false, false, 0, true, 'Tuition and training fees from academy courses', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
