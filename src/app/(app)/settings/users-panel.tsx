"use client";

import { useActionState } from "react";
import Link from "next/link";
import { UserPlus } from "lucide-react";
import { Field, FormError } from "@/components/form-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { normalizeUserRole, roleLabel } from "@/lib/permissions";
import { ROLE_OPTIONS } from "./role-styles";
import {
  createUserAction,
  resetUserPinAction,
  setUserActiveAction,
  setUserRoleAction,
} from "./security-actions";

export type SettingsUser = {
  id: string;
  username: string;
  name: string;
  role: string;
  active: boolean;
};

export function UsersPanel({
  users,
  currentUserId,
}: {
  users: SettingsUser[];
  currentUserId: string;
}) {
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-3 py-1.5 font-medium">User</th>
              <th className="px-3 py-1.5 font-medium">Role</th>
              <th className="px-3 py-1.5 font-medium">Status</th>
              <th className="px-3 py-1.5 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <UserRow key={u.id} user={u} isSelf={u.id === currentUserId} />
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border p-4">
        <p className="text-xs text-muted-foreground">
          New users can sign in right away from the login screen.
        </p>
        <Button asChild size="sm">
          <Link href="/settings?action=add-user" scroll={false}>
            <UserPlus className="h-4 w-4" /> Add user
          </Link>
        </Button>
      </div>
    </div>
  );
}

function UserRow({ user, isSelf }: { user: SettingsUser; isSelf: boolean }) {
  const [toggleState, toggleAction] = useActionState<ActionState, FormData>(
    setUserActiveAction,
    {},
  );
  const [roleState, roleAction] = useActionState<ActionState, FormData>(setUserRoleAction, {});
  return (
    <tr className="border-b border-border align-top last:border-b-0">
      <td className="px-3 py-1.5">
        <p className="font-medium">{user.name}</p>
        <p className="text-xs text-muted-foreground">@{user.username}</p>
      </td>
      <td className="px-3 py-1.5">
        {isSelf ? (
          <Badge variant="outline">{roleLabel(user.role)}</Badge>
        ) : (
          <form action={roleAction} className="flex flex-col gap-1">
            <div className="flex items-center gap-1">
              <input type="hidden" name="userId" value={user.id} />
              <Select
                name="role"
                defaultValue={normalizeUserRole(user.role)}
                aria-label={`Role for ${user.username}`}
                className="h-8 w-[7.4rem] text-xs"
              >
                {ROLE_OPTIONS.map((role) => (
                  <option key={role} value={role}>
                    {roleLabel(role)}
                  </option>
                ))}
              </Select>
              <SubmitButton variant="outline" size="sm" pendingText="Saving...">
                Save
              </SubmitButton>
            </div>
            <FormError error={roleState.error} />
          </form>
        )}
      </td>
      <td className="px-3 py-1.5">
        <Badge variant={user.active ? "success" : "muted"}>
          {user.active ? "Active" : "Disabled"}
        </Badge>
      </td>
      <td className="px-3 py-1.5 text-right">
        {isSelf ? (
          <span className="text-xs text-muted-foreground">Your account — use Change my PIN</span>
        ) : (
          <div className="flex flex-col items-end gap-2">
            <div className="flex flex-wrap items-center justify-end gap-2">
              <form
                action={toggleAction}
                onSubmit={(event) => {
                  if (
                    user.active &&
                    !window.confirm(
                      `Disable ${user.username}? They cannot sign in until you enable them again.`,
                    )
                  ) {
                    event.preventDefault();
                  }
                }}
              >
                <input type="hidden" name="userId" value={user.id} />
                <input type="hidden" name="active" value={user.active ? "0" : "1"} />
                <SubmitButton
                  variant="outline"
                  size="sm"
                  pendingText={user.active ? "Disabling..." : "Enabling..."}
                >
                  {user.active ? "Disable" : "Enable"}
                </SubmitButton>
              </form>
              <Button asChild variant="outline" size="sm">
                <Link href={`/settings/users/${user.id}`}>Permissions</Link>
              </Button>
              <Button asChild variant="outline" size="sm">
                <Link href={`/settings?action=reset-pin&userId=${user.id}`} scroll={false}>
                  Reset PIN
                </Link>
              </Button>
            </div>
            <FormError error={toggleState.error} />
          </div>
        )}
      </td>
    </tr>
  );
}

export function AddUserForm() {
  const [state, formAction] = useActionState<ActionState, FormData>(createUserAction, {});

  return (
    <form action={formAction} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Full name">
          <Input name="name" maxLength={80} required placeholder="e.g. Sita Sharma" />
        </Field>
        <Field label="Username">
          <Input
            name="username"
            maxLength={30}
            required
            autoCapitalize="none"
            autoComplete="off"
            placeholder="e.g. sita"
          />
        </Field>
        <Field label="Role">
          <Select name="role" defaultValue="CASHIER">
            {ROLE_OPTIONS.map((role) => (
              <option key={role} value={role}>
                {roleLabel(role)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="PIN">
          <Input
            name="pin"
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={8}
            required
            placeholder="4 to 8 digits"
          />
        </Field>
        <Field label="Confirm PIN">
          <Input
            name="confirmPin"
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={8}
            required
            placeholder="Repeat PIN"
          />
        </Field>
        <div className="flex items-end">
          <SubmitButton pendingText="Adding user...">
            <UserPlus className="h-4 w-4" /> Add user
          </SubmitButton>
        </div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Username: 2 to 30 characters using lowercase letters, numbers, dot, dash or underscore. New
        users can sign in right away from the login screen.
      </p>
      <FormError error={state.error} />
    </form>
  );
}

export function ResetUserPinForm({ userId, username }: { userId: string; username: string }) {
  const [state, formAction] = useActionState<ActionState, FormData>(resetUserPinAction, {});
  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="userId" value={userId} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="New PIN">
          <Input
            name="pin"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={8}
            required
            placeholder="4 to 8 digits"
            aria-label={`New PIN for ${username}`}
          />
        </Field>
        <Field label="Confirm PIN">
          <Input
            name="confirmPin"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={8}
            required
            placeholder="Repeat new PIN"
            aria-label={`Confirm new PIN for ${username}`}
          />
        </Field>
      </div>
      <p className="text-xs text-muted-foreground">
        Sets a new PIN for {username} and removes any wrong-PIN block.
      </p>
      <FormError error={state.error} />
      <SubmitButton pendingText="Saving...">Set PIN</SubmitButton>
    </form>
  );
}
