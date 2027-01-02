// Server-side role and user permission storage. Defaults live in permissions.ts;
// the RolePermission table stores saved role changes and the UserPermission table
// stores per-user exceptions (grants and blocks) on top of the role permissions.

import { prisma } from "@/lib/db";
import { audit, type Tx } from "@/lib/accounting/post";
import {
  ALL_PERMISSION_KEYS,
  EDITABLE_ROLES,
  ROLE_LABELS,
  defaultPermissionMatrix,
  defaultPermissionsForRole,
  isPermissionKey,
  normalizeUserRole,
  orderedPermissionKeys,
  type EditableRole,
  type UserRole,
} from "@/lib/permissions";

type PermissionRow = { role: string; permission: string; allowed: boolean };
type UserPermissionRow = { userId: string; permission: string; allowed: boolean };

// True once the table is seen. False is not cached so a migration made while the
// server runs starts taking effect on the next request.
let permissionTableSeen = false;
let userPermissionTableSeen = false;

async function hasPermissionTable(): Promise<boolean> {
  if (permissionTableSeen) return true;
  try {
    const rows = await prisma.$queryRaw<Array<{ name: string }>>`
      SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'RolePermission'
    `;
    if (rows.length > 0) permissionTableSeen = true;
    return rows.length > 0;
  } catch {
    // Non-SQLite providers or tests that mock Prisma fall through to findMany.
    return true;
  }
}

async function hasUserPermissionTable(): Promise<boolean> {
  if (userPermissionTableSeen) return true;
  try {
    const rows = await prisma.$queryRaw<Array<{ name: string }>>`
      SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'UserPermission'
    `;
    if (rows.length > 0) userPermissionTableSeen = true;
    return rows.length > 0;
  } catch {
    return true;
  }
}

function isMissingPermissionTable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: unknown; message?: unknown };
  return (
    candidate.code === "P2021" ||
    (typeof candidate.message === "string" && candidate.message.includes("RolePermission"))
  );
}

function isMissingUserPermissionTable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: unknown; message?: unknown };
  return (
    candidate.code === "P2021" ||
    (typeof candidate.message === "string" && candidate.message.includes("UserPermission"))
  );
}

async function readPermissionRows(
  client: Pick<typeof prisma, "rolePermission">,
): Promise<PermissionRow[]> {
  try {
    return await client.rolePermission.findMany();
  } catch (error) {
    if (isMissingPermissionTable(error)) return [] as PermissionRow[];
    throw error;
  }
}

async function readUserPermissionRows(
  client: Pick<typeof prisma, "userPermission">,
  userId?: string,
): Promise<UserPermissionRow[]> {
  try {
    return await client.userPermission.findMany(
      userId ? { where: { userId }, select: { userId: true, permission: true, allowed: true } } : undefined,
    );
  } catch (error) {
    if (isMissingUserPermissionTable(error)) return [] as UserPermissionRow[];
    throw error;
  }
}

async function loadPermissionRows(client: Pick<typeof prisma, "rolePermission"> = prisma) {
  if (!(await hasPermissionTable())) return [] as PermissionRow[];
  return readPermissionRows(client);
}

async function loadUserPermissionRows(userId?: string) {
  if (!(await hasUserPermissionTable())) return [] as UserPermissionRow[];
  return readUserPermissionRows(prisma, userId);
}

function applyRows(role: UserRole, rows: PermissionRow[], defaults: readonly string[]): string[] {
  const roleValue = normalizeUserRole(role);
  if (roleValue === "ADMIN") return [...ALL_PERMISSION_KEYS];
  const allowed = new Set(defaults);
  for (const row of rows) {
    if (row.role.trim().toUpperCase() !== roleValue || !isPermissionKey(row.permission)) continue;
    if (row.allowed) allowed.add(row.permission);
    else allowed.delete(row.permission);
  }
  return orderedPermissionKeys(allowed);
}

function applyUserRows(permissions: readonly string[], rows: UserPermissionRow[]): string[] {
  const allowed = new Set(permissions);
  for (const row of rows) {
    if (!isPermissionKey(row.permission)) continue;
    if (row.allowed) allowed.add(row.permission);
    else allowed.delete(row.permission);
  }
  return orderedPermissionKeys(allowed);
}

export async function getRolePermissions(roleInput: string): Promise<string[]> {
  const role = normalizeUserRole(roleInput);
  if (role === "ADMIN") return [...ALL_PERMISSION_KEYS];
  const rows = await loadPermissionRows();
  return applyRows(role, rows, defaultPermissionsForRole(role));
}

