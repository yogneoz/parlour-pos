// BS (Bikram Sambat) calendar engine and in-memory year cache.
// Pure TypeScript (no Prisma, no Node APIs) so dates.ts stays safe for client bundles.
//
// Runtime calendar = bundled baseline (BS 2000-2090, src/lib/bs-calendar-seed.ts)
// merged with the rows saved in the BsCalendarYear table (seeded from the same
// baseline and extended from Settings -> BS Calendar). The server loader
// (src/lib/bs-calendar-server.ts) fills the database rows at request time.
//
// Stored AD dates are 12:00 UTC of the Nepal civil day, so a day is always
// exactly 86,400,000 ms.

import { BS_CALENDAR_SEED } from "@/lib/bs-calendar-seed";

export const BS_DAY_MS = 86_400_000;
export const BS_MONTH_COUNT = 12;

export type BsDateParts = { year: number; month: number; day: number };

export type BsCalendarYearRow = {
  year: number;
  /** Stored AD Date (12:00 UTC) or an ISO civil date "YYYY-MM-DD". */
  startAd: Date | string;
  /** 12 month day counts, Baisakh to Chaitra. */
  months: readonly number[];
  source?: string;
};

export type BsCalendarYearEntry = {
  year: number;
  startAd: Date;
  months: readonly number[];
  totalDays: number;
  source: string;
};

export type BsCalendarSnapshot = {
  years: readonly BsCalendarYearEntry[];
  byYear: ReadonlyMap<number, BsCalendarYearEntry>;
  minYear: number;
  maxYear: number;
  firstBsDate: string;
  lastBsDate: string;
  lastAd: Date;
  nextYear: number;
  nextStartAd: string;
};

const ISO_AD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Parse "YYYY-MM-DD" into the stored AD form (12:00 UTC). Format only; use parseAdDate for full checks. */
export function storedAdFromIso(iso: string): Date {
  const m = ISO_AD_RE.exec(iso.trim());
  if (!m) throw new Error(`Invalid AD date: ${iso}`);
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0));
}

/** Format a stored AD Date (12:00 UTC of the Nepal civil day) as "YYYY-MM-DD". */
export function isoFromStoredAd(ad: Date): string {
  return `${ad.getUTCFullYear()}-${pad2(ad.getUTCMonth() + 1)}-${pad2(ad.getUTCDate())}`;
}

/** Normalize any Date to 12:00 UTC of its UTC calendar date. */
function normalizeStoredAd(ad: Date): Date {
  return new Date(Date.UTC(ad.getUTCFullYear(), ad.getUTCMonth(), ad.getUTCDate(), 12, 0, 0, 0));
}

/** True when value is a valid 12-month BS day-count array (each month 29 to 32 days). */
export function isValidMonthArray(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length === BS_MONTH_COUNT &&
    value.every((n) => typeof n === "number" && Number.isInteger(n) && n >= 29 && n <= 32)
  );
}

