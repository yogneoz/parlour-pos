import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, ShieldCheck, Users } from "lucide-react";
import { requirePermission, userHasPermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { getRolePermissionMatrix } from "@/lib/permission-service";
import { normalizeUserRole, type UserRole } from "@/lib/permissions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { RolesPermissionsPanel } from "./roles-permissions-panel";
import { RolesUsersTable, type RoleSettingsUser } from "./roles-users-table";

export const metadata: Metadata = { title: "Roles & Permissions" };
export const dynamic = "force-dynamic";

export default async function RolesPermissionsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; u?: string }>;
}) {
  const user = await requirePermission("admin.roles");
  const canManageUsers = await userHasPermission(user, "admin.settings");
  const { saved, u } = await searchParams;
  const [matrix, userRows] = await Promise.all([
    getRolePermissionMatrix(),
    prisma.user.findMany({
      orderBy: [{ active: "desc" }, { role: "asc" }, { username: "asc" }],
      select: { id: true, username: true, name: true, role: true, active: true },
    }),
  ]);

  const users: RoleSettingsUser[] = userRows.map((row) => ({
    id: row.id,
    username: row.username,
    name: row.name,
    role: row.role,
    active: row.active,
  }));
  const roleUserCounts: Record<UserRole, number> = {
    ADMIN: 0,
    MANAGER: 0,
    SUPERVISOR: 0,
    CASHIER: 0,
  };
  for (const row of users) roleUserCounts[normalizeUserRole(row.role)] += 1;

  const savedUser = (u ?? "").trim().slice(0, 40);
  const savedText =
    saved === "role" && savedUser
      ? `Role updated for ${savedUser}. They must sign in again to use the new permissions.`
      : null;

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight">
            <ShieldCheck className="h-5 w-5 text-primary" /> Roles &amp; Permissions
          </h1>
          <p className="max-w-3xl text-sm text-muted-foreground">
            Choose what Cashier, Supervisor and Manager can open and do. Admin always has every
            operation. Changes apply to all users with that role after you save.
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/">
            <ArrowLeft className="h-4 w-4" /> Back to dashboard
          </Link>
        </Button>
      </div>
      {savedText && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> {savedText}
        </div>
      )}
      <RolesPermissionsPanel initialMatrix={matrix} roleUserCounts={roleUserCounts} />

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Users className="h-4 w-4 text-primary" /> Users &amp; roles
            </CardTitle>
            <Badge variant="secondary">
              {users.length} {users.length === 1 ? "user" : "users"}
            </Badge>
          </div>
          <CardDescription>
            Each user gets the permissions of their role. Change a role here to update what that
            user can open and do. A role change signs the user out.
            {canManageUsers
              ? " Add users, reset PINs and disable sign-in in Settings → Users & access."
              : ""}
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <RolesUsersTable
            users={users}
            currentUserId={user.id}
            canManageUsers={canManageUsers}
          />
        </CardContent>
        {canManageUsers && (
          <div className="flex justify-end border-t p-3">
            <Button asChild variant="outline" size="sm">
              <Link href="/settings">Open user management</Link>
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
