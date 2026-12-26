"use client";

import { useActionState, useState } from "react";
import { Delete, LogIn, ShieldCheck, UserRound } from "lucide-react";
import { loginAction, type LoginState } from "./actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

const USERS = [
  { username: "admin", label: "Admin", icon: ShieldCheck },
  { username: "cashier", label: "Cashier", icon: UserRound },
];

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0", "back"];

export function LoginForm({ next }: { next: string }) {
  const [state, formAction, pending] = useActionState<LoginState, FormData>(loginAction, {});
  const [username, setUsername] = useState("admin");
  const [pin, setPin] = useState("");

  const press = (key: string) => {
    if (key === "clear") setPin("");
    else if (key === "back") setPin((p) => p.slice(0, -1));
    else if (pin.length < 8) setPin((p) => p + key);
  };

  return (
    <Card className="border-rose-100 bg-card/95 shadow-xl shadow-rose-900/5 backdrop-blur">
      <CardContent className="p-5">
        <form action={formAction} className="space-y-4">
          <input type="hidden" name="username" value={username} />
          <input type="hidden" name="pin" value={pin} />
          <input type="hidden" name="next" value={next} />

          <div className="grid grid-cols-2 gap-2">
            {USERS.map((u) => {
              const Icon = u.icon;
              const active = username === u.username;
              return (
                <button
                  key={u.username}
                  type="button"
                  onClick={() => {
                    setUsername(u.username);
                    setPin("");
                  }}
                  className={cn(
                    "flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors cursor-pointer",
                    active
                      ? "border-primary bg-primary text-primary-foreground shadow-sm"
                      : "border-input bg-card text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {u.label}
                </button>
              );
            })}
          </div>

          <div className="flex h-14 items-center justify-center gap-3 rounded-lg border border-input bg-muted/50">
            {Array.from({ length: 4 }).map((_, i) => (
              <span
                key={i}
                className={cn(
                  "h-3 w-3 rounded-full transition-colors",
                  i < pin.length ? "bg-primary" : "bg-border",
                )}
              />
            ))}
            {pin.length === 0 && (
              <span className="absolute text-xs text-muted-foreground">Enter PIN</span>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2">
            {KEYS.map((key) => (
              <button
                key={key}
                type={key === "clear" || key === "back" ? "button" : "submit"}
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

          {state.error && (
            <p className="rounded-md bg-red-50 px-3 py-2 text-center text-sm text-destructive">
              {state.error}
            </p>
          )}

          <Button type="submit" className="h-11 w-full" disabled={pending || pin.length < 4}>
            <LogIn className="h-4 w-4" />
            {pending ? "Signing in..." : "Sign in"}
          </Button>
        </form>

        <p className="mt-4 text-center text-[11px] leading-relaxed text-muted-foreground">
          First run: <span className="font-medium">admin</span> / PIN{" "}
          <span className="font-medium">1234</span>, <span className="font-medium">cashier</span> /
          PIN <span className="font-medium">1111</span>
        </p>
      </CardContent>
    </Card>
  );
}
