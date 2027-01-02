// Server-only loader for the BS calendar cache.
// Reads the BsCalendarYear table and merges it over the bundled 2000-2090 baseline.
// Called from requireUser/getCurrentUser at request time and after any calendar save
// or database restore. Errors fall back to the bundled baseline so dates never crash
// before the migration runs.

import { prisma } from "@/lib/db";
import {
  isValidMonthArray,
  setBsCalendarRows,
  type BsCalendarYearRow,
} from "@/lib/bs-calendar";
import {
  isBsReferenceDataCurrent,
  syncBsReferenceData,
} from "@/lib/bs-reference-data";

const store = globalThis as unknown as {
  __parlourBsCalendarLoaded?: boolean;
  __parlourBsCalendarLoading?: Promise<void>;
};

type DbCalendarRow = {
  yearBs: number;
  startAdDate: Date;
  monthsJson: string;
  source: string;
};

function rowsFromDb(rows: DbCalendarRow[]): BsCalendarYearRow[] {
  const out: BsCalendarYearRow[] = [];
  for (const row of rows) {
    let months: unknown;
    try {
      months = JSON.parse(row.monthsJson);
    } catch {
      continue;
    }
    if (!isValidMonthArray(months)) continue;
    out.push({ year: row.yearBs, startAd: row.startAdDate, months, source: row.source });
  }
  return out;
}

async function loadCalendarRows(refreshReference = false): Promise<void> {
  try {
    const rows = await prisma.bsCalendarYear.findMany({ orderBy: { yearBs: "asc" } });
    setBsCalendarRows(rowsFromDb(rows));
  } catch {
    // Table missing (before migration) or database busy: keep only the bundled years.
    setBsCalendarRows([]);
  }
  try {
    // Keep BsDayRecord/BsMonth in step with the calendar for BS filter cards.
    if (refreshReference || !(await isBsReferenceDataCurrent(prisma))) {
      await syncBsReferenceData(prisma);
    }
  } catch {
    // Reference tables missing before migration or database busy: filters still work from the calendar.
  }
}

/** Load database calendar rows once per server process. Safe to call on every request. */
export async function ensureBsCalendarLoaded(): Promise<void> {
  if (store.__parlourBsCalendarLoaded) return;
  if (!store.__parlourBsCalendarLoading) {
    store.__parlourBsCalendarLoading = loadCalendarRows().finally(() => {
      store.__parlourBsCalendarLoaded = true;
      store.__parlourBsCalendarLoading = undefined;
    });
  }
  await store.__parlourBsCalendarLoading;
}

/** Re-read database calendar rows now (after a save, restore, or test change). */
export async function refreshBsCalendarCache(): Promise<void> {
  await loadCalendarRows(true);
  store.__parlourBsCalendarLoaded = true;
}
