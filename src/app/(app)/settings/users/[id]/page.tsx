import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import {
  getRolePermissions,
  getUserPermissionOverrides,
  getUserPermissions,
} from "@/lib/permission-service";
import { normalizeUserRole } from "@/lib/permissions";
import { UserPermissionsForm } from "./user-permissions-form";

export const metadata: Metadata = { title: "User Permissions" };
export const dynamic = "force-dynamic";

export default async function UserPermissionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  await requirePermission("admin.users");
  const { id } = await params;
  const { saved } = await searchParams;
  const target = await prisma.user.findUnique({
    where: { id },
    select: { id: true, username: true, name: true, role: true, active: true },
  });
  if (!target) notFound();
  const role = normalizeUserRole(target.role);
  const [rolePermissions, effectivePermissions, overrides] = await Promise.all([
    getRolePermissions(role),
    getUserPermissions(target.id, role),
    getUserPermissionOverrides(target.id),
  ]);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4">
      {saved === "1" && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> Permissions saved for @{target.username}.
          The new permissions apply the next time they open a page or run an action.
        </div>
      )}
      {overrides.length > 0 && (
        <p className="text-xs text-muted-foreground">
          This user has {overrides.length} saved permission{" "}
          {overrides.length === 1 ? "exception" : "exceptions"} from their role.
        </p>
      )}
      <UserPermissionsForm
        userId={target.id}
        name={target.name}
        username={target.username}
        role={role}
        rolePermissions={rolePermissions}
        effectivePermissions={effectivePermissions}
        isAdmin={role === "ADMIN"}
      />
    </div>
  );
}
