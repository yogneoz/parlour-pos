-- Structured discount approver on sales, a per-bill discount approval threshold,
-- and per-user permission exceptions on top of role permissions.
ALTER TABLE "Sale" ADD COLUMN "discountApprovedById" TEXT;
ALTER TABLE "CompanyProfile" ADD COLUMN "discountApprovalThresholdPaisa" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "UserPermission" (
    "userId" TEXT NOT NULL,
    "permission" TEXT NOT NULL,
    "allowed" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("userId", "permission"),
    CONSTRAINT "UserPermission_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "Sale_discountApprovedById_idx" ON "Sale"("discountApprovedById");
CREATE INDEX "UserPermission_permission_idx" ON "UserPermission"("permission");
