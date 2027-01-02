// Dual AD / BS date helpers for Nepal (deterministic, offline).
//
// Rules:
// - Stored AD dates are normalized to 12:00 UTC of the Nepal civil day.
//   This keeps the civil date stable in every server timezone.
// - BS dates are strings "YYYY-MM-DD".
// - BS fiscal year runs Shrawan 1 (month 4) to Ashadh end (month 3 of the next year).
//   Label format: "2083/84".
// - BS conversions use the calendar in src/lib/bs-calendar.ts: the bundled
//   baseline for BS 2000-2090 plus the years saved from Settings -> BS Calendar.

import {
  calendarAdToBs,
  calendarBsToAd,
  getBsCalendarSnapshot,
  isBsDateInCalendar,
} from "@/lib/bs-calendar";

export const NPT_OFFSET_MINUTES = 5 * 60 + 45;

export const BS_MONTHS = [
  "Baisakh",
  "Jestha",
  "Asar",
  "Shrawan",
  "Bhadra",
  "Aswin",
  "Kartik",
  "Mangsir",
  "Poush",
  "Magh",
  "Falgun",
  "Chaitra",
] as const;

export type CivilDate = { year: number; month: number; day: number };

/** Convert any instant to the Nepal civil (Gregorian) date. */
export function toNepalCivil(ad: Date): CivilDate {
  const shifted = new Date(ad.getTime() + NPT_OFFSET_MINUTES * 60_000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

/** Normalize a Nepal civil Gregorian date to the stored AD form (12:00 UTC). */
export function adDateFromCivil(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
}

/** Parse "YYYY-MM-DD" (AD civil) into the stored AD Date. Rejects dates like 2026-02-31. */
export function parseAdDate(input: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.trim());
  if (!m) throw new Error(`Invalid AD date: ${input}`);
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const date = adDateFromCivil(year, month, day);
  const c = toNepalCivil(date);
  if (c.year !== year || c.month !== month || c.day !== day) {
    throw new Error(`Invalid AD date: ${input}`);
  }
  return date;
}

/** Format a stored AD Date as "YYYY-MM-DD" in the Nepal civil day. */
export function formatAdDate(ad: Date): string {
  const c = toNepalCivil(ad);
  return `${c.year}-${String(c.month).padStart(2, "0")}-${String(c.day).padStart(2, "0")}`;
}

/** Format a stored AD Date as a readable date, e.g. "26 Dec 2026". */
export function formatAdReadable(ad: Date): string {
  const c = toNepalCivil(ad);
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(c.year, c.month - 1, c.day)));
}

export type BsParts = { year: number; month: number; day: number };

function civilToBs(c: CivilDate): BsParts {
  return calendarAdToBs(adDateFromCivil(c.year, c.month, c.day));
}

function bsToCivil(p: BsParts): CivilDate {
  return toNepalCivil(calendarBsToAd(p));
}

