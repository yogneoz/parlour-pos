"use client";

import { useActionState, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Fingerprint, KeyRound, LockKeyhole, Plus, Trash2 } from "lucide-react";
import { Field, FormError } from "@/components/form-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import type { ActionState } from "@/lib/forms";
import {
  passkeySupport,
  passkeySupportMessage,
  registerPasskey,
  type PasskeySupport,
} from "@/lib/passkey-client";
import {
  changeMyPinAction,
  removeMyPasskeyAction,
  setMyPasswordAction,
} from "./actions";

export type PasskeyRow = {
  id: string;
  label: string;
  createdText: string;
  lastUsedText: string;
  transports: string;
};

export function PinCard() {
  const [state, formAction] = useActionState<ActionState, FormData>(changeMyPinAction, {});
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <KeyRound className="h-4 w-4 text-primary" /> Change my PIN
        </CardTitle>
        <CardDescription>
          PIN is 4 to 8 digits and must be different from the current one.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={formAction} className="space-y-4">
          <Field label="Current PIN">
            <Input
              name="currentPin"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={8}
              required
              placeholder="Your current PIN"
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="New PIN">
              <Input
                name="newPin"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                maxLength={8}
                required
                placeholder="4 to 8 digits"
              />
            </Field>
            <Field label="Confirm new PIN">
              <Input
                name="confirmPin"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                maxLength={8}
                required
                placeholder="Repeat new PIN"
              />
            </Field>
          </div>
          <FormError error={state.error} />
          <SubmitButton pendingText="Changing PIN...">
            <KeyRound className="h-4 w-4" /> Change my PIN
          </SubmitButton>
        </form>
      </CardContent>
    </Card>
  );
}

export function PasswordCard({ hasPassword }: { hasPassword: boolean }) {
  const [state, formAction] = useActionState<ActionState, FormData>(setMyPasswordAction, {});
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <LockKeyhole className="h-4 w-4 text-primary" />{" "}
            {hasPassword ? "Change my password" : "Set a password"}
          </CardTitle>
          <Badge variant={hasPassword ? "success" : "muted"}>
            {hasPassword ? "Password set" : "No password yet"}
          </Badge>
        </div>
        <CardDescription>
          A password (8 to 72 characters) lets you sign in without the PIN keypad. Your current PIN
          confirms the change.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={formAction} className="space-y-4">
          <Field label="Current PIN">
            <Input
              name="currentPin"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={8}
              required
              placeholder="Your current PIN"
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="New password">
              <Input
                name="newPassword"
                type="password"
                autoComplete="new-password"
                maxLength={72}
                required
                placeholder="8 or more characters"
              />
            </Field>
            <Field label="Confirm password">
              <Input
                name="confirmPassword"
                type="password"
                autoComplete="new-password"
                maxLength={72}
                required
                placeholder="Repeat password"
              />
            </Field>
          </div>
          <FormError error={state.error} />
          <SubmitButton pendingText="Saving password...">
            <LockKeyhole className="h-4 w-4" /> {hasPassword ? "Change password" : "Set password"}
          </SubmitButton>
        </form>
      </CardContent>
    </Card>
  );
}

const passkeySubscribe = () => () => {};

export function PasskeysCard({ passkeys }: { passkeys: PasskeyRow[] }) {
  const router = useRouter();
  // The browser value loads after hydration; the server renders the neutral state.
  const support = useSyncExternalStore<PasskeySupport>(
    passkeySubscribe,
    passkeySupport,
    () => "unknown",
  );
  const supported = support === "ready";
  const supportMessage = passkeySupportMessage(support);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const addPasskey = async () => {
    setError(null);
    setDone(null);
    setBusy(true);
    try {
      await registerPasskey(label);
      setLabel("");
      setDone("Passkey added. You can now sign in with it on this device.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Passkey setup failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Fingerprint className="h-4 w-4 text-primary" /> Passkeys
          </CardTitle>
          <Badge variant="secondary">{passkeys.length}</Badge>
        </div>
        <CardDescription>
          A passkey signs you in with Windows Hello, your phone fingerprint or face, or a password
          manager. Passkeys work on localhost or the HTTPS shop name, not an IP address (see
          LAN_HTTPS.md). Up to 10 passkeys per user.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {supportMessage && (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">{supportMessage}</p>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Passkey name (optional)" className="min-w-48 flex-1">
            <Input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={40}
              placeholder="e.g. Shop PC / Sita's phone"
              aria-label="Passkey name"
            />
          </Field>
          <Button
            type="button"
            onClick={addPasskey}
            disabled={busy || !supported}
          >
            <Plus className="h-4 w-4" />
            {busy ? "Waiting for your device..." : "Add passkey"}
          </Button>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {done && <p className="text-sm font-medium text-success">{done}</p>}

        {passkeys.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            No passkey yet. Add one to sign in without typing a PIN or password.
          </p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {passkeys.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{p.label || "Passkey"}</p>
                  <p className="text-xs text-muted-foreground">
                    Added {p.createdText}
                    {p.lastUsedText ? ` · Last used ${p.lastUsedText}` : " · Not used yet"}
                    {p.transports ? ` · ${p.transports.split(",").join(", ")}` : ""}
                  </p>
                </div>
                <form
                  action={removeMyPasskeyAction}
                  onSubmit={(event) => {
                    if (!window.confirm(`Remove passkey "${p.label || "Passkey"}"?`)) {
                      event.preventDefault();
                    }
                  }}
                >
                  <input type="hidden" name="passkeyId" value={p.id} />
                  <SubmitButton variant="outline" size="sm" pendingText="Removing...">
                    <Trash2 className="h-3.5 w-3.5" /> Remove
                  </SubmitButton>
                </form>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
