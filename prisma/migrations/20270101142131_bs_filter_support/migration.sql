-- CreateTable
CREATE TABLE "BsDayRecord" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "bsDate" TEXT NOT NULL,
    "adDate" DATETIME NOT NULL,
    "bsYear" INTEGER NOT NULL,
    "bsMonth" INTEGER NOT NULL,
    "bsDay" INTEGER NOT NULL,
    "bsMonthNameEn" TEXT NOT NULL,
    "bsMonthNameNp" TEXT NOT NULL,
    "weekdayNameEn" TEXT NOT NULL,
    "weekdayNameNp" TEXT NOT NULL,
    "bsFiscalYear" TEXT NOT NULL,
    "bsQuarter" TEXT NOT NULL,
    "isWeekend" BOOLEAN NOT NULL DEFAULT false,
    "monthStartBs" TEXT NOT NULL,
    "monthEndBs" TEXT NOT NULL,
    "monthStartAd" DATETIME NOT NULL,
    "monthEndAd" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "BsMonth" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "monthKey" TEXT NOT NULL,
    "bsYear" INTEGER NOT NULL,
    "bsMonth" INTEGER NOT NULL,
    "bsMonthNameEn" TEXT NOT NULL,
    "bsMonthNameNp" TEXT NOT NULL,
    "bsFiscalYear" TEXT NOT NULL,
    "bsQuarter" TEXT NOT NULL,
    "startBsDate" TEXT NOT NULL,
    "endBsDate" TEXT NOT NULL,
    "startAdDate" DATETIME NOT NULL,
    "endAdDate" DATETIME NOT NULL,
    "days" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE UNIQUE INDEX "BsDayRecord_bsDate_key" ON "BsDayRecord"("bsDate");

-- CreateIndex
CREATE INDEX "BsDayRecord_adDate_idx" ON "BsDayRecord"("adDate");

-- CreateIndex
CREATE INDEX "BsDayRecord_bsYear_bsMonth_idx" ON "BsDayRecord"("bsYear", "bsMonth");

-- CreateIndex
CREATE INDEX "BsDayRecord_bsFiscalYear_bsQuarter_idx" ON "BsDayRecord"("bsFiscalYear", "bsQuarter");

-- CreateIndex
CREATE INDEX "BsDayRecord_bsFiscalYear_idx" ON "BsDayRecord"("bsFiscalYear");

-- CreateIndex
CREATE UNIQUE INDEX "BsMonth_monthKey_key" ON "BsMonth"("monthKey");

-- CreateIndex
CREATE INDEX "BsMonth_bsYear_bsMonth_idx" ON "BsMonth"("bsYear", "bsMonth");

-- CreateIndex
CREATE INDEX "BsMonth_bsFiscalYear_bsQuarter_idx" ON "BsMonth"("bsFiscalYear", "bsQuarter");

-- CreateIndex
CREATE INDEX "BsMonth_bsFiscalYear_idx" ON "BsMonth"("bsFiscalYear");

-- CreateIndex
CREATE INDEX "BsMonth_startAdDate_idx" ON "BsMonth"("startAdDate");

-- CreateIndex
CREATE INDEX "BsMonth_endAdDate_idx" ON "BsMonth"("endAdDate");
