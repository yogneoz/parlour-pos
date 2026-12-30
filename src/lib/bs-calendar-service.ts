// BS calendar admin service: validate and save new BS years, parse import files,
// check the optional online update feed, and audit every saved year.
// Conversions live in src/lib/bs-calendar.ts and read the runtime cache.

import { audit, type Tx } from "@/lib/accounting/post";
import { BS_DAY_MS, getBsCalendarSnapshot, isoFromStoredAd } from "@/lib/bs-calendar";
import { BS_MONTHS, formatAdDate, parseAdDate } from "@/lib/dates";
import type { ActionState } from "@/lib/forms";

export type BsYearDraft = { year: number; startAd: string; months: number[] };
export type BsCalendarSource = "manual" | "import" | "online";
export type BsCalendarPreview = {
  drafts: BsYearDraft[];
  skippedYears: number[];
  source: "import" | "online";
};
export type BsCalendarActionState = ActionState & {
  info?: string;
  preview?: BsCalendarPreview;
};

export const BS_CALENDAR_MIN_YEAR = 2000;
export const BS_CALENDAR_MAX_YEAR = 2200;
export const BS_CALENDAR_FEED_FILE = "data/bs-calendar.json";
export const BS_CALENDAR_IMPORT_MAX_BYTES = 100 * 1024;
const MAX_FEED_BYTES = 50 * 1024;
const MAX_DRAFT_ROWS = 100;
const DEFAULT_UPDATE_URL =
  "https://raw.githubusercontent.com/yogneoz/parlour-pos/main/data/bs-calendar.json";

/** Fixed online calendar feed URL. BS_CALENDAR_UPDATE_URL can override it for a local mirror. */
export function calendarUpdateUrl(): string {
  const override = process.env.BS_CALENDAR_UPDATE_URL?.trim();
  return override || DEFAULT_UPDATE_URL;
}

function totalDaysOf(months: readonly number[]): number {
  return months.reduce((a, b) => a + b, 0);
}

/** Validate one BS year entry: year, Baisakh 1 AD start, and 12 month day counts. */
export function normalizeDraft(
  input: unknown,
  opts: { allowMissingStart?: boolean } = {},
): BsYearDraft {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("A calendar entry is not valid.");
  }
  const rec = input as Record<string, unknown>;
  const rawYear = rec.year;
  const year =
    typeof rawYear === "number"
      ? rawYear
      : typeof rawYear === "string" && /^\d{4}$/.test(rawYear.trim())
        ? Number(rawYear.trim())
        : NaN;
  if (!Number.isInteger(year) || year < BS_CALENDAR_MIN_YEAR || year > BS_CALENDAR_MAX_YEAR) {
    throw new Error(
      `BS year must be a whole number from ${BS_CALENDAR_MIN_YEAR} to ${BS_CALENDAR_MAX_YEAR}.`,
    );
  }
  let startAd = "";
  const rawStart = rec.startAd === undefined || rec.startAd === null ? "" : String(rec.startAd).trim();
  if (rawStart) {
    try {
      startAd = formatAdDate(parseAdDate(rawStart));
    } catch {
      throw new Error(`BS ${year}: Baisakh 1 AD date is not valid (use YYYY-MM-DD).`);
    }
  } else if (!opts.allowMissingStart) {
    throw new Error(`BS ${year}: Baisakh 1 AD date is required (use YYYY-MM-DD).`);
  }
  const rawMonths = rec.months;
  if (!Array.isArray(rawMonths) || rawMonths.length !== 12) {
    throw new Error(`BS ${year}: enter 12 month day counts (Baisakh to Chaitra).`);
  }
  const months: number[] = [];
  for (let i = 0; i < 12; i++) {
    const v = rawMonths[i];
    const n =
      typeof v === "number"
        ? v
        : typeof v === "string" && /^\d+$/.test(v.trim())
          ? Number(v.trim())
          : NaN;
    if (!Number.isInteger(n) || n < 29 || n > 32) {
      throw new Error(`BS ${year}: ${BS_MONTHS[i]} days must be a whole number from 29 to 32.`);
    }
    months.push(n);
  }
  const total = totalDaysOf(months);
  if (total !== 365 && total !== 366) {
    throw new Error(
      `BS ${year}: the 12 month day counts add up to ${total}. A BS year must have 365 or 366 days.`,
    );
  }
  return { year, startAd, months };
}

