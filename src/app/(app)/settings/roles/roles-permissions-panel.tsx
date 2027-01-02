"use client";

import { useMemo, useState, useTransition } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  ALL_PERMISSION_KEYS,
  PERMISSION_GROUPS,
  ROLE_LABELS,
  USER_ROLES,
  defaultPermissionMatrix,
  orderedPermissionKeys,
  type UserRole,
} from "@/lib/permissions";
import { ROLE_BADGE } from "../role-styles";
import { saveRolePermissionsAction } from "./actions";

type Matrix = Record<UserRole, string[]>;

function cloneMatrix(matrix: Matrix): Matrix {
  return {
    ADMIN: [...matrix.ADMIN],
    MANAGER: [...matrix.MANAGER],
    SUPERVISOR: [...matrix.SUPERVISOR],
    CASHIER: [...matrix.CASHIER],
  };
}

function roleHas(matrix: Matrix, role: UserRole, key: string): boolean {
  return role === "ADMIN" || matrix[role].includes(key);
}

export function RolesPermissionsPanel({
  initialMatrix,
  roleUserCounts,
}: {
  initialMatrix: Matrix;
  roleUserCounts: Record<UserRole, number>;
}) {
  const [savedMatrix, setSavedMatrix] = useState<Matrix>(() => cloneMatrix(initialMatrix));
  const [matrix, setMatrix] = useState<Matrix>(() => cloneMatrix(initialMatrix));
  const [query, setQuery] = useState("");
  const [groupFilter, setGroupFilter] = useState("all");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const dirty = useMemo(
    () => JSON.stringify(matrix) !== JSON.stringify(savedMatrix),
    [matrix, savedMatrix],
  );

  const groups = useMemo(() => {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return PERMISSION_GROUPS.map((group) => ({
      ...group,
      permissions: group.permissions.filter((permission) => {
        if (groupFilter !== "all" && groupFilter !== group.id) return false;
        if (tokens.length === 0) return true;
        const haystack =
          `${group.title} ${permission.label} ${permission.description}`.toLowerCase();
        return tokens.every((token) => haystack.includes(token));
      }),
    })).filter((group) => group.permissions.length > 0);
  }, [groupFilter, query]);

  const togglePermission = (role: UserRole, key: string) => {
    if (role === "ADMIN" || pending) return;
    setMessage(null);
    setMatrix((prev) => {
      const set = new Set(prev[role]);
      if (set.has(key)) set.delete(key);
      else set.add(key);
      return { ...prev, [role]: orderedPermissionKeys(set) };
    });
  };

  const setGroupForRole = (role: UserRole, keys: string[], enabled: boolean) => {
    if (role === "ADMIN" || pending) return;
    setMessage(null);
    setMatrix((prev) => {
      const set = new Set(prev[role]);
      for (const key of keys) {
        if (enabled) set.add(key);
        else set.delete(key);
      }
      return { ...prev, [role]: orderedPermissionKeys(set) };
    });
  };

  const toggleCollapsed = (groupId: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const resetDefaults = () => {
    setMessage(null);
    setMatrix(defaultPermissionMatrix());
  };

  const save = () => {
    setMessage(null);
    startTransition(async () => {
      try {
        const result = await saveRolePermissionsAction(matrix);
        if (!result.ok) {
          setMessage({ kind: "error", text: result.error });
          return;
        }
        const next = cloneMatrix(result.matrix);
        setSavedMatrix(next);
        setMatrix(cloneMatrix(next));
        setMessage({ kind: "ok", text: result.message });
      } catch (err) {
        setMessage({
          kind: "error",
          text: err instanceof Error ? err.message : "Could not save permissions.",
        });
      }
    });
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {USER_ROLES.map((role) => {
          const allowed = role === "ADMIN" ? ALL_PERMISSION_KEYS.length : matrix[role].length;
          const percent = Math.round((allowed / ALL_PERMISSION_KEYS.length) * 100);
          return (
            <div key={role} className="rounded-xl border bg-card p-3.5 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <Badge className={cn("border-0", ROLE_BADGE[role])}>{ROLE_LABELS[role]}</Badge>
                <span className="text-2xl font-bold leading-none">{percent}%</span>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {allowed} of {ALL_PERMISSION_KEYS.length} operations allowed ·{" "}
                {roleUserCounts[role]} {roleUserCounts[role] === 1 ? "user" : "users"}
              </p>
            </div>
          );
        })}
      </div>

      <div className="rounded-xl border bg-card p-3 shadow-sm">
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-input bg-background px-2.5 py-1.5 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search operation name or description…"
              aria-label="Search operations"
              className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground/70"
            />
          </div>
          <div className="flex items-center gap-2 overflow-x-auto pb-1 lg:pb-0">
            <span className="shrink-0 text-xs font-medium text-muted-foreground">Filter Group:</span>
            <button
              type="button"
              onClick={() => setGroupFilter("all")}
              className={cn(
                "shrink-0 rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer",
                groupFilter === "all"
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:bg-accent hover:text-accent-foreground",
              )}
            >
              All Groups
            </button>
            {PERMISSION_GROUPS.map((group) => (
              <button
                key={group.id}
                type="button"
                onClick={() => setGroupFilter(group.id)}
                className={cn(
                  "shrink-0 rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer",
                  groupFilter === group.id
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                )}
              >
                {group.title}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-xs text-muted-foreground">
          <span>
            {groups.length} group{groups.length === 1 ? "" : "s"} shown · {ALL_PERMISSION_KEYS.length}{" "}
            operations total · Admin is always 100%
          </span>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={resetDefaults} disabled={pending}>
              <RotateCcw className="h-4 w-4" /> Reset to defaults
            </Button>
            <Button type="button" size="sm" onClick={save} disabled={pending || !dirty}>
              <Save className="h-4 w-4" />
              {pending ? "Saving…" : dirty ? "Save permissions" : "Saved"}
            </Button>
          </div>
        </div>
        {message && (
          <p
            className={cn(
              "mt-2 rounded-md px-3 py-2 text-sm",
              message.kind === "ok"
                ? "bg-emerald-50 text-emerald-900"
                : "bg-red-50 text-red-900",
            )}
          >
            {message.text}
          </p>
        )}
      </div>

      {groups.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
          No operations match your search.
        </p>
      ) : (
        groups.map((group) => {
          const isCollapsed = collapsed.has(group.id);
          const keys = group.permissions.map((permission) => permission.key);
          return (
            <section key={group.id} className="overflow-hidden rounded-xl border bg-card shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-2 border-b bg-amber-50/60 px-4 py-3">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-800">
                    <ShieldCheck className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-semibold">{group.title}</h2>
                      <Badge variant="secondary">{group.permissions.length} Operations</Badge>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">{group.description}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => toggleCollapsed(group.id)}
                  aria-expanded={!isCollapsed}
                  className="flex shrink-0 cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  {isCollapsed ? "Expand" : "Collapse"}
                  {isCollapsed ? (
                    <ChevronDown className="h-4 w-4" />
                  ) : (
                    <ChevronUp className="h-4 w-4" />
                  )}
                </button>
              </div>

              {!isCollapsed && (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[980px] text-sm">
                    <thead>
                      <tr className="border-b bg-muted/35 align-top">
                        <th className="w-[34%] px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          Operation &amp; Description
                        </th>
                        {USER_ROLES.map((role) => {
                          const allOn = role === "ADMIN" || keys.every((key) => roleHas(matrix, role, key));
                          const allOff = role !== "ADMIN" && keys.every((key) => !roleHas(matrix, role, key));
                          return (
                            <th key={role} className="min-w-[150px] px-3 py-3 text-center">
                              <span
                                className={cn(
                                  "inline-block rounded-full px-3 py-1 text-[11px] font-semibold",
                                  ROLE_BADGE[role],
                                )}
                              >
                                {ROLE_LABELS[role]}
                              </span>
                              <div className="mt-2 flex items-center justify-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setGroupForRole(role, keys, true)}
                                  disabled={role === "ADMIN" || pending || allOn}
                                  className="cursor-pointer text-[10px] font-semibold text-blue-700 hover:underline disabled:cursor-default disabled:opacity-40 disabled:no-underline"
                                >
                                  Enable all
                                </button>
                                <span className="text-muted-foreground/50">|</span>
                                <button
                                  type="button"
                                  onClick={() => setGroupForRole(role, keys, false)}
                                  disabled={role === "ADMIN" || pending || allOff}
                                  className="cursor-pointer text-[10px] font-semibold text-rose-700 hover:underline disabled:cursor-default disabled:opacity-40 disabled:no-underline"
                                >
                                  Disable all
                                </button>
                              </div>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {group.permissions.map((permission, index) => (
                        <tr
                          key={permission.key}
                          className={cn(
                            "border-b last:border-b-0",
                            index % 2 === 1 && "bg-muted/15",
                          )}
                        >
                          <td className="px-4 py-2.5">
                            <p className="font-medium leading-snug">{permission.label}</p>
                            <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
                              {permission.description}
                            </p>
                          </td>
                          {USER_ROLES.map((role) => {
                            const checked = roleHas(matrix, role, permission.key);
                            return (
                              <td key={role} className="px-3 py-2.5 text-center">
                                <label className="inline-flex cursor-pointer items-center justify-center">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={role === "ADMIN" || pending}
                                    onChange={() => togglePermission(role, permission.key)}
                                    aria-label={`${permission.label} for ${ROLE_LABELS[role]}`}
                                    className="peer sr-only"
                                  />
                                  <span
                                    className={cn(
                                      "flex h-5 w-5 items-center justify-center rounded border transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-ring/40",
                                      checked
                                        ? "border-primary bg-primary text-primary-foreground"
                                        : "border-input bg-background text-transparent",
                                      role === "ADMIN" && "opacity-70",
                                    )}
                                    aria-hidden
                                  >
                                    <Check className="h-3.5 w-3.5" strokeWidth={3} />
                                  </span>
                                </label>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          );
        })
      )}
    </div>
  );
}
