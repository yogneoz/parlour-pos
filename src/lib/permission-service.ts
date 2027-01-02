// Server-side role permission storage. Defaults live in permissions.ts; the
// RolePermission table stores explicit overrides saved from the roles screen.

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

// True once the table is seen. False is not cached so a migration made while the
// server runs starts taking effect on the next request.
let permissionTableSeen = false;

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

function isMissingPermissionTable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: unknown; message?: unknown };
  return (
    candidate.code === "P2021" ||
    (typeof candidate.message === "string" && candidate.message.includes("RolePermission"))
  );
}

async function loadPermissionRows(client: Pick<typeof prisma, "rolePermission"> = prisma) {
  if (!(await hasPermissionTable())) return [] as PermissionRow[];
  try {
    return await client.rolePermission.findMany();
  } catch (error) {
    if (isMissingPermissionTable(error)) return [] as PermissionRow[];
    throw error;
  }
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
