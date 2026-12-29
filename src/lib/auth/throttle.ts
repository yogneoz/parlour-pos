// Login attempt throttling. Five wrong sign-ins (PIN, password or passkey) for the same
// user within 15 minutes block that user for 15 minutes. A successful sign-in or a PIN
// reset/change clears the count, so the user can sign in again right away.

import type { Tx } from "@/lib/accounting/post";

export const MAX_LOGIN_FAILURES = 5;
export const LOGIN_FAILURE_WINDOW_MS = 15 * 60 * 1000;

/**
 * Pure check: given the recent failure times, the time of the last successful
 * sign-in or PIN change/reset, and "now", is this user still blocked?
 */
export function loginBlockStatus(input: {
  failureTimes: Date[];
  lastSuccessAt: Date | null;
  now: Date;
}): { blocked: boolean; minutesLeft: number } {
  const nowMs = input.now.getTime();
  const clearedMs = input.lastSuccessAt ? input.lastSuccessAt.getTime() : Number.NEGATIVE_INFINITY;
  const recent = input.failureTimes
    .filter((t) => t.getTime() > clearedMs)
    .filter((t) => nowMs - t.getTime() < LOGIN_FAILURE_WINDOW_MS)
    .sort((a, b) => b.getTime() - a.getTime());
  if (recent.length < MAX_LOGIN_FAILURES) return { blocked: false, minutesLeft: 0 };
  const unlockAt = recent[0].getTime() + LOGIN_FAILURE_WINDOW_MS;
  if (unlockAt <= nowMs) return { blocked: false, minutesLeft: 0 };
  return { blocked: true, minutesLeft: Math.max(1, Math.ceil((unlockAt - nowMs) / 60_000)) };
}

/** Read recent LOGIN_FAILED audit rows for a user and return the block state. */
export async function getLoginBlock(
  db: Tx,
  userId: string,
  now: Date = new Date(),
): Promise<{ blocked: boolean; minutesLeft: number }> {
  const [failures, lastLogin, lastPinChange, lastPinReset] = await Promise.all([
    db.auditLog.findMany({
      where: { userId, action: "LOGIN_FAILED" },
      orderBy: { createdAt: "desc" },
      take: MAX_LOGIN_FAILURES,
      select: { createdAt: true },
    }),
    db.auditLog.findFirst({
      where: { userId, action: "LOGIN" },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
    db.auditLog.findFirst({
      where: { userId, action: "USER_PIN_CHANGE" },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
    db.auditLog.findFirst({
      where: { action: "USER_PIN_RESET", entityId: userId },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
  ]);
  const clearTimes = [lastLogin, lastPinChange, lastPinReset]
    .map((row) => row?.createdAt.getTime())
    .filter((t): t is number => typeof t === "number");
  const lastSuccessAt = clearTimes.length ? new Date(Math.max(...clearTimes)) : null;
  return loginBlockStatus({
    failureTimes: failures.map((f) => f.createdAt),
    lastSuccessAt,
    now,
  });
}
