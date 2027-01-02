// Automatic permission-guard coverage check.
// Every page, layout, server action file and API route under src/app must be in
// scripts/permission-routes.ts and must call the guard listed for it. Every
// exported server action and route handler must call a guard of its own. A new
// protected path with no entry or no guard fails this check.

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ALL_PERMISSION_KEYS } from "../src/lib/permissions";
import { ROUTE_GUARDS } from "./permission-routes";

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

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const ROUTE_FILE = /^(page\.tsx|layout\.tsx|route\.ts|actions\.ts|.+-actions\.ts)$/;

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (ROUTE_FILE.test(entry.name)) out.push(full);
  }
  return out;
}

function relative(file: string): string {
  return path.relative(root, file).split(path.sep).join("/");
}

const ACTION_GUARD = /requirePermission\(|requireAnyPermission\(|requireUser\(/;
const ROUTE_GUARD = /requirePermission\(|requireAnyPermission\(|requireUser\(|getCurrentUser\(/;

function exportedFunctions(source: string, names: RegExp): Array<{ name: string; body: string }> {
  const matches = [...source.matchAll(names)];
  return matches.map((match, index) => {
    const start = match.index ?? 0;
    const end = index + 1 < matches.length ? (matches[index + 1].index ?? source.length) : source.length;
    return { name: `${match[1]}`, body: source.slice(start, end) };
  });
}

function main() {
  section("Route guard list coverage");
  const discovered = walk(path.join(root, "src/app")).map(relative).sort();
  const listed = Object.keys(ROUTE_GUARDS).sort();
  const listedSet = new Set(listed);
  const discoveredSet = new Set(discovered);

  const unlisted = discovered.filter((file) => !listedSet.has(file));
  check(
    "every page, layout, server action file and API route is in the route-to-permission list",
    unlisted.length === 0,
    unlisted.join(", "),
  );
  const stale = listed.filter((file) => !discoveredSet.has(file));
  check("route list has no stale file entries", stale.length === 0, stale.join(", "));

  const permissionKeys = new Set(ALL_PERMISSION_KEYS);
  const badKeys = listed.flatMap((file) =>
    ROUTE_GUARDS[file]
      .filter((token) => !token.startsWith("@") && !permissionKeys.has(token))
      .map((token) => `${file}: ${token}`),
  );
  check("every route permission is a known permission key", badKeys.length === 0, badKeys.join(", "));

  section("Route guards match the list");
  const missingGuard: string[] = [];
  const missingSignedIn: string[] = [];
  const missingSettings: string[] = [];
  const publicGuarded: string[] = [];
  for (const file of listed) {
    if (!discoveredSet.has(file)) continue;
    const source = readFileSync(path.join(root, file), "utf8");
    const tokens = ROUTE_GUARDS[file];
    if (tokens.length === 0) {
      missingGuard.push(`${file}: no guard tokens`);
      continue;
    }
    if (tokens.includes("@public")) {
      // Login and passkey sign-in routes may read the session to redirect signed-in users,
      // but they must not require a user or a permission.
      if (ACTION_GUARD.test(source)) publicGuarded.push(file);
      continue;
    }
    for (const token of tokens) {
      if (token === "@signedIn") {
        if (!/requireUser\(/.test(source) && !/getCurrentUser\(/.test(source)) {
          missingSignedIn.push(file);
        }
      } else if (token === "@settings") {
        if (
          !source.includes("requireAnyPermission(") ||
          !source.includes("SETTINGS_AREA_PERMISSIONS")
        ) {
          missingSettings.push(file);
        }
      } else if (
        !source.includes(`requirePermission("${token}")`) &&
        !source.includes(`userHasPermission(user, "${token}")`)
      ) {
        missingGuard.push(`${file}: ${token}`);
      }
    }
  }
  check(
    "every protected route calls its required permission guard",
    missingGuard.length === 0,
    missingGuard.join(", "),
  );
  check(
    "every signed-in route calls requireUser or getCurrentUser",
    missingSignedIn.length === 0,
    missingSignedIn.join(", "),
  );
  check(
    "settings area routes use requireAnyPermission with SETTINGS_AREA_PERMISSIONS",
    missingSettings.length === 0,
    missingSettings.join(", "),
  );
  check(
    "public routes stay free of sign-in and permission guards",
    publicGuarded.length === 0,
    publicGuarded.join(", "),
  );

  section("Every exported action and route handler has its own guard");
  const unguardedActions: string[] = [];
  const unguardedHandlers: string[] = [];
  for (const file of listed) {
    if (!discoveredSet.has(file)) continue;
    if (ROUTE_GUARDS[file].includes("@public")) continue;
    const source = readFileSync(path.join(root, file), "utf8");
    const base = path.basename(file);
    if (base === "actions.ts" || base.endsWith("-actions.ts")) {
      const fns = exportedFunctions(source, /export async function\s+(\w+)/g);
      if (fns.length === 0) unguardedActions.push(`${file}: no exported action found`);
      for (const fn of fns) {
        if (!ACTION_GUARD.test(fn.body)) unguardedActions.push(`${file}: ${fn.name}`);
      }
    } else if (base === "route.ts") {
      const handlers = exportedFunctions(
        source,
        /export async function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g,
      );
      if (handlers.length === 0) unguardedHandlers.push(`${file}: no exported handler found`);
      for (const handler of handlers) {
        if (!ROUTE_GUARD.test(handler.body)) unguardedHandlers.push(`${file}: ${handler.name}`);
      }
    } else if (base === "page.tsx" || base === "layout.tsx") {
      if (!ACTION_GUARD.test(source)) missingGuard.push(`${file}: page has no guard call`);
    }
  }
  check(
    "every exported server action calls a guard",
    unguardedActions.length === 0,
    unguardedActions.join(", "),
  );
  check(
    "every exported API route handler calls a guard",
    unguardedHandlers.length === 0,
    unguardedHandlers.join(", "),
  );

  console.log(`\n${passed} checks passed, ${failures.length} failed.`);
  if (failures.length > 0) {
    console.error("Failed checks:");
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exitCode = 1;
  }
}

main();
