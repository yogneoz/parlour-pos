// Expiry date comparisons in Nepal civil days. Stored expiry dates are noon UTC.

import { adDateFromCivil, toNepalCivil } from "@/lib/dates";

export const EXPIRY_SOON_DAYS = 30;
export const DAY_MS = 24 * 60 * 60 * 1000;

export function nepalDayStart(ad: Date): Date {
  const c = toNepalCivil(ad);
  return new Date(Date.UTC(c.year, c.month - 1, c.day, 0, 0, 0));
}

export function isExpiredOn(expiryDate: Date | null | undefined, onDate: Date): boolean {
  if (!expiryDate) return false;
  const c = toNepalCivil(expiryDate);
  const expiryDay = new Date(Date.UTC(c.year, c.month - 1, c.day, 0, 0, 0));
  return expiryDay.getTime() < nepalDayStart(onDate).getTime();
}

export function expiryDaysLeft(expiryDate: Date | null | undefined, onDate: Date): number | null {
  if (!expiryDate) return null;
  const c = toNepalCivil(expiryDate);
  const expiryDay = new Date(Date.UTC(c.year, c.month - 1, c.day, 0, 0, 0));
  return Math.round((expiryDay.getTime() - nepalDayStart(onDate).getTime()) / DAY_MS);
}

export function addDaysAd(ad: Date, days: number): Date {
  const c = toNepalCivil(ad);
  const next = new Date(Date.UTC(c.year, c.month - 1, c.day + days, 12, 0, 0));
  const n = toNepalCivil(next);
  return adDateFromCivil(n.year, n.month, n.day);
}
