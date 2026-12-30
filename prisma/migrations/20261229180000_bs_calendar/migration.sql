-- CreateTable
CREATE TABLE "BsCalendarYear" (
    "yearBs" INTEGER NOT NULL PRIMARY KEY,
    "startAdDate" DATETIME NOT NULL,
    "monthsJson" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'seed',
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "BsCalendarYear_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
