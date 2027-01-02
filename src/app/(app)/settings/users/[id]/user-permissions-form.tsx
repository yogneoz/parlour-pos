"use client";

import { useActionState } from "react";
import Link from "next/link";
import { ArrowLeft, Save } from "lucide-react";
import { FormError } from "@/components/form-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { PERMISSION_GROUPS, roleLabel } from "@/lib/permissions";
import { saveUserPermissionsAction } from "./actions";

export function UserPermissionsForm({
  userId,
  name,
  username,
  role,
  rolePermissions,
  effectivePermissions,
  isAdmin,
}: {
  userId: string;
  name: string;
  username: string;
  role: string;
  rolePermissions: string[];
  effectivePermissions: string[];
  isAdmin: boolean;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(
    saveUserPermissionsAction,
    {},
  );
  const fromRole = new Set(rolePermissions);
  const allowedNow = new Set(effectivePermissions);

  return (
    <form action={formAction} className="mx-auto w-full max-w-5xl space-y-4">
      <input type="hidden" name="userId" value={userId} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-xl font-bold tracking-tight">Permissions for {name}</h1>
          <p className="text-sm text-muted-foreground">
            @{username} · {roleLabel(role)} role. Check or uncheck permissions for this user
            only. Badges show what the role allows. Other users in the role stay the same.
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/settings">
            <ArrowLeft className="h-4 w-4" /> Back to settings
          </Link>
        </Button>
      </div>

      {isAdmin ? (
        <p className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
          Admin always has every permission. Choose another user to set per-user permissions.
        </p>
      ) : (
        <div className="space-y-3">
          {PERMISSION_GROUPS.map((group) => (
            <section key={group.id} className="rounded-lg border bg-card">
              <div className="border-b px-4 py-2.5">
                <h2 className="text-sm font-semibold">{group.title}</h2>
                <p className="text-xs text-muted-foreground">{group.description}</p>
              </div>
              <ul className="divide-y">
                {group.permissions.map((permission) => (
                  <li
                    key={permission.key}
                    className="flex items-start justify-between gap-3 px-4 py-2.5"
                  >
                    <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
                      <input
                        type="checkbox"
                        name="permission"
                        value={permission.key}
                        defaultChecked={allowedNow.has(permission.key)}
                        className="mt-0.5 h-4 w-4 shrink-0 accent-rose-700"
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">{permission.label}</span>
                        <span className="block text-xs leading-relaxed text-muted-foreground">
                          {permission.description}
                        </span>
                      </span>
                    </label>
                    <Badge variant="secondary" className="shrink-0 text-[10px]">
                      {fromRole.has(permission.key) ? "Role allows" : "Role does not allow"}
                    </Badge>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <FormError error={state.error} />
      {!isAdmin && (
        <div className="flex justify-end">
          <SubmitButton pendingText="Saving...">
            <Save className="h-4 w-4" /> Save user permissions
          </SubmitButton>
        </div>
      )}
    </form>
  );
}