export function parseBsParts(bsDate: string): BsParts {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(bsDate.trim());
  if (!m) throw new Error(`Invalid BS date: ${bsDate}`);
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

/** AD Date -> BS date string "YYYY-MM-DD". */
export function adToBs(ad: Date): string {
  const p = civilToBs(toNepalCivil(ad));
  return formatBsParts(p);
}

/** AD Date -> BS parts. */
export function adToBsParts(ad: Date): BsParts {
  return civilToBs(toNepalCivil(ad));
}

/** BS date string -> stored AD Date (12:00 UTC of the Nepal civil day). */
export function bsToAd(bsDate: string): Date {
  const c = bsToCivil(parseBsParts(bsDate));
  return adDateFromCivil(c.year, c.month, c.day);
}

export function formatBsParts(p: BsParts): string {
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** Validate that a BS date string exists in the calendar. */
export function isValidBsDate(bsDate: string): boolean {
  try {
    const p = parseBsParts(bsDate);
    if (p.month < 1 || p.month > 12 || p.day < 1) return false;
    return isBsDateInCalendar(p);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Fiscal year (Shrawan 1 to Ashadh end)
// ---------------------------------------------------------------------------

/** Fiscal year start (BS year) for BS parts: Shrawan is month 4. */
export function fiscalYearStartYear(p: BsParts): number {
  return p.month >= 4 ? p.year : p.year - 1;
}

/** Fiscal year label, e.g. "2083/84". */
export function fiscalYearLabel(startYear: number): string {
  const next = (startYear + 1) % 100;
  return `${startYear}/${String(next).padStart(2, "0")}`;
}

/** BS fiscal year label for BS parts. */
export function bsFiscalYear(p: BsParts): string {
  return fiscalYearLabel(fiscalYearStartYear(p));
}

/** BS fiscal year label for a stored AD Date. */
export function adToFiscalYear(ad: Date): string {
  return bsFiscalYear(adToBsParts(ad));
}

export type DateRange = {
  fiscalYear: string;
  startAd: Date;
  endAd: Date;
  startBs: string;
  endBs: string;
};

/** AD / BS start (Shrawan 1) and end (Ashadh last day) for a fiscal year label like "2083/84". */
export function fiscalYearRange(fiscalYear: string): DateRange {
  const m = /^(\d{4})\/(\d{2}|\d{4})$/.exec(fiscalYear.trim());
  if (!m) throw new Error(`Invalid fiscal year: ${fiscalYear}`);
  const startYear = Number(m[1]);
  const startBs = `${startYear}-04-01`;
  // Ashadh ends the day before Shrawan 1 of the next year. Stored dates are 12:00 UTC,
  // so one day is exactly 86,400,000 ms.
  const endAd = new Date(bsToAd(`${startYear + 1}-04-01`).getTime() - 86_400_000);
  return {
    fiscalYear: fiscalYearLabel(startYear),
    startAd: bsToAd(startBs),
    endAd,
    startBs,
    endBs: adToBs(endAd),
  };
}

/** Fiscal year labels, newest first. */
export function recentFiscalYears(count = 5, today: Date = new Date()): string[] {
  const currentStart = fiscalYearStartYear(adToBsParts(today));
  return Array.from({ length: count }, (_, i) => fiscalYearLabel(currentStart - i));
}

// ---------------------------------------------------------------------------
// "Today" in Nepal
// ---------------------------------------------------------------------------

export function nepalToday(now: Date = new Date()): Date {
  const c = toNepalCivil(now);
  return adDateFromCivil(c.year, c.month, c.day);
}

export type DualDate = {
  adDate: Date;
  bsDate: string;
  bsFiscalYear: string;
};

/** Build the dual-date stamp required on every financial record. */
export function dualDate(adDate: Date): DualDate {
  const civil = toNepalCivil(adDate);
  const bs = civilToBs(civil);
  return {
    adDate: adDateFromCivil(civil.year, civil.month, civil.day),
    bsDate: formatBsParts(bs),
    bsFiscalYear: bsFiscalYear(bs),
  };
}

/** Build the dual-date stamp from a BS date string. */
export function dualDateFromBs(bsDate: string): DualDate {
  return dualDate(bsToAd(bsDate));
}

export type DualDatePair = { adDate: Date | null; bsDate: string | null };

/** Write guard for a required business date: returns the stored AD date, BS date and fiscal year. */
export function requireDualDate(adDate: Date, label = "Date"): DualDate {
  if (!(adDate instanceof Date) || Number.isNaN(adDate.getTime())) {
    throw new Error(`${label} is not a valid date.`);
  }
  return dualDate(adDate);
}

/** Write guard for an optional business date. Returns null for both fields when no AD date is given. */
export function optionalDualDate(adDate: Date | null | undefined, label = "Date"): DualDatePair {
  if (!adDate) return { adDate: null, bsDate: null };
  const dual = requireDualDate(adDate, label);
  return { adDate: dual.adDate, bsDate: dual.bsDate };
}

/** Check that an AD date and a stored BS snapshot agree with the BS calendar. */
export function isDualDatePairValid(
  adDate: Date | null | undefined,
  bsDate: string | null | undefined,
): boolean {
  if (!adDate) return !bsDate;
  if (!bsDate) return false;
  try {
    return dualDate(adDate).bsDate === bsDate;
  } catch {
    return false;
  }
}

/** Fiscal quarter of a BS date: Q1 Shrawan-Asoj, Q2 Kartik-Poush, Q3 Magh-Chaitra, Q4 Baisakh-Asar. */
export function bsQuarterKey(p: BsParts): { key: string; fiscalYear: string; quarter: number } {
  const startYear = fiscalYearStartYear(p);
  const quarter = p.month >= 4 ? Math.floor((p.month - 4) / 3) + 1 : 4;
  return {
    key: `${startYear}-Q${quarter}`,
    fiscalYear: fiscalYearLabel(startYear),
    quarter,
  };
}

export const BS_QUARTER_MONTHS: ReadonlyArray<{
  quarter: number;
  label: string;
  months: ReadonlyArray<{ yearOffset: number; month: number }>;
}> = [
  {
    quarter: 1,
    label: "Shrawan–Asoj",
    months: [
      { yearOffset: 0, month: 4 },
      { yearOffset: 0, month: 5 },
      { yearOffset: 0, month: 6 },
    ],
  },
  {
    quarter: 2,
    label: "Kartik–Poush",
    months: [
      { yearOffset: 0, month: 7 },
      { yearOffset: 0, month: 8 },
      { yearOffset: 0, month: 9 },
    ],
  },
  {
    quarter: 3,
    label: "Magh–Chaitra",
    months: [
      { yearOffset: 0, month: 10 },
      { yearOffset: 0, month: 11 },
      { yearOffset: 0, month: 12 },
    ],
  },
  {
    quarter: 4,
    label: "Baisakh–Asar",
    months: [
      { yearOffset: 1, month: 1 },
      { yearOffset: 1, month: 2 },
      { yearOffset: 1, month: 3 },
    ],
  },
];

export type BsRange = { startBs: string; endBs: string; startAd: Date; endAd: Date };

/** AD / BS start and end for one BS month key like "2083-09". */
export function bsMonthRange(monthKey: string): BsRange | null {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  const entry = getBsCalendarSnapshot().byYear.get(year);
  if (!entry) return null;
  const days = entry.months[month - 1];
  const startBs = formatBsParts({ year, month, day: 1 });
  const endBs = formatBsParts({ year, month, day: days });
  try {
    return { startBs, endBs, startAd: bsToAd(startBs), endAd: bsToAd(endBs) };
  } catch {
    return null;
  }
}

/** AD / BS start and end for one fiscal quarter key like "2083-Q2" (FY start year). */
export function bsQuarterRange(quarterKey: string): BsRange | null {
  const m = /^(\d{4})-Q([1-4])$/.exec(quarterKey.trim().toUpperCase());
  if (!m) return null;
  const startYear = Number(m[1]);
  const quarter = Number(m[2]);
  const info = BS_QUARTER_MONTHS.find((q) => q.quarter === quarter);
  if (!info) return null;
  const first = info.months[0];
  const last = info.months[info.months.length - 1];
  const firstRange = bsMonthRange(
    `${startYear + first.yearOffset}-${String(first.month).padStart(2, "0")}`,
  );
  const lastRange = bsMonthRange(
    `${startYear + last.yearOffset}-${String(last.month).padStart(2, "0")}`,
  );
  if (!firstRange || !lastRange) return null;
  return {
    startBs: firstRange.startBs,
    endBs: lastRange.endBs,
    startAd: firstRange.startAd,
    endAd: lastRange.endAd,
  };
}

/** Readable BS date, e.g. "11 Poush 2083". */
export function formatBsReadable(bsDate: string): string {
  const p = parseBsParts(bsDate);
  return `${p.day} ${BS_MONTHS[p.month - 1]} ${p.year}`;
}

/** Human dual label, e.g. "26 Dec 2026 (11 Poush 2083 BS)". */
export function formatDualDate(ad: Date): string {
  return `${formatAdReadable(ad)} (${formatBsReadable(adToBs(ad))} BS)`;
}

/** Date and time in Nepal time, e.g. "26 Dec 2026, 14:05 NPT". */
export function formatNepalDateTime(date: Date): string {
  const text = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "Asia/Kathmandu",
  }).format(date);
  return `${text} NPT`;
}
