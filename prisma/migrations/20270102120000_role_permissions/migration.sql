-- Role permission overrides for the Roles & Permissions matrix.
-- Defaults live in src/lib/permissions.ts. Rows here store saved changes.
CREATE TABLE "RolePermission" (
    "role" TEXT NOT NULL,
    "permission" TEXT NOT NULL,
    "allowed" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("role", "permission")
);