export async function getRolePermissionMatrix(): Promise<Record<UserRole, string[]>> {
  const matrix = defaultPermissionMatrix();
  const rows = await loadPermissionRows();
  for (const role of ["MANAGER", "SUPERVISOR", "CASHIER"] as const) {
    matrix[role] = applyRows(role, rows, defaultPermissionsForRole(role));
  }
  return matrix;
}

export async function roleHasPermission(roleInput: string, permission: string): Promise<boolean> {
  const role = normalizeUserRole(roleInput);
  if (role === "ADMIN") return true;
  const permissions = await getRolePermissions(role);
  return permissions.includes(permission);
}

// Same check as roleHasPermission, but reads saved rows with the given client.
// Sale posting calls this inside its transaction so it does not open a second connection.
export async function roleHasPermissionWithClient(
  client: Pick<typeof prisma, "rolePermission">,
  roleInput: string,
  permission: string,
): Promise<boolean> {
  const role = normalizeUserRole(roleInput);
  if (role === "ADMIN") return true;
  const rows = await readPermissionRows(client);
  return applyRows(role, rows, defaultPermissionsForRole(role)).includes(permission);
}

/** Effective permissions for one user: role permissions plus per-user exceptions. */
export async function getUserPermissions(userId: string, roleInput: string): Promise<string[]> {
  const role = normalizeUserRole(roleInput);
  if (role === "ADMIN") return [...ALL_PERMISSION_KEYS];
  const [rolePermissions, userRows] = await Promise.all([
    getRolePermissions(role),
    loadUserPermissionRows(userId),
  ]);
  return applyUserRows(rolePermissions, userRows);
}

/** Same check as getUserPermissions, but reads saved rows with the given client. */
export async function userHasPermissionWithClient(
  client: Pick<typeof prisma, "rolePermission" | "userPermission">,
  user: { id: string; role: string },
  permission: string,
): Promise<boolean> {
  const role = normalizeUserRole(user.role);
  if (role === "ADMIN") return true;
  const roleRows = await readPermissionRows(client);
  const rolePermissions = applyRows(role, roleRows, defaultPermissionsForRole(role));
  const userRows = await readUserPermissionRows(client, user.id);
  return applyUserRows(rolePermissions, userRows).includes(permission);
}

export async function userHasPermissionById(
  userId: string,
  roleInput: string,
  permission: string,
): Promise<boolean> {
  const role = normalizeUserRole(roleInput);
  if (role === "ADMIN") return true;
  const permissions = await getUserPermissions(userId, role);
  return permissions.includes(permission);
}

export async function getUserPermissionOverrides(
  userId: string,
): Promise<Array<{ permission: string; allowed: boolean }>> {
  const rows = await loadUserPermissionRows(userId);
  return rows
    .filter((row) => isPermissionKey(row.permission))
    .map((row) => ({ permission: row.permission, allowed: row.allowed }));
}

/** Active users whose effective permissions include the given permission. */
export async function listUsersWithPermission(
  permission: string,
): Promise<Array<{ id: string; username: string; name: string; role: string }>> {
  const users = await prisma.user.findMany({
    where: { active: true },
    orderBy: { name: "asc" },
    select: { id: true, username: true, name: true, role: true },
  });
  const [roleRows, userRows] = await Promise.all([
    loadPermissionRows(),
    loadUserPermissionRows(),
  ]);
  const rowsByUser = new Map<string, UserPermissionRow[]>();
  for (const row of userRows) {
    const list = rowsByUser.get(row.userId) ?? [];
    list.push(row);
    rowsByUser.set(row.userId, list);
  }
  return users.filter((user) => {
    const role = normalizeUserRole(user.role);
    if (role === "ADMIN") return true;
    const rolePermissions = applyRows(role, roleRows, defaultPermissionsForRole(role));
    return applyUserRows(rolePermissions, rowsByUser.get(user.id) ?? []).includes(permission);
  });
}

function sanitizeMatrix(input: unknown): Record<EditableRole, string[]> {
  const source =
    input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const result = {} as Record<EditableRole, string[]>;
  for (const role of EDITABLE_ROLES) {
    const raw = source[role];
    const values = Array.isArray(raw)
      ? raw.filter((item): item is string => typeof item === "string" && isPermissionKey(item))
      : [...defaultPermissionsForRole(role)];
    result[role] = orderedPermissionKeys(values);
  }
  return result;
}

const MISSING_TABLE_MESSAGE =
  "Database update needed. Run npm run db:migrate before saving role permissions.";

