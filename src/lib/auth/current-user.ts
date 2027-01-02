import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { prisma, ensureWal } from "@/lib/db";
import { ensureBsCalendarLoaded } from "@/lib/bs-calendar-server";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth/session";
import { normalizeUserRole, type UserRole } from "@/lib/permissions";
import { getUserPermissions, userHasPermissionById } from "@/lib/permission-service";

export type CurrentUser = {
  id: string;
  username: string;
  name: string;
  role: UserRole;
};

/** Read and validate the session cookie, then confirm the user is still active. */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  // Configure SQLite WAL and busy_timeout before any query on a fresh server process.
  await ensureWal();
  // Load calendar years added from Settings -> BS Calendar before any page builds dates.
  await ensureBsCalendarLoaded();
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  const payload = await verifySessionToken(token);
  if (!payload) return null;

  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: {
      id: true,
      username: true,
      name: true,
      role: true,
      active: true,
      sessionVersion: true,
    },
  });
  if (!user || !user.active) return null;
  // PIN/password changes and disabling a user increase sessionVersion and revoke old sessions.
  if ((payload.sv ?? 0) !== user.sessionVersion) return null;

  return {
    id: user.id,
    username: user.username,
    name: user.name,
    role: normalizeUserRole(user.role),
  };
}

/** Use in every protected page and server action. Redirects to /login when signed out. */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/** Permission guard for pages and server actions. Denied users return to the dashboard. */
export async function userHasPermission(
  user: Pick<CurrentUser, "id" | "role">,
  permission: string,
): Promise<boolean> {
  if (user.role === "ADMIN") return true;
  return userHasPermissionById(user.id, user.role, permission);
}

export async function requirePermission(permission: string): Promise<CurrentUser> {
  const user = await requireUser();
  if (!(await userHasPermission(user, permission))) redirect("/?denied=1");
  return user;
}

/** Pass when the user has at least one of the listed permissions. */
export async function requireAnyPermission(permissions: readonly string[]): Promise<CurrentUser> {
  const user = await requireUser();
  if (user.role === "ADMIN") return user;
  const effective = await getUserPermissions(user.id, user.role);
  if (!permissions.some((permission) => effective.includes(permission))) redirect("/?denied=1");
  return user;
}

/** Strict Admin guard for operations that must never be delegated. */
export async function requireAdmin(): Promise<CurrentUser> {
  const user = await requireUser();
  if (user.role !== "ADMIN") redirect("/?denied=1");
  return user;
}