function formatBs(parts: BsDateParts): string {
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

/** Build a snapshot from the bundled baseline plus extra rows (DB rows win on the same year). */
export function buildBsCalendarSnapshot(rows: readonly BsCalendarYearRow[]): BsCalendarSnapshot {
  const merged = new Map<number, BsCalendarYearEntry>();
  const add = (row: BsCalendarYearRow, fallbackSource: string) => {
    if (!row || !Number.isInteger(row.year) || !isValidMonthArray(row.months)) return;
    let startAd: Date;
    try {
      startAd = typeof row.startAd === "string" ? storedAdFromIso(row.startAd) : normalizeStoredAd(row.startAd);
    } catch {
      return;
    }
    if (Number.isNaN(startAd.getTime())) return;
    const months = [...row.months];
    merged.set(row.year, {
      year: row.year,
      startAd,
      months,
      totalDays: months.reduce((a, b) => a + b, 0),
      source: row.source ?? fallbackSource,
    });
  };
  for (const seedYear of BS_CALENDAR_SEED) {
    add(
      { year: seedYear.year, startAd: seedYear.startAd, months: seedYear.months, source: "seed" },
      "seed",
    );
  }
  for (const row of rows) add(row, "seed");
  const years = [...merged.values()].sort((a, b) => a.year - b.year);
  if (years.length === 0) throw new Error("The BS calendar has no years.");
  const first = years[0];
  const last = years[years.length - 1];
  const lastMonthDays = last.months[last.months.length - 1];
  return {
    years,
    byYear: merged,
    minYear: first.year,
    maxYear: last.year,
    firstBsDate: `${first.year}-01-01`,
    lastBsDate: `${last.year}-12-${pad2(lastMonthDays)}`,
    lastAd: new Date(last.startAd.getTime() + (last.totalDays - 1) * BS_DAY_MS),
    nextYear: last.year + 1,
    nextStartAd: isoFromStoredAd(new Date(last.startAd.getTime() + last.totalDays * BS_DAY_MS)),
  };
}

const store = globalThis as unknown as {
  __parlourBsCalendarSnapshot?: BsCalendarSnapshot;
};

/** Current runtime calendar (bundled baseline plus loaded database rows). */
export function getBsCalendarSnapshot(): BsCalendarSnapshot {
  if (!store.__parlourBsCalendarSnapshot) {
    store.__parlourBsCalendarSnapshot = buildBsCalendarSnapshot([]);
  }
  return store.__parlourBsCalendarSnapshot;
}

/** Replace the runtime calendar with the bundled baseline plus the given database rows. */
export function setBsCalendarRows(rows: readonly BsCalendarYearRow[]): BsCalendarSnapshot {
  store.__parlourBsCalendarSnapshot = buildBsCalendarSnapshot(rows);
  return store.__parlourBsCalendarSnapshot;
}

/** Stored AD Date -> BS parts. Throws a clear error when the date is outside the calendar. */
export function calendarAdToBs(ad: Date): BsDateParts {
  const snap = getBsCalendarSnapshot();
  const stored = normalizeStoredAd(ad);
  const ms = stored.getTime();
  let current: BsCalendarYearEntry | null = null;
  for (const entry of snap.years) {
    if (entry.startAd.getTime() <= ms) current = entry;
    else break;
  }
  if (!current) {
    throw new Error(
      `BS date is not available for AD ${isoFromStoredAd(stored)}: it is before the start of the BS calendar (BS ${snap.minYear}-01-01).`,
    );
  }
  const offset = Math.round((ms - current.startAd.getTime()) / BS_DAY_MS);
  if (offset >= current.totalDays) {
    throw new Error(
      `BS date is not available for AD ${isoFromStoredAd(stored)}: it is past the end of the BS calendar (last BS day is ${snap.lastBsDate}). Add BS ${snap.nextYear} in Settings → BS Calendar.`,
    );
  }
  let remaining = offset;
  for (let i = 0; i < current.months.length; i++) {
    const days = current.months[i];
    if (remaining < days) {
      return { year: current.year, month: i + 1, day: remaining + 1 };
    }
    remaining -= days;
  }
  throw new Error(`BS date could not be converted for AD ${isoFromStoredAd(stored)}.`);
}

/** BS parts -> stored AD Date (12:00 UTC). Throws a clear error for a missing year or an invalid day. */
export function calendarBsToAd(parts: BsDateParts): Date {
  const snap = getBsCalendarSnapshot();
  const entry = snap.byYear.get(parts.year);
  if (!entry) {
    if (parts.year > snap.maxYear) {
      throw new Error(
        `BS ${parts.year} is not in the BS calendar. Add BS ${snap.nextYear} in Settings → BS Calendar.`,
      );
    }
    throw new Error(
      `BS date is not available: BS ${parts.year} is before the start of the BS calendar (BS ${snap.minYear}-01-01).`,
    );
  }
  if (!Number.isInteger(parts.month) || parts.month < 1 || parts.month > BS_MONTH_COUNT) {
    throw new Error(`Invalid BS date: ${formatBs(parts)}.`);
  }
  const monthDays = entry.months[parts.month - 1];
  if (!Number.isInteger(parts.day) || parts.day < 1 || parts.day > monthDays) {
    throw new Error(`Invalid BS date: ${formatBs(parts)}.`);
  }
  let offset = parts.day - 1;
  for (let i = 0; i < parts.month - 1; i++) offset += entry.months[i];
  return new Date(entry.startAd.getTime() + offset * BS_DAY_MS);
}

/** True when the BS date exists in the current calendar. */
export function isBsDateInCalendar(parts: BsDateParts): boolean {
  try {
    calendarBsToAd(parts);
    return true;
  } catch {
    return false;
  }
}