/**
 * Split input entries into new years that can be saved now and years already in
 * the calendar. New years must follow the last calendar year in order and start
 * on the day after the previous year ends. Missing start dates are derived from
 * that rule (CSV rows without Start AD).
 */
export function planCalendarYears(
  inputs: unknown[],
  opts: { allowMissingStart?: boolean } = {},
): { drafts: BsYearDraft[]; skippedYears: number[] } {
  if (inputs.length === 0) throw new Error("No BS calendar rows found.");
  if (inputs.length > MAX_DRAFT_ROWS) throw new Error(`Too many rows (max ${MAX_DRAFT_ROWS}).`);
  const normalized = inputs.map((raw) => normalizeDraft(raw, opts));
  const inputYears = new Set<number>();
  for (const draft of normalized) {
    if (inputYears.has(draft.year)) throw new Error(`BS ${draft.year} appears twice in the input.`);
    inputYears.add(draft.year);
  }
  normalized.sort((a, b) => a.year - b.year);

  const snap = getBsCalendarSnapshot();
  const lastExisting = snap.years[snap.years.length - 1];
  let lastYear = lastExisting.year;
  let nextStartMs = lastExisting.startAd.getTime() + lastExisting.totalDays * BS_DAY_MS;
  const drafts: BsYearDraft[] = [];
  const skippedYears: number[] = [];
  for (const draft of normalized) {
    if (draft.year <= snap.maxYear) {
      skippedYears.push(draft.year);
      continue;
    }
    const expectedYear = lastYear + 1;
    if (draft.year !== expectedYear) {
      throw new Error(`Add BS years in order. The next year to add is BS ${expectedYear}.`);
    }
    const expectedStart = isoFromStoredAd(new Date(nextStartMs));
    const startAd = draft.startAd || expectedStart;
    if (startAd !== expectedStart) {
      throw new Error(`BS ${draft.year} must start on ${expectedStart}, the day after BS ${lastYear} ends.`);
    }
    drafts.push({ year: draft.year, startAd, months: draft.months });
    lastYear = draft.year;
    nextStartMs += totalDaysOf(draft.months) * BS_DAY_MS;
  }
  return { drafts, skippedYears };
}

/** Save new BS calendar years with an audit row for each one. Validates again inside the transaction. */
export async function applyBsCalendarDrafts(
  tx: Tx,
  input: { drafts: BsYearDraft[]; source: BsCalendarSource; userId: string },
): Promise<{ addedYears: number[]; skippedYears: number[] }> {
  const plan = planCalendarYears(input.drafts);
  for (const draft of plan.drafts) {
    const total = totalDaysOf(draft.months);
    await tx.bsCalendarYear.create({
      data: {
        yearBs: draft.year,
        startAdDate: parseAdDate(draft.startAd),
        monthsJson: JSON.stringify(draft.months),
        source: input.source,
        createdById: input.userId,
      },
    });
    await audit(tx, {
      userId: input.userId,
      action: "BS_CALENDAR_YEAR_ADD",
      entity: "BsCalendarYear",
      entityId: String(draft.year),
      details: `BS ${draft.year}: Baisakh 1 ${draft.startAd}, ${total} days [${draft.months.join(", ")}], source ${input.source}`,
    });
  }
  return { addedYears: plan.drafts.map((d) => d.year), skippedYears: plan.skippedYears };
}

/** Add one BS year from the manual form. Rejects a year that is already in the calendar. */
export async function addSingleBsYear(
  tx: Tx,
  input: { draft: unknown; source: BsCalendarSource; userId: string },
): Promise<number> {
  const plan = planCalendarYears([input.draft]);
  if (plan.drafts.length === 0) {
    throw new Error(`BS ${plan.skippedYears[0]} is already in the calendar.`);
  }
  const result = await applyBsCalendarDrafts(tx, {
    drafts: plan.drafts,
    source: input.source,
    userId: input.userId,
  });
  return result.addedYears[0];
}

