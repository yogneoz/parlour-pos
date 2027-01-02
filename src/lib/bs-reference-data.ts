// Build and sync the BS reference tables used by filter cards:
// BsDayRecord (one row for every BS day) and BsMonth (one row for every BS month).
// Rows come from the runtime BS calendar (bundled baseline + Settings -> BS Calendar rows).

import type { PrismaClient } from "@prisma/client";

import {
  getBsCalendarSnapshot,
  type BsCalendarSnapshot,
} from "@/lib/bs-calendar";
import { BS_MONTHS, bsQuarterKey, formatBsParts } from "@/lib/dates";

const BS_DAY_MS = 86_400_000;

const BS_MONTHS_NP = [
  "बैशाख",
  "जेठ",
  "असार",
  "श्रावण",
  "भाद्र",
  "आश्विन",
  "कार्तिक",
  "मंसिर",
  "पुष",
  "माघ",
  "फाल्गुन",
  "चैत",
] as const;

const WEEKDAYS_EN = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const WEEKDAYS_NP = [
  "आइतबार",
  "सोमबार",
  "मंगलबार",
  "बुधबार",
  "बिहीबार",
  "शुक्रबार",
  "शनिबार",
] as const;

export type BsDayRecordInput = {
  bsDate: string;
  adDate: Date;
  bsYear: number;
  bsMonth: number;
  bsDay: number;
  bsMonthNameEn: string;
  bsMonthNameNp: string;
  weekdayNameEn: string;
  weekdayNameNp: string;
  bsFiscalYear: string;
  bsQuarter: string;
  isWeekend: boolean;
  monthStartBs: string;
  monthEndBs: string;
  monthStartAd: Date;
  monthEndAd: Date;
};

export type BsMonthInput = {
  monthKey: string;
  bsYear: number;
  bsMonth: number;
  bsMonthNameEn: string;
  bsMonthNameNp: string;
  bsFiscalYear: string;
  bsQuarter: string;
  startBsDate: string;
  endBsDate: string;
  startAdDate: Date;
  endAdDate: Date;
  days: number;
};

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Build every BS day and BS month row for the current runtime calendar. */
export function buildBsReferenceRows(snapshot: BsCalendarSnapshot = getBsCalendarSnapshot()): {
  days: BsDayRecordInput[];
  months: BsMonthInput[];
} {
  const days: BsDayRecordInput[] = [];
  const months: BsMonthInput[] = [];

  for (const entry of snapshot.years) {
    let dayOffsetInYear = 0;
    for (let month = 1; month <= 12; month += 1) {
      const dayCount = entry.months[month - 1];
      const startAd = new Date(entry.startAd.getTime() + dayOffsetInYear * BS_DAY_MS);
      const endAd = new Date(startAd.getTime() + (dayCount - 1) * BS_DAY_MS);
      const startBsDate = formatBsParts({ year: entry.year, month, day: 1 });
      const endBsDate = formatBsParts({ year: entry.year, month, day: dayCount });
      const quarter = bsQuarterKey({ year: entry.year, month, day: 1 });
      const monthKey = `${entry.year}-${pad2(month)}`;
      const monthNameEn = BS_MONTHS[month - 1];
      const monthNameNp = BS_MONTHS_NP[month - 1];

      months.push({
        monthKey,
        bsYear: entry.year,
        bsMonth: month,
        bsMonthNameEn: monthNameEn,
        bsMonthNameNp: monthNameNp,
        bsFiscalYear: quarter.fiscalYear,
        bsQuarter: quarter.key,
        startBsDate,
        endBsDate,
        startAdDate: startAd,
        endAdDate: endAd,
        days: dayCount,
      });

      for (let day = 1; day <= dayCount; day += 1) {
        const adDate = new Date(startAd.getTime() + (day - 1) * BS_DAY_MS);
        const weekday = adDate.getUTCDay();
        days.push({
          bsDate: formatBsParts({ year: entry.year, month, day }),
          adDate,
          bsYear: entry.year,
          bsMonth: month,
          bsDay: day,
          bsMonthNameEn: monthNameEn,
          bsMonthNameNp: monthNameNp,
          weekdayNameEn: WEEKDAYS_EN[weekday],
          weekdayNameNp: WEEKDAYS_NP[weekday],
          bsFiscalYear: quarter.fiscalYear,
          bsQuarter: quarter.key,
          isWeekend: weekday === 6,
          monthStartBs: startBsDate,
          monthEndBs: endBsDate,
          monthStartAd: startAd,
          monthEndAd: endAd,
        });
      }
      dayOffsetInYear += dayCount;
    }
  }

  return { days, months };
}

const MONTH_CHUNK = 200;

type SyncDb = PrismaClient;

/** True when both reference tables hold the current runtime calendar. */
export async function isBsReferenceDataCurrent(db: SyncDb): Promise<boolean> {
  const snapshot = getBsCalendarSnapshot();
  const expectedDays = snapshot.years.reduce((sum, entry) => sum + entry.totalDays, 0);
  const expectedMonths = snapshot.years.length * 12;
  const firstMonthKey = `${snapshot.minYear}-01`;
  const lastMonthKey = `${snapshot.maxYear}-12`;
  const [dayCount, monthCount, firstMonth, lastMonth] = await Promise.all([
    db.bsDayRecord.count(),
    db.bsMonth.count(),
    db.bsMonth.findUnique({ where: { monthKey: firstMonthKey } }),
    db.bsMonth.findUnique({ where: { monthKey: lastMonthKey } }),
  ]);
  if (dayCount !== expectedDays || monthCount !== expectedMonths) return false;
  if (!firstMonth || firstMonth.startBsDate !== snapshot.firstBsDate) return false;
  const lastDays = snapshot.years[snapshot.years.length - 1].months[11];
  const expectedLastEnd = `${snapshot.maxYear}-12-${pad2(lastDays)}`;
  if (!lastMonth || lastMonth.endBsDate !== expectedLastEnd) return false;
  return true;
}

/** Replace both reference tables with rows built from the current runtime calendar. */
export async function syncBsReferenceData(
  db: SyncDb,
  snapshot: BsCalendarSnapshot = getBsCalendarSnapshot(),
): Promise<{ days: number; months: number }> {
  const { days, months } = buildBsReferenceRows(snapshot);
  await db.$transaction(
    async (tx) => {
      await tx.bsDayRecord.deleteMany();
      await tx.bsMonth.deleteMany();
      for (let i = 0; i < months.length; i += MONTH_CHUNK) {
        await tx.bsMonth.createMany({ data: months.slice(i, i + MONTH_CHUNK) });
      }
      for (let i = 0; i < days.length; i += MONTH_CHUNK) {
        await tx.bsDayRecord.createMany({ data: days.slice(i, i + MONTH_CHUNK) });
      }
    },
    { timeout: 30_000 },
  );
  return { days: days.length, months: months.length };
}

