// Regression checks for the four role-permission feature:
// role defaults, editable overrides and audit, missing-table behavior contract,
// role changes in user management, permission guards, and sidebar mapping.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { prisma, ensureWal } from "../src/lib/db";
import {
  ALL_PERMISSION_KEYS,
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_GROUPS,
  ROLE_LABELS,
  SETTINGS_AREA_PERMISSIONS,
  USER_ROLES,
  defaultPermissionMatrix,
  defaultPermissionsForRole,
  normalizeUserRole,
  orderedPermissionKeys,
  roleLabel,
} from "../src/lib/permissions";
import {
  getRolePermissionMatrix,
  getRolePermissions,
  getUserPermissionOverrides,
  getUserPermissions,
  listUsersWithPermission,
  roleHasPermission,
  roleHasPermissionWithClient,
  setRolePermissions,
  setUserPermissions,
  userHasPermissionById,
  userHasPermissionWithClient,
} from "../src/lib/permission-service";
import { createUser, setUserRole } from "../src/lib/security-service";

let passed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

async function rejects(fn: () => Promise<unknown>, contains?: string): Promise<boolean> {
  try {
    await fn();
    return false;
  } catch (err) {
    if (!contains) return true;
    return err instanceof Error && err.message.toLowerCase().includes(contains.toLowerCase());
  }
}

class Rollback extends Error {}

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function source(relative: string): string {
  return readFileSync(path.join(root, relative), "utf8");
}

