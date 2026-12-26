"use client";

import { useActionState } from "react";
import { UserPlus } from "lucide-react";
import { Field, FormError } from "@/components/form-field";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import { createUserAction, resetUserPinAction, setUserActiveAction } from "./security-actions";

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
              <th className="px-4 py-2 font-medium">User</th>
              <th className="px-4 py-2 font-medium">Role</th>
              <th className="px-4 py-2 font-medium">Status</th>
              <th className="px-4 py-2 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <UserRow key={u.id} user={u} isSelf={u.id === currentUserId} />
            ))}
          </tbody>
        </table>
      </div>
      <div className="border-t border-border p-4">
        <AddUserForm />
      </div>
    </div>
  );
}

function UserRow({ user, isSelf }: { user: SettingsUser; isSelf: boolean }) {
  const [toggleState, toggleAction] = useActionState<ActionState, FormData>(
    setUserActiveAction,
    {},
  );
  const [resetState, resetAction] = useActionState<ActionState, FormData>(resetUserPinAction, {});

  return (
    <tr className="border-b border-border align-top last:border-b-0">
      <td className="px-4 py-3">
        <p className="font-medium">{user.name}</p>
        <p className="text-xs text-muted-foreground">@{user.username}</p>
      </td>
      <td className="px-4 py-3">
        <Badge variant="outline">{user.role === "ADMIN" ? "Admin" : "Cashier"}</Badge>
      </td>
      <td className="px-4 py-3">
        <Badge variant={user.active ? "success" : "muted"}>
          {user.active ? "Active" : "Disabled"}
        </Badge>
      </td>
      <td className="px-4 py-3 text-right">
        {isSelf ? (
          <span className="text-xs text-muted-foreground">Your account — use Change my PIN</span>
        ) : (
          <div className="flex flex-col items-end gap-2">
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
            <FormError error={toggleState.error} />
            <details className="w-full max-w-xs text-left">
              <summary className="cursor-pointer text-right text-xs font-medium text-primary">
                Reset PIN
              </summary>
              <form action={resetAction} className="mt-2 flex flex-wrap items-center justify-end gap-2">
                <input type="hidden" name="userId" value={user.id} />
                <Input
                  name="pin"
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={8}
                  required
                  placeholder="New PIN"
                  aria-label={`New PIN for ${user.username}`}
                  className="h-8 w-24 text-xs"
                />
                <Input
                  name="confirmPin"
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={8}
                  required
                  placeholder="Confirm"
                  aria-label={`Confirm new PIN for ${user.username}`}
                  className="h-8 w-24 text-xs"
                />
                <SubmitButton variant="outline" size="sm" pendingText="Saving...">
                  Set PIN
                </SubmitButton>
                <p className="text-[11px] text-muted-foreground">
                  Sets a new PIN for {user.username} and removes any wrong-PIN block.
                </p>
                <div className="w-full">
                  <FormError error={resetState.error} />
                </div>
              </form>
            </details>
          </div>
        )}
      </td>
    </tr>
  );
}

function AddUserForm() {
  const [state, formAction] = useActionState<ActionState, FormData>(createUserAction, {});

  return (
    <form action={formAction}>
      <div className="mb-3 flex items-center gap-2">
        <UserPlus className="h-4 w-4 text-primary" />
        <h3 className="text-sm font-semibold">Add user</h3>
      </div>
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
            <option value="CASHIER">Cashier</option>
            <option value="ADMIN">Admin</option>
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
      <div className="mt-2">
        <FormError error={state.error} />
      </div>
    </form>
  );
}
