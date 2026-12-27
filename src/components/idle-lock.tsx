"use client";

import { useEffect, useRef, useState } from "react";
import { LockKeyhole } from "lucide-react";
import { logoutAction } from "@/lib/auth/actions";

/** Idle minutes before the counter auto-locks and signs out. */
export const IDLE_LOCK_MINUTES = 15;

const ACTIVITY_EVENTS = ["mousemove", "mousedown", "keydown", "touchstart", "scroll", "click"] as const;

/**
 * Signs out a shared counter PC after 15 minutes without activity.
 * A short lock screen shows while the session is cleared, then the login page opens.
 */
export function IdleLock() {
  const [locked, setLocked] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lockedRef = useRef(false);

  useEffect(() => {
    if (lockedRef.current) return;
    const timeoutMs = IDLE_LOCK_MINUTES * 60 * 1000;
    const lock = () => {
      if (lockedRef.current) return;
      lockedRef.current = true;
      setLocked(true);
      // Server action clears the session cookie and redirects to /login.
      void logoutAction();
    };
    const reset = () => {
      if (lockedRef.current) return;
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(lock, timeoutMs);
    };
    reset();
    for (const evt of ACTIVITY_EVENTS) {
      window.addEventListener(evt, reset, { passive: true });
    }
    const onVisible = () => {
      if (document.visibilityState === "visible") reset();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      for (const evt of ACTIVITY_EVENTS) {
        window.removeEventListener(evt, reset);
      }
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  if (!locked) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Counter locked"
      className="no-print fixed inset-0 z-[100] flex flex-col items-center justify-center gap-3 bg-slate-950/80 px-6 text-center text-white backdrop-blur-sm"
    >
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/10">
        <LockKeyhole className="h-7 w-7" />
      </div>
      <p className="text-xl font-semibold">Counter locked</p>
      <p className="max-w-sm text-sm text-white/80">
        No activity for {IDLE_LOCK_MINUTES} minutes. Signing out for safety...
      </p>
      <form action={logoutAction}>
        <button
          type="submit"
          className="mt-2 rounded-lg border border-white/30 px-4 py-2 text-sm font-medium hover:bg-white/10"
        >
          Sign in again
        </button>
      </form>
    </div>
  );
}