export async function setRolePermissions(
  input: unknown,
  actorId: string,
): Promise<{ matrix: Record<UserRole, string[]>; changedRoles: string[] }> {
  if (!(await hasPermissionTable())) {
    throw new Error(MISSING_TABLE_MESSAGE);
  }
  const next = sanitizeMatrix(input);
  const current = await getRolePermissionMatrix();
  const changedRoles = EDITABLE_ROLES.filter((role) => {
    const before = new Set(current[role]);
    const after = new Set(next[role]);
    return before.size !== after.size || [...after].some((key) => !before.has(key));
  });

  try {
    if (changedRoles.length > 0) {
      await prisma.$transaction(async (tx: Tx) => {
        for (const role of changedRoles) {
          const allowed = new Set(next[role]);
          await tx.rolePermission.deleteMany({ where: { role } });
          const rows = ALL_PERMISSION_KEYS.map((permission) => ({
            role,
            permission,
            allowed: allowed.has(permission),
          }));
          await tx.rolePermission.createMany({ data: rows });
          await audit(tx, {
            userId: actorId,
            action: "ROLE_PERMISSIONS_UPDATE",
            entity: "RolePermission",
            entityId: role,
            details: `${ROLE_LABELS[role]}: ${next[role].length} of ${ALL_PERMISSION_KEYS.length} operations allowed`,
          });
        }
      });
    }
  } catch (error) {
    // A restore can swap in a database without the table while the cache is warm.
    if (isMissingPermissionTable(error)) {
      permissionTableSeen = false;
      throw new Error(MISSING_TABLE_MESSAGE);
    }
    throw error;
  }

  return { matrix: await getRolePermissionMatrix(), changedRoles };
}

const MISSING_USER_TABLE_MESSAGE =
  "Database update needed. Run npm run db:migrate before saving user permissions.";

// Save one user's exceptions. Only permissions that differ from the role's current
// permissions are stored, so later role changes still flow through for the rest.
export async function setUserPermissions(
  input: { userId: string; permissions: unknown },
  actorId: string,
): Promise<{ permissions: string[]; grants: string[]; revokes: string[] }> {
  if (!(await hasUserPermissionTable())) {
    throw new Error(MISSING_USER_TABLE_MESSAGE);
  }
  const target = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { id: true, username: true, role: true },
  });
  if (!target) throw new Error("User not found.");
  const role = normalizeUserRole(target.role);
  if (role === "ADMIN") {
    throw new Error("Admin always has every permission. Edit another user or change their role.");
  }
  if (!Array.isArray(input.permissions)) {
    throw new Error("Choose valid permissions.");
  }
  const selected = new Set(
    input.permissions.filter((item): item is string => typeof item === "string" && isPermissionKey(item)),
  );
  const baseline = new Set(await getRolePermissions(role));
  const rows: Array<{ userId: string; permission: string; allowed: boolean }> = [];
  const grants: string[] = [];
  const revokes: string[] = [];
  for (const permission of ALL_PERMISSION_KEYS) {
    const wanted = selected.has(permission);
    const fromRole = baseline.has(permission);
    if (wanted === fromRole) continue;
    rows.push({ userId: target.id, permission, allowed: wanted });
    if (wanted) grants.push(permission);
    else revokes.push(permission);
  }

  const existing = await getUserPermissionOverrides(target.id);
  const existingKey = JSON.stringify(existing);
  const nextKey = JSON.stringify(
    rows.map((row) => ({ permission: row.permission, allowed: row.allowed })).sort((a, b) => (a.permission < b.permission ? -1 : 1)),
  );
  try {
    if (existingKey !== nextKey) {
      await prisma.$transaction(async (tx: Tx) => {
        await tx.userPermission.deleteMany({ where: { userId: target.id } });
        if (rows.length > 0) await tx.userPermission.createMany({ data: rows });
        await audit(tx, {
          userId: actorId,
          action: "USER_PERMISSIONS_UPDATE",
          entity: "User",
          entityId: target.id,
          details: `${target.username}: ${grants.length} extra, ${revokes.length} blocked${
            grants.length > 0 ? ` (extra: ${grants.join(", ")})` : ""
          }${revokes.length > 0 ? ` (blocked: ${revokes.join(", ")})` : ""}`,
        });
      });
    }
  } catch (error) {
    if (isMissingUserPermissionTable(error)) {
      userPermissionTableSeen = false;
      throw new Error(MISSING_USER_TABLE_MESSAGE);
    }
    throw error;
  }

  return {
    permissions: await getUserPermissions(target.id, role),
    grants,
    revokes,
  };
}
