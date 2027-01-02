"use client";

import { useActionState, useState, useSyncExternalStore } from "react";
import { Delete, Fingerprint, KeyRound, LockKeyhole, LogIn, ShieldCheck, UserRound } from "lucide-react";
import { loginAction, type LoginState } from "./actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  passkeySupport,
  passkeySupportMessage,
  signInWithPasskey,
  type PasskeySupport,
} from "@/lib/passkey-client";
import { cn } from "@/lib/utils";

import { roleLabel } from "@/lib/permissions";

export type LoginUser = { username: string; name: string; role: string };

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0", "back"];
const passkeySubscribe = () => () => {};
type LoginMethod = "pin" | "password" | "passkey";

export function LoginForm({ next, users }: { next: string; users: LoginUser[] }) {
  const [state, formAction, pending] = useActionState<LoginState, FormData>(loginAction, {});
  const [username, setUsername] = useState(users[0]?.username ?? "");
  const [pin, setPin] = useState("");
  const [method, setMethod] = useState<LoginMethod>("pin");
  const [password, setPassword] = useState("");
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyError, setPasskeyError] = useState<string | null>(null);
  // The browser value loads after hydration; the server renders the neutral state.
  const support = useSyncExternalStore<PasskeySupport>(
    passkeySubscribe,
    passkeySupport,
    () => "unknown",
  );
  const supported = support === "ready";
  const supportMessage = passkeySupportMessage(support);

  const press = (key: string) => {
    if (key === "clear") setPin("");
    else if (key === "back") setPin((p) => p.slice(0, -1));
    else setPin((p) => (p.length < 8 ? p + key : p));
  };

  const chooseUser = (name: string) => {
    setUsername(name);
    setPin("");
    setPassword("");
    setPasskeyError(null);
  };

  const chooseMethod = (value: LoginMethod) => {
    setMethod(value);
    setPasskeyError(null);
  };

  const handlePasskey = async () => {
    setPasskeyError(null);
    if (!username) {
      setPasskeyError("Choose your user first.");
      return;
    }
    setPasskeyBusy(true);
    try {
      const dest = await signInWithPasskey(username, next);
      window.location.assign(dest);
    } catch (err) {
      setPasskeyError(err instanceof Error ? err.message : "Passkey sign-in failed.");
      setPasskeyBusy(false);
    }
  };

  const shownError = method === "passkey" ? passkeyError : state.error;

  return (
    <Card className="border-rose-100 bg-card/95 shadow-xl shadow-rose-900/5 backdrop-blur">
      <CardContent className="p-5">
        <form action={formAction} className="space-y-4">
          <input type="hidden" name="username" value={username} />
          <input type="hidden" name="next" value={next} />
          <input type="hidden" name="method" value={method === "password" ? "password" : "pin"} />
          {method !== "password" && <input type="hidden" name="pin" value={pin} />}

          {users.length === 0 ? (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-center text-sm text-amber-900">
              No active users. Ask an admin to enable a user, or restore a backup.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {users.map((u) => {
                const Icon = u.role === "ADMIN" ? ShieldCheck : UserRound;
                const active = username === u.username;
                return (
                  <button
                    key={u.username}
                    type="button"
                    title={roleLabel(u.role)}
                    onClick={() => chooseUser(u.username)}
                    className={cn(
                      "flex min-w-0 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors cursor-pointer",
                      active
                        ? "border-primary bg-primary text-primary-foreground shadow-sm"
                        : "border-input bg-card text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{u.name || u.username}</span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted/60 p-1" role="tablist" aria-label="Sign-in method">
            {(
              [
                ["pin", "PIN", KeyRound],
                ["password", "Password", LockKeyhole],
                ["passkey", "Passkey", Fingerprint],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={method === key}
                onClick={() => chooseMethod(key)}
                className={cn(
                  "flex cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-semibold transition-colors",
                  method === key
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>

          {method === "pin" && (
            <>
              <div className="flex h-14 items-center justify-center gap-3 rounded-lg border border-input bg-muted/50">
                {pin.length === 0 ? (
                  <span className="text-sm text-muted-foreground">Enter PIN</span>
                ) : (
                  Array.from({ length: pin.length }).map((_, i) => (
                    <span key={i} className="h-3 w-3 rounded-full bg-primary" />
                  ))
                )}
              </div>

              <div className="grid grid-cols-3 gap-2">
                {KEYS.map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => press(key)}
                    disabled={pending}
                    aria-label={key === "back" ? "Backspace" : key === "clear" ? "Clear" : key}
                    className={cn(
                      "flex h-12 items-center justify-center rounded-lg border border-input bg-card text-lg font-semibold shadow-sm transition-colors hover:bg-accent active:scale-[0.98] cursor-pointer disabled:opacity-50",
                      (key === "clear" || key === "back") && "text-muted-foreground",
                    )}
                  >
                    {key === "back" ? (
                      <Delete className="h-5 w-5" />
                    ) : key === "clear" ? (
                      <span className="text-xs font-medium">Clear</span>
                    ) : (
                      key
                    )}
                  </button>
                ))}
              </div>
            </>
          )}

          {method === "password" && (
            <div className="space-y-2">
              <label htmlFor="login-password" className="text-sm font-medium">
                Password
              </label>
              <Input
                id="login-password"
                name="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                maxLength={72}
                placeholder="Enter your password"
                aria-label="Password"
              />
              <p className="text-[11px] text-muted-foreground">
                Set a password in My Account after you sign in with your PIN.
              </p>
            </div>
          )}

          {method === "passkey" && (
            <div className="space-y-3">
              <Button
                type="button"
                variant="outline"
                className="h-11 w-full"
                onClick={handlePasskey}
                disabled={passkeyBusy || !username || !supported}
              >
                <Fingerprint className="h-4 w-4" />
                {passkeyBusy ? "Waiting for your device..." : "Sign in with passkey"}
              </Button>
              {supportMessage ? (
                <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  {supportMessage}
                </p>
              ) : (
                <p className="text-center text-[11px] text-muted-foreground">
                  Use Windows Hello, your phone or a password manager. Add a passkey in My Account first.
                </p>
              )}
            </div>
          )}

          {shownError && (
            <p className="rounded-md bg-red-50 px-3 py-2 text-center text-sm text-destructive">
              {shownError}
            </p>
          )}

          {method !== "passkey" && (
            <Button
              type="submit"
              className="h-11 w-full"
              disabled={
                pending ||
                !username ||
                (method === "pin" ? pin.length < 4 : password.length === 0)
              }
            >
              <LogIn className="h-4 w-4" />
              {pending ? "Signing in..." : "Sign in"}
            </Button>
          )}
        </form>

        <p className="mt-4 text-center text-[11px] leading-relaxed text-muted-foreground">
          Forgot your PIN or password? Ask an admin to reset it in Settings.
        </p>
      </CardContent>
    </Card>
  );
}