async function main() {
  await ensureWal();

  section("Role and permission registry");
  check(
    "four roles exist with labels",
    USER_ROLES.length === 4 &&
      USER_ROLES.every((role) => Boolean(ROLE_LABELS[role])) &&
      USER_ROLES.join(",") === "ADMIN,MANAGER,SUPERVISOR,CASHIER",
  );
  check(
    "eight groups hold 46 unique permission keys",
    PERMISSION_GROUPS.length === 8 &&
      ALL_PERMISSION_KEYS.length === 46 &&
      new Set(ALL_PERMISSION_KEYS).size === ALL_PERMISSION_KEYS.length &&
      PERMISSION_GROUPS.every((group) => group.permissions.length > 0),
  );
  check(
    "admin.settings is split into six admin permissions",
    !ALL_PERMISSION_KEYS.includes("admin.settings") &&
      ["admin.backup", "admin.company", "admin.users", "admin.demo", "admin.setup", "admin.audit"].every(
        (key) => ALL_PERMISSION_KEYS.includes(key),
      ) &&
      SETTINGS_AREA_PERMISSIONS.length === 9 &&
      SETTINGS_AREA_PERMISSIONS.every((key) => key.startsWith("admin.")) &&
      defaultPermissionsForRole("MANAGER").every((key) => !key.startsWith("admin.")),
  );
  check(
    "Manager defaults to 37 non-admin operations",
    DEFAULT_ROLE_PERMISSIONS.MANAGER.length === 37 &&
      DEFAULT_ROLE_PERMISSIONS.MANAGER.every((key) => !key.startsWith("admin.")),
  );
  check("Supervisor defaults to 28 operations", DEFAULT_ROLE_PERMISSIONS.SUPERVISOR.length === 28);
  check("Cashier defaults to 15 operations", DEFAULT_ROLE_PERMISSIONS.CASHIER.length === 15);
  check(
    "Discount Approval default is on for Manager and Supervisor, off for Cashier",
    DEFAULT_ROLE_PERMISSIONS.MANAGER.includes("sales.discount_approval") &&
      DEFAULT_ROLE_PERMISSIONS.SUPERVISOR.includes("sales.discount_approval") &&
      !DEFAULT_ROLE_PERMISSIONS.CASHIER.includes("sales.discount_approval") &&
      PERMISSION_GROUPS.some(
        (group) =>
          group.id === "sales" &&
          group.permissions.some((permission) => permission.key === "sales.discount_approval"),
      ),
  );
  check(
    "Admin always gets all 46 operations",
    defaultPermissionsForRole("ADMIN").length === 46 &&
      defaultPermissionsForRole("admin").length === 46 &&
      defaultPermissionMatrix().ADMIN.length === 46,
  );
  check(
    "unknown role values fall back to Cashier",
    normalizeUserRole("boss") === "CASHIER" &&
      normalizeUserRole(null) === "CASHIER" &&
      roleLabel("unknown") === "Cashier" &&
      defaultPermissionsForRole("boss").length === 15,
  );
  check(
    "ordered keys follow registry order",
    orderedPermissionKeys(["admin.roles", "sales.pos", "academy.fees"]).join(",") ===
      "sales.pos,academy.fees,admin.roles",
  );

  const admin = await prisma.user.findFirst({
    where: { role: "ADMIN", active: true },
    orderBy: { username: "asc" },
  });
  if (!admin) throw new Error("An active seeded Admin user is required for permission checks.");

  section("Stored overrides and audit");
  const beforeRows = await prisma.rolePermission.findMany();
  const beforeAuditIds = new Set(
    (
      await prisma.auditLog.findMany({
        where: { action: "ROLE_PERMISSIONS_UPDATE" },
        select: { id: true },
      })
    ).map((row) => row.id),
  );
  try {
    const fresh = await getRolePermissionMatrix();
    check(
      "fresh database matrix matches defaults",
      JSON.stringify(fresh) === JSON.stringify(defaultPermissionMatrix()),
    );
    check("Admin role permissions are always 46", (await getRolePermissions("ADMIN")).length === 46);

    const input = {
      ADMIN: ["sales.pos"],
      MANAGER: ["sales.pos", "reports.view", "bogus.key", "sales.pos", "admin.roles"],
      SUPERVISOR: ["academy.fees"],
      CASHIER: [],
    };
    const saved = await setRolePermissions(input, admin.id);
    check(
      "save ignores invalid keys and duplicates",
      saved.matrix.MANAGER.join(",") === "sales.pos,reports.view,admin.roles",
      saved.matrix.MANAGER.join(","),
    );
    check("Admin input cannot limit Admin", saved.matrix.ADMIN.length === 46);
    check(
      "changed roles list only edited roles",
      [...saved.changedRoles].sort().join(",") === "CASHIER,MANAGER,SUPERVISOR",
      saved.changedRoles.join(","),
    );
    check(
      "saved permissions read back correctly",
      (await getRolePermissions("MANAGER")).join(",") === "sales.pos,reports.view,admin.roles" &&
        (await getRolePermissions("SUPERVISOR")).join(",") === "academy.fees" &&
        (await getRolePermissions("CASHIER")).length === 0,
    );
    check(
      "permission checks follow saved overrides",
      (await roleHasPermission("ADMIN", "admin.roles")) &&
        (await roleHasPermission("MANAGER", "reports.view")) &&
        !(await roleHasPermission("MANAGER", "sales.dues")) &&
        !(await roleHasPermission("CASHIER", "sales.pos")),
    );

    const audits = await prisma.auditLog.findMany({
      where: { action: "ROLE_PERMISSIONS_UPDATE", entity: "RolePermission", userId: admin.id },
    });
    check(
      "each changed role writes an audit row",
      ["CASHIER", "MANAGER", "SUPERVISOR"].every((role) =>
        audits.some(
          (row) => row.entityId === role && (row.details ?? "").includes(ROLE_LABELS[role as keyof typeof ROLE_LABELS]),
        ),
      ),
    );

    const again = await setRolePermissions(input, admin.id);
    check("re-saving the same matrix changes no roles", again.changedRoles.length === 0);

    const partial = await setRolePermissions({ CASHIER: ["sales.pos"] }, admin.id);
    check(
      "missing role entries fall back to defaults",
      partial.matrix.MANAGER.length === 37 &&
        partial.matrix.SUPERVISOR.length === 28 &&
        partial.matrix.CASHIER.join(",") === "sales.pos",
    );
    const withDiscount = await setRolePermissions(
      { CASHIER: ["sales.pos", "sales.discount_approval"] },
      admin.id,
    );
    const txCanApproveDiscount = await prisma.$transaction((tx) =>
      roleHasPermissionWithClient(tx, "CASHIER", "sales.discount_approval"),
    );
    const txCanUsePos = await prisma.$transaction((tx) =>
      roleHasPermissionWithClient(tx, "CASHIER", "sales.pos"),
    );
    check(
      "saved override can grant discount approval to Cashier",
      withDiscount.matrix.CASHIER.includes("sales.discount_approval") &&
        (await roleHasPermission("CASHIER", "sales.discount_approval")) &&
        !(await roleHasPermission("CASHIER", "sales.returns")) &&
        txCanApproveDiscount &&
        txCanUsePos,
    );
  } finally {
    const afterAuditIds = await prisma.auditLog.findMany({
      where: { action: "ROLE_PERMISSIONS_UPDATE" },
      select: { id: true },
    });
    const createdAuditIds = afterAuditIds.map((row) => row.id).filter((id) => !beforeAuditIds.has(id));
    if (createdAuditIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { id: { in: createdAuditIds } } });
    }
    await prisma.rolePermission.deleteMany();
    if (beforeRows.length > 0) await prisma.rolePermission.createMany({ data: beforeRows });
  }
  const restoredRows = await prisma.rolePermission.findMany({
    select: { role: true, permission: true, allowed: true },
  });
  const normalizeRows = (rows: typeof restoredRows) =>
    JSON.stringify(
      rows
        .map((row) => `${row.role}:${row.permission}:${row.allowed}`)
        .sort(),
    );
  check(
    "permission rows restored after checks",
    normalizeRows(restoredRows) === normalizeRows(beforeRows),
  );

  section("Per-user permission exceptions");
  const beforeUserPermRows = await prisma.userPermission.findMany();
  const beforeAllAuditIds = new Set(
    (await prisma.auditLog.findMany({ select: { id: true } })).map((row) => row.id),
  );
  const tempPermissionUsers: string[] = [];
  try {
    const grantUser = await prisma.$transaction((tx) =>
      createUser(tx, {
        username: "perm.cash1",
        name: "Perm Cash One",
        role: "CASHIER",
        pin: "2468",
        confirmPin: "2468",
        actorId: admin.id,
      }),
    );
    const otherUser = await prisma.$transaction((tx) =>
      createUser(tx, {
        username: "perm.cash2",
        name: "Perm Cash Two",
        role: "CASHIER",
        pin: "2468",
        confirmPin: "2468",
        actorId: admin.id,
      }),
    );
    tempPermissionUsers.push(grantUser.id, otherUser.id);
    const cashierBase = await getRolePermissions("CASHIER");
    check(
      "user permissions match the role before any exception",
      (await getUserPermissions(grantUser.id, "CASHIER")).join(",") === cashierBase.join(",") &&
        (await getUserPermissionOverrides(grantUser.id)).length === 0,
    );
    const granted = await setUserPermissions(
      {
        userId: grantUser.id,
        permissions: [...cashierBase, "sales.discount_approval", "bogus.key"],
      },
      admin.id,
    );
    check(
      "per-user grant adds Discount Approval and ignores unknown keys",
      granted.permissions.includes("sales.discount_approval") &&
        granted.grants.join(",") === "sales.discount_approval" &&
        !granted.permissions.includes("bogus.key"),
      `grants=${granted.grants.join(",")}`,
    );
    check(
      "per-user grant stays on one user and leaves the role alone",
      (await getUserPermissions(otherUser.id, "CASHIER")).includes("sales.discount_approval") === false &&
        (await userHasPermissionById(grantUser.id, "CASHIER", "sales.discount_approval")) &&
        !(await userHasPermissionById(otherUser.id, "CASHIER", "sales.discount_approval")) &&
        !(await getRolePermissions("CASHIER")).includes("sales.discount_approval"),
    );
    const txGrant = await prisma.$transaction((tx) =>
      userHasPermissionWithClient(tx, { id: grantUser.id, role: "CASHIER" }, "sales.discount_approval"),
    );
    const txOther = await prisma.$transaction((tx) =>
      userHasPermissionWithClient(tx, { id: otherUser.id, role: "CASHIER" }, "sales.discount_approval"),
    );
    check("transaction permission check follows per-user grants", txGrant && !txOther);
    const overrides = await getUserPermissionOverrides(grantUser.id);
    check(
      "only the difference from the role is stored",
      overrides.length === 1 &&
        overrides[0].permission === "sales.discount_approval" &&
        overrides[0].allowed === true,
    );
    const approvers = await listUsersWithPermission("sales.discount_approval");
    check(
      "approver list includes a user with a per-user grant only",
      approvers.some((user) => user.id === grantUser.id) &&
        !approvers.some((user) => user.id === otherUser.id),
    );
    const revoked = await setUserPermissions(
      { userId: grantUser.id, permissions: cashierBase.filter((key) => key !== "sales.returns") },
      admin.id,
    );
    check(
      "per-user block removes a role permission for one user only",
      !revoked.permissions.includes("sales.returns") &&
        revoked.revokes.join(",") === "sales.returns" &&
        (await getUserPermissions(otherUser.id, "CASHIER")).includes("sales.returns") &&
        (await getUserPermissionOverrides(grantUser.id)).some(
          (row) => row.permission === "sales.returns" && row.allowed === false,
        ),
      `revokes=${revoked.revokes.join(",")}`,
    );
    const reset = await setUserPermissions({ userId: grantUser.id, permissions: cashierBase }, admin.id);
    check(
      "returning to role permissions clears the saved exceptions",
      reset.permissions.join(",") === cashierBase.join(",") &&
        reset.grants.length === 0 &&
        reset.revokes.length === 0 &&
        (await getUserPermissionOverrides(grantUser.id)).length === 0,
    );
    const permAudit = await prisma.auditLog.findFirst({
      where: { action: "USER_PERMISSIONS_UPDATE", entityId: grantUser.id, userId: admin.id },
    });
    check(
      "user permission change writes an audit row with the username",
      Boolean(permAudit && (permAudit.details ?? "").includes("perm.cash1")),
    );
    check(
      "Admin cannot get per-user exceptions",
      await rejects(
        () => setUserPermissions({ userId: admin.id, permissions: [] }, admin.id),
        "admin always",
      ),
    );
  } finally {
    await prisma.userPermission.deleteMany();
    if (beforeUserPermRows.length > 0) {
      await prisma.userPermission.createMany({ data: beforeUserPermRows });
    }
    const newAuditIds = (await prisma.auditLog.findMany({ select: { id: true } }))
      .map((row) => row.id)
      .filter((id) => !beforeAllAuditIds.has(id));
    if (newAuditIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { id: { in: newAuditIds } } });
    }
    if (tempPermissionUsers.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: tempPermissionUsers } } });
    }
  }
  const restoredUserPermRows = await prisma.userPermission.findMany();
  check(
    "per-user permission rows restored after checks",
    restoredUserPermRows.length === beforeUserPermRows.length,
  );

  section("User role management");
  const beforeUserCount = await prisma.user.count();
  try {
    await prisma.$transaction(
      async (tx) => {
        const cashier = await createUser(tx, {
          username: "role.cashier",
          name: "Role Cashier",
          role: "CASHIER",
          pin: "2468",
          confirmPin: "2468",
          actorId: admin.id,
        });
        const supervisor = await createUser(tx, {
          username: "role.supervisor",
          name: "Role Supervisor",
          role: "SUPERVISOR",
          pin: "2468",
          confirmPin: "2468",
          actorId: admin.id,
        });
        const manager = await createUser(tx, {
          username: "role.manager",
          name: "Role Manager",
          role: "MANAGER",
          pin: "2468",
          confirmPin: "2468",
          actorId: admin.id,
        });
        check(
          "createUser accepts Cashier, Supervisor and Manager",
          cashier.role === "CASHIER" && supervisor.role === "SUPERVISOR" && manager.role === "MANAGER",
        );
        check(
          "createUser rejects an unknown role",
          await rejects(
            () =>
              createUser(tx, {
                username: "role.boss",
                name: "Role Boss",
                role: "BOSS",
                pin: "2468",
                confirmPin: "2468",
                actorId: admin.id,
              }),
            "valid role",
          ),
        );
        check(
          "setUserRole blocks changing your own role",
          await rejects(
            () => setUserRole(tx, { userId: admin.id, role: "CASHIER", actorId: admin.id }),
            "own role",
          ),
        );
        check(
          "setUserRole blocks the same role",
          await rejects(
            () => setUserRole(tx, { userId: supervisor.id, role: "SUPERVISOR", actorId: admin.id }),
            "already supervisor",
          ),
        );
        check(
          "setUserRole rejects an unknown role",
          await rejects(
            () => setUserRole(tx, { userId: supervisor.id, role: "BOSS", actorId: admin.id }),
            "valid role",
          ),
        );

        const before = await tx.user.findUnique({
          where: { id: supervisor.id },
          select: { sessionVersion: true },
        });
        await setUserRole(tx, { userId: supervisor.id, role: "MANAGER", actorId: admin.id });
        const after = await tx.user.findUnique({
          where: { id: supervisor.id },
          select: { role: true, sessionVersion: true },
        });
        check(
          "setUserRole updates role and increments session version",
          after?.role === "MANAGER" && after.sessionVersion === (before?.sessionVersion ?? 0) + 1,
        );
        const roleAudit = await tx.auditLog.findFirst({
          where: { action: "USER_ROLE_UPDATE", entityId: supervisor.id },
        });
        check(
          "setUserRole writes an audit row with the actor",
          Boolean(
            roleAudit &&
              roleAudit.userId === admin.id &&
              (roleAudit.details ?? "").includes("SUPERVISOR -> MANAGER"),
          ),
        );

        await tx.user.updateMany({
          where: { role: "ADMIN", id: { not: admin.id } },
          data: { active: false },
        });
        check(
          "last active Admin cannot be demoted",
          await rejects(
            () => setUserRole(tx, { userId: admin.id, role: "SUPERVISOR", actorId: supervisor.id }),
            "at least one active Admin",
          ),
        );

        const secondAdmin = await createUser(tx, {
          username: "role.admin2",
          name: "Role Admin Two",
          role: "ADMIN",
          pin: "2468",
          confirmPin: "2468",
          actorId: admin.id,
        });
        const adminBefore = await tx.user.findUnique({
          where: { id: admin.id },
          select: { sessionVersion: true },
        });
        await setUserRole(tx, {
          userId: admin.id,
          role: "SUPERVISOR",
          actorId: secondAdmin.id,
        });
        const demotedAdmin = await tx.user.findUnique({
          where: { id: admin.id },
          select: { role: true, active: true, sessionVersion: true },
        });
        check(
          "Admin can be demoted when another active Admin exists",
          demotedAdmin?.role === "SUPERVISOR" &&
            demotedAdmin.active &&
            demotedAdmin.sessionVersion === (adminBefore?.sessionVersion ?? 0) + 1,
        );

        throw new Rollback();
      },
      { timeout: 30_000 },
    );
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }
  check("role change checks roll back cleanly", (await prisma.user.count()) === beforeUserCount);

  section("Permission guards, routes and sidebar");
  const appFiles = walk(path.join(root, "src/app"));
  const relative = (file: string) => path.relative(root, file).split(path.sep).join("/");
  const adminGuardFiles = appFiles.filter((file) => readFileSync(file, "utf8").includes("requireAdmin("));
  check(
    "no app page, action or route calls requireAdmin",
    adminGuardFiles.length === 0,
    adminGuardFiles.map(relative).join(", "),
  );
  const allowedRequireUser = new Set([
    "src/app/(app)/layout.tsx",
    "src/app/(app)/page.tsx",
    "src/app/(app)/account/page.tsx",
    "src/app/(app)/account/actions.ts",
    "src/app/(app)/search/page.tsx",
    "src/app/(app)/academy/receipt/[id]/page.tsx",
    "src/app/receipt/[id]/page.tsx",
  ]);
  const requireUserViolations = appFiles.filter((file) => {
    const rel = relative(file);
    return readFileSync(file, "utf8").includes("requireUser(") && !allowedRequireUser.has(rel);
  });
  check(
    "requireUser stays only on shared account, receipt, search and shell pages",
    requireUserViolations.length === 0,
    requireUserViolations.map(relative).join(", "),
  );

  const sidebar = source("src/components/sidebar-nav.tsx");
  const actionOnlyKeys = new Set(["academy.fee_adjustments", "sales.discount_approval"]);
  const settingsSectionKeys = new Set([
    "admin.backup",
    "admin.company",
    "admin.users",
    "admin.demo",
    "admin.setup",
    "admin.audit",
  ]);
  const missingSidebar = ALL_PERMISSION_KEYS.filter(
    (key) =>
      !actionOnlyKeys.has(key) &&
      !settingsSectionKeys.has(key) &&
      !sidebar.includes(`permission: "${key}"`),
  );
  check(
    "sidebar maps 38 literal page permissions and keeps action-only and settings-section keys off the menu",
    missingSidebar.length === 0 &&
      ALL_PERMISSION_KEYS.length - actionOnlyKeys.size - settingsSectionKeys.size === 38 &&
      sidebar.includes("groupsForPermissions") &&
      sidebar.includes("anyPermission: SETTINGS_AREA_PERMISSIONS") &&
      !sidebar.includes("adminOnly"),
    missingSidebar.join(", "),
  );
  check(
    "sidebar includes Roles & Permissions under admin.roles and Settings under the settings area",
    sidebar.includes('href: "/settings/roles"') &&
      sidebar.includes('permission: "admin.roles"') &&
      sidebar.includes('href: "/settings"') &&
      sidebar.includes("anyPermission: SETTINGS_AREA_PERMISSIONS"),
  );
  const rolesAction = source("src/app/(app)/settings/roles/actions.ts");
  const rolesPage = source("src/app/(app)/settings/roles/page.tsx");
  check(
    "roles screen and save action require admin.roles",
    rolesPage.includes('requirePermission("admin.roles")') &&
      rolesAction.includes('requirePermission("admin.roles")') &&
      rolesAction.includes("setRolePermissions"),
  );
  check(
    "roles screen lists users and allows inline role change",
    rolesPage.includes("RolesUsersTable") &&
      rolesPage.includes("prisma.user.findMany") &&
      source("src/app/(app)/settings/roles/roles-users-table.tsx").includes("setUserRoleAction"),
  );
  const dashboardPage = source("src/app/(app)/page.tsx");
  check(
    "dashboard hides cards and shortcuts the user cannot open",
    dashboardPage.includes("You do not have permission to open that page") &&
      !dashboardPage.includes("Only an Admin can open that page") &&
      dashboardPage.includes(".filter((a) => hasPermission(permissions, a.permission))") &&
      dashboardPage.includes(".filter((card) => card.allowed)"),
  );
  const searchPage = source("src/app/(app)/search/page.tsx");
  check(
    "search only loads records the user has permission to see",
    searchPage.includes("getUserPermissions(user.id, user.role)") &&
      searchPage.includes('can("sales.list")') &&
      searchPage.includes('can("purchases.entry")') &&
      searchPage.includes('can("finance.journals") && can("finance.reversals")') &&
      searchPage.includes('can("sales.appointments")'),
  );
  check(
    "fee adjustments permission controls the adjustment actions and buttons",
    source("src/app/(app)/academy/actions.ts").includes('requirePermission("academy.fee_adjustments")') &&
      source("src/app/(app)/academy/fees/page.tsx").includes('"academy.fee_adjustments"'),
  );
  check(
    "discount approval permission controls POS, approver list and sale posting",
    source("src/app/(app)/pos/page.tsx").includes(
      'userHasPermission(user, "sales.discount_approval")',
    ) &&
      source("src/app/(app)/pos/page.tsx").includes("listUsersWithPermission") &&
      source("src/app/(app)/pos/page.tsx").includes("canApproveDiscounts={") &&
      source("src/app/(app)/pos/page.tsx").includes("discountThresholdPaisa={") &&
      source("src/app/(app)/pos/pos-terminal.tsx").includes("canApproveDiscounts") &&
      source("src/app/(app)/pos/pos-terminal.tsx").includes("approvers") &&
      source("src/app/(app)/pos/pos-terminal.tsx").includes("discountThresholdPaisa") &&
      !source("src/app/(app)/pos/pos-terminal.tsx").includes("isAdmin") &&
      source("src/lib/sales-service.ts").includes(
        'userHasPermissionWithClient(tx, cashier, "sales.discount_approval")',
      ) &&
      source("src/lib/sales-service.ts").includes(
        'userHasPermissionWithClient(tx, candidate, "sales.discount_approval")',
      ) &&
      source("src/lib/sales-service.ts").includes("getDiscountApprovalBlock") &&
      source("src/lib/sales-service.ts").includes("discountApprovalThresholdPaisa"),
  );
  check(
    "settings area is split behind six admin guards plus roles, calendar and fiscal years",
    [
      source("src/app/(app)/settings/actions.ts").includes('requirePermission("admin.backup")'),
      source("src/app/(app)/settings/company/actions.ts").includes('requirePermission("admin.company")'),
      source("src/app/(app)/settings/company/page.tsx").includes('requirePermission("admin.company")'),
      source("src/app/(app)/settings/demo-actions.ts").includes('requirePermission("admin.demo")'),
      source("src/app/(app)/settings/setup/actions.ts").includes('requirePermission("admin.setup")'),
      source("src/app/(app)/settings/setup/page.tsx").includes('requirePermission("admin.setup")'),
      source("src/app/(app)/settings/security-actions.ts").includes('requirePermission("admin.users")'),
      source("src/app/(app)/settings/audit/page.tsx").includes('requirePermission("admin.audit")'),
      source("src/app/api/backups/[name]/route.ts").includes('userHasPermission(user, "admin.backup")'),
      rolesPage.includes('userHasPermission(user, "admin.users")'),
      source("src/app/(app)/settings/page.tsx").includes(
        "requireAnyPermission(SETTINGS_AREA_PERMISSIONS)",
      ),
      source("src/app/(app)/settings/page.tsx").includes("getUserPermissions(user.id, user.role)"),
      ["canBackup", "canCompany", "canUsers", "canDemo", "canAudit"].every((name) =>
        source("src/app/(app)/settings/page.tsx").includes(name),
      ),
    ].every(Boolean),
  );
  check(
    "per-user permission screen requires admin.users and saves exceptions",
    source("src/app/(app)/settings/users/[id]/page.tsx").includes('requirePermission("admin.users")') &&
      source("src/app/(app)/settings/users/[id]/actions.ts").includes(
        'requirePermission("admin.users")',
      ) &&
      source("src/app/(app)/settings/users/[id]/actions.ts").includes("setUserPermissions") &&
      source("src/app/(app)/settings/users-panel.tsx").includes("/settings/users/"),
  );
  check(
    "report export API checks reports.view",
    source("src/app/api/reports/[slug]/export/route.ts").includes('userHasPermission(user, "reports.view")'),
  );
  const usersPanel = source("src/app/(app)/settings/users-panel.tsx");
  const roleStyles = source("src/app/(app)/settings/role-styles.ts");
  check(
    "user management UI supports all four roles and role changes",
    ["CASHIER", "SUPERVISOR", "MANAGER", "ADMIN"].every((role) => roleStyles.includes(`"${role}"`)) &&
      usersPanel.includes("setUserRoleAction") &&
      usersPanel.includes("ROLE_OPTIONS"),
  );
  check(
    "permission service keeps missing-table fallbacks for role and user permissions",
    source("src/lib/permission-service.ts").includes('"P2021"') &&
      source("src/lib/permission-service.ts").includes("defaultPermissionsForRole") &&
      source("src/lib/permission-service.ts").includes("UserPermission"),
  );

  console.log(`\n${passed} checks passed, ${failures.length} failed.`);
  if (failures.length > 0) {
    console.error("Failed checks:");
    for (const f of failures) console.error(`  - ${f}`);
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
