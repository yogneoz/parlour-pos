"use client";

import { useActionState } from "react";
import { FormError } from "@/components/form-field";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { ROLE_LABELS, normalizeUserRole } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { ROLE_BADGE, ROLE_OPTIONS } from "../role-styles";
import { setUserRoleAction } from "../security-actions";

export type RoleSettingsUser = {
  id: string;
  username: string;
  name: string;
  role: string;
  active: boolean;
};

export function RolesUsersTable({
  users,
  currentUserId,
  canManageUsers,
}: {
  users: RoleSettingsUser[];
  currentUserId: string;
  canManageUsers: boolean;
}) {
  if (users.length === 0) {
    return (
      <p className="px-4 py-8 text-center text-sm text-muted-foreground">No users yet.</p>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
            <th className="px-4 py-2 font-medium">User</th>
            <th className="px-4 py-2 font-medium">Role</th>
            <th className="px-4 py-2 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {users.map((user) => (
            <RoleUserRow
              key={user.id}
              user={user}
              isSelf={user.id === currentUserId}
              canManageUsers={canManageUsers}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RoleUserRow({
  user,
  isSelf,
  canManageUsers,
}: {
  user: RoleSettingsUser;
  isSelf: boolean;
  canManageUsers: boolean;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(setUserRoleAction, {});
  const role = normalizeUserRole(user.role);

  return (
    <tr className="border-b border-border align-top last:border-b-0">
      <td className="px-4 py-2.5">
        <p className="font-medium">
          {user.name}
          {isSelf ? (
            <span className="ml-1 text-xs font-normal text-muted-foreground">(you)</span>
          ) : null}
        </p>
        <p className="text-xs text-muted-foreground">@{user.username}</p>
      </td>
      <td className="px-4 py-2.5">
        {canManageUsers && !isSelf ? (
          <form action={formAction} className="flex flex-col gap-1">
            <input type="hidden" name="userId" value={user.id} />
            <input type="hidden" name="returnTo" value="/settings/roles" />
            <div className="flex items-center gap-1.5">
              <Select
                name="role"
                defaultValue={role}
                aria-label={`Role for ${user.username}`}
                className="h-8 w-[7.4rem] text-xs"
              >
                {ROLE_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {ROLE_LABELS[option]}
                  </option>
                ))}
              </Select>
              <SubmitButton variant="outline" size="sm" pendingText="Saving...">
                Save role
              </SubmitButton>
            </div>
            <FormError error={state.error} />
          </form>
        ) : (
          <Badge className={cn("border-0", ROLE_BADGE[role])}>{ROLE_LABELS[role]}</Badge>
        )}
      </td>
      <td className="px-4 py-2.5">
        <Badge variant={user.active ? "success" : "muted"}>
          {user.active ? "Active" : "Disabled"}
        </Badge>
      </td>
    </tr>
  );
}