/**
 * Edit an existing BS year (bundled or admin-added). The calendar must stay continuous:
 * Baisakh 1 follows the day after the previous year ends, and when a later year exists
 * the month days must keep that later year's start date unchanged. Saves an override row
 * in the database (source "edited") and an audit row with the old values.
 */
export async function editBsCalendarYear(
  tx: Tx,
  input: { draft: unknown; userId: string },
): Promise<number> {
  const draft = normalizeDraft(input.draft);
  const snap = getBsCalendarSnapshot();
  const current = snap.byYear.get(draft.year);
  if (!current) throw new Error(`BS ${draft.year} is not in the BS calendar.`);
  const index = snap.years.findIndex((y) => y.year === draft.year);
  const prev = index > 0 ? snap.years[index - 1] : null;
  const next = index < snap.years.length - 1 ? snap.years[index + 1] : null;
  const total = totalDaysOf(draft.months);

  if (prev) {
    const expectedStart = isoFromStoredAd(
      new Date(prev.startAd.getTime() + prev.totalDays * BS_DAY_MS),
    );
    if (draft.startAd !== expectedStart) {
      throw new Error(
        `BS ${draft.year} must start on ${expectedStart}, the day after BS ${prev.year} ends.`,
      );
    }
  }
  if (next) {
    const neededDays = Math.round(
      (next.startAd.getTime() - parseAdDate(draft.startAd).getTime()) / BS_DAY_MS,
    );
    if (total !== neededDays) {
      throw new Error(
        `BS ${draft.year} has later years in the calendar. Its month days must add up to ${neededDays} so BS ${next.year} keeps its start date (${formatAdDate(next.startAd)}).`,
      );
    }
  }

  const startAdDate = parseAdDate(draft.startAd);
  const monthsJson = JSON.stringify(draft.months);
  const existing = await tx.bsCalendarYear.findUnique({ where: { yearBs: draft.year } });
  if (existing) {
    await tx.bsCalendarYear.update({
      where: { yearBs: draft.year },
      data: { startAdDate, monthsJson, source: "edited" },
    });
  } else {
    await tx.bsCalendarYear.create({
      data: {
        yearBs: draft.year,
        startAdDate,
        monthsJson,
        source: "edited",
        createdById: input.userId,
      },
    });
  }
  await audit(tx, {
    userId: input.userId,
    action: "BS_CALENDAR_YEAR_EDIT",
    entity: "BsCalendarYear",
    entityId: String(draft.year),
    details: `BS ${draft.year} edited: Baisakh 1 ${draft.startAd}, ${total} days [${draft.months.join(", ")}] (was ${current.totalDays} days [${current.months.join(", ")}], start ${isoFromStoredAd(current.startAd)}, source ${current.source})`,
  });
  return draft.year;
}

// ---------------------------------------------------------------------------
// File import (CSV or JSON)
// ---------------------------------------------------------------------------

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      cells.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells.map((c) => c.trim());
}

/** CSV: BS Year, 12 month day counts (Baisakh to Chaitra), optional Baisakh 1 AD date. Header optional. */
export function parseCalendarCsv(text: string): unknown[] {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "");
  if (lines.length === 0) throw new Error("The file is empty.");
  let startIdx = 0;
  const first = splitCsvLine(lines[0]);
  if (!/^\d{4}$/.test(first[0] ?? "")) startIdx = 1;
  if (startIdx >= lines.length) throw new Error("No BS calendar rows found in the file.");
  const rows: unknown[] = [];
  for (let i = startIdx; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i]);
    const lineNo = i + 1;
    if (cells.length < 13) {
      throw new Error(
        `Line ${lineNo}: expected BS year, 12 month day counts and an optional Baisakh 1 AD date.`,
      );
    }
    if (cells.length > 14) throw new Error(`Line ${lineNo}: too many columns.`);
    rows.push({
      year: cells[0],
      months: cells.slice(1, 13),
      startAd: cells[13] || undefined,
    });
  }
  if (rows.length > MAX_DRAFT_ROWS) throw new Error(`Too many rows (max ${MAX_DRAFT_ROWS}).`);
  return rows;
}

