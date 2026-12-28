// Credit terms helper. A bill term is the number of days a customer or vendor may take
// to pay a credit bill. Due dates are snapshotted on the sale or purchase at posting,
// so changing credit days later never rewrites posted history.

import { adToBs, toNepalCivil } from "@/lib/dates";

export const MAX_CREDIT_DAYS = 3650;

/** Validate credit days: whole number, 0 to 3650. 0 means due on the bill date. */
export function normalizeCreditDays(value: number, label = "Credit days"): number {
  if (!Number.isInteger(value) || value < 0 || value > MAX_CREDIT_DAYS) {
    throw new Error(`${label} must be a whole number between 0 and ${MAX_CREDIT_DAYS}.`);
  }
  return value;
}

/** Due date for a bill dated adDate with the given credit days (0 = same day). */
export function creditDueDate(
  adDate: Date,
  creditDays: number,
): { dueDate: Date; dueBsDate: string } {
  const days =
    Number.isInteger(creditDays) && creditDays > 0 ? Math.min(creditDays, MAX_CREDIT_DAYS) : 0;
  const c = toNepalCivil(adDate);
  const due = new Date(Date.UTC(c.year, c.month - 1, c.day + days, 12, 0, 0));
  return { dueDate: due, dueBsDate: adToBs(due) };
}

/** Whole days past the due date (0 when not yet due). Uses Nepal civil days. */
export function overdueDays(dueDate: Date, today: Date = new Date()): number {
  const d = toNepalCivil(dueDate);
  const t = toNepalCivil(today);
  const dueMs = Date.UTC(d.year, d.month - 1, d.day);
  const todayMs = Date.UTC(t.year, t.month - 1, t.day);
  return Math.max(0, Math.floor((todayMs - dueMs) / 86_400_000));
}
