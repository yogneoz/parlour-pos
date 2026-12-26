// Dual AD / BS date helpers for Nepal (deterministic, offline).
//
// Rules:
// - Stored AD dates are normalized to 12:00 UTC of the Nepal civil day.
//   This keeps the civil date stable in every server timezone.
// - BS dates are strings "YYYY-MM-DD".
// - BS fiscal year runs Shrawan 1 (month index 3) to Ashadh end (month index 2 of next year).
//   Label format: "2083/84".

import NepaliDate from "nepali-date-converter";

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

/** Parse "YYYY-MM-DD" (AD civil) into the stored AD Date. */
export function parseAdDate(input: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.trim());
  if (!m) throw new Error(`Invalid AD date: ${input}`);
  return adDateFromCivil(Number(m[1]), Number(m[2]), Number(m[3]));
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
  // Explicit local date built from the civil fields: independent of server timezone offset.
  const nd = new NepaliDate(new Date(c.year, c.month - 1, c.day));
  return { year: nd.getYear(), month: nd.getMonth() + 1, day: nd.getDate() };
}

function bsToCivil(p: BsParts): CivilDate {
  const nd = new NepaliDate(p.year, p.month - 1, p.day);
  const js = nd.toJsDate();
  return { year: js.getFullYear(), month: js.getMonth() + 1, day: js.getDate() };
}

export function parseBsParts(bsDate: string): BsParts {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(bsDate.trim());
  if (!m) throw new Error(`Invalid BS date: ${bsDate}`);
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

/** "YYYY-MM-DD" -> { year, month (1-12), day } */
export function splitBsDate(bsDate: string): BsParts {
  return parseBsParts(bsDate);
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

/** BS parts -> stored AD Date. */
export function bsPartsToAd(p: BsParts): Date {
  const c = bsToCivil(p);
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
    const back = civilToBs(bsToCivil(p));
    return back.year === p.year && back.month === p.month && back.day === p.day;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Fiscal year (Shrawan 1 to Ashadh end)
// ---------------------------------------------------------------------------

/** Fiscal year start (BS year) for BS parts: month index 4 = Shrawan. */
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
  const nextShrawan1 = bsToAd(`${startYear + 1}-04-01`);
  // The last day of Ashadh is one day before Shrawan 1 of the next year.
  const endAd = new Date(nextShrawan1.getTime() - 24 * 60 * 60 * 1000);
  endAd.setUTCHours(12, 0, 0, 0);
  return {
    fiscalYear: fiscalYearLabel(startYear),
    startAd: bsToAd(startBs),
    endAd,
    startBs,
    endBs: adToBs(endAd),
  };
}

/** Fiscal year label -> the year range list, newest first. */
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
  const bs = adToBsParts(adDate);
  return {
    adDate: adDateFromCivil(
      toNepalCivil(adDate).year,
      toNepalCivil(adDate).month,
      toNepalCivil(adDate).day,
    ),
    bsDate: formatBsParts(bs),
    bsFiscalYear: bsFiscalYear(bs),
  };
}

/** Build the dual-date stamp from a BS date string. */
export function dualDateFromBs(bsDate: string): DualDate {
  return dualDate(bsToAd(bsDate));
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
