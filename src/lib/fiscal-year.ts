import { cookies } from "next/headers";
import { prisma } from "@/lib/db";
import { nepalToday, type DateRange } from "@/lib/dates";

export const FISCAL_YEAR_COOKIE = "parlour-fiscal-year";

export type FiscalYearRecord = {
  id: string;
  name: string;
  startBsDate: string;
  endBsDate: string;
  startAdDate: Date;
  endAdDate: Date;
  status: string;
};

/** Accept "2083/84" or "2083/2084". Format check only; use DB rows for valid years. */
export function normalizeFiscalYear(value: string | null | undefined): string | null {
  const raw = (value ?? "").trim();
  const m = /^(\d{4})\/(\d{2}|\d{4})$/.exec(raw);
  if (!m) return null;
  const start = Number(m[1]);
  const endPart = m[2];
  const end = endPart.length === 4 ? Number(endPart) : 2000 + Number(endPart);
  if (end !== start + 1) return null;
  return `${start}/${String(end % 100).padStart(2, "0")}`;
}

/** Date range from a user-created FiscalYear row. */
export function fiscalYearDateRange(row: {
  name: string;
  startBsDate: string;
  endBsDate: string;
  startAdDate: Date;
  endAdDate: Date;
}): DateRange {
  return {
    fiscalYear: row.name,
    startAd: row.startAdDate,
    endAd: row.endAdDate,
    startBs: row.startBsDate,
    endBs: row.endBsDate,
  };
}

const RECORD_SELECT = {
  id: true,
  name: true,
  startBsDate: true,
  endBsDate: true,
  startAdDate: true,
  endAdDate: true,
  status: true,
} as const;

/** All user-created fiscal years, newest start first. */
export async function listFiscalYears(): Promise<FiscalYearRecord[]> {
  return prisma.fiscalYear.findMany({
    select: RECORD_SELECT,
    orderBy: [{ startAdDate: "desc" }, { name: "desc" }],
  });
}

/** Map of name -> date range for report period resolution. */
export function fiscalYearRangeMap(rows: FiscalYearRecord[]): Record<string, DateRange> {
  const out: Record<string, DateRange> = {};
  for (const row of rows) out[row.name] = fiscalYearDateRange(row);
  return out;
}

/** Fiscal year chosen in the header switcher. Falls back to the year covering today. */
export async function getSelectedFiscalYear(): Promise<string> {
  const record = await getSelectedFiscalYearRecord();
  return record?.name ?? "";
}

/** Full selected FiscalYear row, or null when no fiscal year has been created yet. */
export async function getSelectedFiscalYearRecord(): Promise<FiscalYearRecord | null> {
  const rows = await listFiscalYears();
  if (rows.length === 0) return null;
  try {
    const store = await cookies();
    const wanted = normalizeFiscalYear(store.get(FISCAL_YEAR_COOKIE)?.value);
    if (wanted) {
      const match = rows.find((row) => row.name === wanted);
      if (match) return match;
    }
  } catch {
    // Cookie access outside a request: use the default below.
  }
  const today = nepalToday().getTime();
  const current = rows.find(
    (row) => row.startAdDate.getTime() <= today && row.endAdDate.getTime() >= today,
  );
  return current ?? rows[0];
}

/** Names for the header switcher and report filters. */
export async function fiscalYearSwitcherOptions(): Promise<string[]> {
  const rows = await listFiscalYears();
  return rows.map((row) => row.name);
}
