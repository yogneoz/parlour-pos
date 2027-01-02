// Login and discount-approval PIN attempt throttling.
// Login: five wrong sign-ins (PIN, password or passkey) for the same user within
// 15 minutes block that user for 15 minutes. A successful sign-in or a PIN
// reset/change clears the count.
// Approval: five wrong discount approval PINs for the same approver within
// 15 minutes block that approver for 15 minutes. A successful approval or a PIN
// reset/change clears the count.

import type { Tx } from "@/lib/accounting/post";

export const MAX_LOGIN_FAILURES = 5;
export const LOGIN_FAILURE_WINDOW_MS = 15 * 60 * 1000;
export const MAX_APPROVAL_FAILURES = 5;
export const APPROVAL_FAILURE_WINDOW_MS = 15 * 60 * 1000;

function failureBlockStatus(
  input: {
    failureTimes: Date[];
    lastSuccessAt: Date | null;
    now: Date;
  },
  maxFailures: number,
  windowMs: number,
): { blocked: boolean; minutesLeft: number } {
  const nowMs = input.now.getTime();
  const clearedMs = input.lastSuccessAt ? input.lastSuccessAt.getTime() : Number.NEGATIVE_INFINITY;
  const recent = input.failureTimes
    .filter((t) => t.getTime() > clearedMs)
    .filter((t) => nowMs - t.getTime() < windowMs)
    .sort((a, b) => b.getTime() - a.getTime());
  if (recent.length < maxFailures) return { blocked: false, minutesLeft: 0 };
  const unlockAt = recent[0].getTime() + windowMs;
  if (unlockAt <= nowMs) return { blocked: false, minutesLeft: 0 };
  return { blocked: true, minutesLeft: Math.max(1, Math.ceil((unlockAt - nowMs) / 60_000)) };
}

/**
 * Pure check: given the recent failure times, the time of the last successful
 * sign-in or PIN change/reset, and "now", is this user still blocked?
 */
export function loginBlockStatus(input: {
  failureTimes: Date[];
  lastSuccessAt: Date | null;
  now: Date;
}): { blocked: boolean; minutesLeft: number } {
  return failureBlockStatus(input, MAX_LOGIN_FAILURES, LOGIN_FAILURE_WINDOW_MS);
}

/** Pure check for discount approval PIN failures. */
export function approvalBlockStatus(input: {
  failureTimes: Date[];
  lastSuccessAt: Date | null;
  now: Date;
}): { blocked: boolean; minutesLeft: number } {
  return failureBlockStatus(input, MAX_APPROVAL_FAILURES, APPROVAL_FAILURE_WINDOW_MS);
}

async function latestSuccessAt(
  db: Tx,
  userId: string,
  actions: { userActions: string[]; resetAction: string },
): Promise<Date | null> {
  const [own, reset] = await Promise.all([
    db.auditLog.findFirst({
      where: { userId, action: { in: actions.userActions } },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
    db.auditLog.findFirst({
      where: { action: actions.resetAction, entityId: userId },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
  ]);
  const times = [own?.createdAt.getTime(), reset?.createdAt.getTime()].filter(
    (t): t is number => typeof t === "number",
  );
  return times.length ? new Date(Math.max(...times)) : null;
}

/** Read recent LOGIN_FAILED audit rows for a user and return the block state. */
export async function getLoginBlock(
  db: Tx,
  userId: string,
  now: Date = new Date(),
): Promise<{ blocked: boolean; minutesLeft: number }> {
  const [failures, lastSuccessAt] = await Promise.all([
    db.auditLog.findMany({
      where: { userId, action: "LOGIN_FAILED" },
      orderBy: { createdAt: "desc" },
      take: MAX_LOGIN_FAILURES,
      select: { createdAt: true },
    }),
    latestSuccessAt(db, userId, {
      userActions: ["LOGIN", "USER_PIN_CHANGE"],
      resetAction: "USER_PIN_RESET",
    }),
  ]);
  return loginBlockStatus({
    failureTimes: failures.map((f) => f.createdAt),
    lastSuccessAt,
    now,
  });
}

/**
 * Read recent wrong discount approval PIN audit rows for an approver and return
 * the block state. Only "Wrong PIN..." failure rows count, so blocked attempts
 * and permission failures do not extend the block.
 */
export async function getDiscountApprovalBlock(
  db: Tx,
  userId: string,
  now: Date = new Date(),
): Promise<{ blocked: boolean; minutesLeft: number }> {
  const [failures, lastSuccessAt] = await Promise.all([
    db.auditLog.findMany({
      where: {
        userId,
        action: "DISCOUNT_APPROVAL_FAILED",
        details: { startsWith: "Wrong PIN" },
      },
      orderBy: { createdAt: "desc" },
      take: MAX_APPROVAL_FAILURES,
      select: { createdAt: true },
    }),
    latestSuccessAt(db, userId, {
      userActions: ["DISCOUNT_APPROVAL", "LOGIN", "USER_PIN_CHANGE"],
      resetAction: "USER_PIN_RESET",
    }),
  ]);
  return approvalBlockStatus({
    failureTimes: failures.map((f) => f.createdAt),
    lastSuccessAt,
    now,
  });
}