/** JSON feed: `{"years":[{"year":2091,"startAd":"2034-04-14","months":[31,...]}]}` or a bare list. */
export function parseCalendarFeedJson(text: string): unknown[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("The file is not valid JSON.");
  }
  let list: unknown;
  if (Array.isArray(parsed)) list = parsed;
  else if (parsed && typeof parsed === "object" && Array.isArray((parsed as Record<string, unknown>).years)) {
    list = (parsed as Record<string, unknown>).years;
  } else {
    throw new Error('The JSON must be a list of years, or an object with a "years" list.');
  }
  if (!Array.isArray(list)) throw new Error('The "years" value must be a list.');
  if (list.length > MAX_DRAFT_ROWS) throw new Error(`Too many rows (max ${MAX_DRAFT_ROWS}).`);
  return list;
}

export function parseCalendarFile(
  text: string,
  filename: string,
): { entries: unknown[]; kind: "json" | "csv" } {
  const name = filename.toLowerCase();
  const trimmed = text.replace(/^\uFEFF/, "").trim();
  if (name.endsWith(".json") || trimmed.startsWith("[") || trimmed.startsWith("{")) {
    return { entries: parseCalendarFeedJson(text), kind: "json" };
  }
  if (name.endsWith(".csv") || name.endsWith(".txt")) {
    return { entries: parseCalendarCsv(text), kind: "csv" };
  }
  throw new Error("Choose a .csv or .json calendar file.");
}

/** Read an uploaded CSV or JSON file and return the valid new years as a preview (not saved yet). */
export function previewImportedCalendar(text: string, filename: string): BsCalendarPreview {
  if (text.length > BS_CALENDAR_IMPORT_MAX_BYTES) {
    throw new Error("The file is too large (max 100 KB).");
  }
  const { entries, kind } = parseCalendarFile(text, filename);
  if (entries.length === 0) throw new Error("No BS calendar rows found in the file.");
  const plan = planCalendarYears(entries, { allowMissingStart: kind === "csv" });
  if (plan.drafts.length === 0) {
    throw new Error(
      `All years in the file are already in the calendar (BS ${plan.skippedYears.join(", ")}).`,
    );
  }
  return { drafts: plan.drafts, skippedYears: plan.skippedYears, source: "import" };
}

/** Parse the hidden preview payload back into validated drafts before saving. */
export function parseDraftPayload(payload: string): BsYearDraft[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    throw new Error("The preview data is not valid. Run the check again.");
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error("There is nothing to apply. Run the check again.");
  }
  if (parsed.length > MAX_DRAFT_ROWS) throw new Error(`Too many rows (max ${MAX_DRAFT_ROWS}).`);
  return parsed.map((item) => normalizeDraft(item));
}

// ---------------------------------------------------------------------------
// Optional online update check (user-triggered; reads one JSON data file)
// ---------------------------------------------------------------------------

export async function checkOnlineCalendarUpdate(): Promise<BsCalendarPreview> {
  const url = calendarUpdateUrl();
  let res: Response;
  try {
    res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      headers: { Accept: "application/json" },
    });
  } catch {
    throw new Error(
      "Could not reach the update server. Check the internet connection, or add the BS year manually.",
    );
  }
  if (!res.ok) {
    throw new Error(
      `The update check failed (server replied HTTP ${res.status}). Try again later, or add the BS year manually.`,
    );
  }
  const text = await res.text();
  if (text.length > MAX_FEED_BYTES) throw new Error("The update file is too large.");
  const entries = parseCalendarFeedJson(text);
  if (entries.length === 0) return { drafts: [], skippedYears: [], source: "online" };
  const plan = planCalendarYears(entries);
  return { drafts: plan.drafts, skippedYears: plan.skippedYears, source: "online" };
}

/** "2091" or "2091,2092" from a redirect query value, cleaned for display. */
export function cleanYearList(value: string | undefined): string[] {
  return String(value ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter((v) => /^\d{4}$/.test(v));
}

/** Readable "BS 2091" list. */
export function formatYearList(years: number[] | string[]): string {
  return years.map((y) => `BS ${y}`).join(", ");
}

