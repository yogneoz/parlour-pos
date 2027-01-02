// Focused checks for BS register filters: date parsing, precedence, query preservation,
// option lists, reference table row builder and timestamp ranges.

import { getBsCalendarSnapshot } from "../src/lib/bs-calendar";
import {
  adToBs,
  bsMonthRange,
  bsQuarterRange,
  bsToAd,
  fiscalYearRange,
  nepalToday,
} from "../src/lib/dates";
import {
  bsMonthOptionsForFiscalYear,
  bsQuarterOptionsForFiscalYear,
  parseRegisterDateFilter,
  registerDateRange,
  registerTimestampRange,
} from "../src/lib/register-filters";
import { buildBsReferenceRows } from "../src/lib/bs-reference-data";
import { resolvePeriod } from "../src/lib/reports/period";

let passed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const today = nepalToday();
const todayBs = adToBs(today);

console.log("BS register date filters");
const fytd = parseRegisterDateFilter({}, { today });
check("no date keys defaults to FY start -> today", fytd.isDefault && fytd.mode === "range", JSON.stringify(fytd));
check(
  "FYTD starts on Shrawan 1",
  fytd.fromBs.endsWith("-04-01") && fytd.fromBs.slice(0, 4) === String(Number(todayBs.slice(0, 4)) - (Number(todayBs.slice(5, 7)) < 4 ? 1 : 0)),
  fytd.fromBs,
);
check("FYTD ends on today in BS", fytd.toBs === todayBs, `${fytd.toBs} vs ${todayBs}`);
check("FYTD resolves AD bounds", fytd.fromAd?.getTime() === bsToAd(fytd.fromBs).getTime() && fytd.toAd?.getTime() === bsToAd(todayBs).getTime());
check("FYTD is not counted as an explicit filter", fytd.activeCount === 0 && Object.keys(fytd.query).length === 0);
check("default filter reports today's fiscal year", fytd.fiscalYear === fiscalYearRange(fytd.fiscalYear).fiscalYear);

const pastFy = "2082/83";
const pastRange = parseRegisterDateFilter({}, { today, fiscalYear: pastFy });
const pastYearRange = fiscalYearRange(pastFy);
check(
  "past fiscal year filter shows the full year",
  pastRange.fiscalYear === pastFy &&
    pastRange.fromBs === pastYearRange.startBs &&
    pastRange.toBs === pastYearRange.endBs &&
    pastRange.fromAd?.getTime() === pastYearRange.startAd.getTime() &&
    pastRange.toAd?.getTime() === pastYearRange.endAd.getTime() &&
    pastRange.isDefault,
  JSON.stringify(pastRange),
);
const currentFy = parseRegisterDateFilter({}, { today, fiscalYear: todayBs.slice(0, 4) + "/" + String((Number(todayBs.slice(0, 4)) + 1) % 100).padStart(2, "0") });
check("current fiscal year filter ends today", currentFy.isDefault && currentFy.toBs === todayBs);

const allDefault = parseRegisterDateFilter({}, { today, defaultRange: "all" });
check(
  "defaultRange all gives no date bounds",
  allDefault.mode === "all" && allDefault.fromAd === null && allDefault.toAd === null && allDefault.activeCount === 0,
);

const explicitAll = parseRegisterDateFilter(
  { fromBs: "", toBs: "", bsMonth: "", bsQuarter: "" },
  { today },
);
check(
  "empty date keys mean all dates",
  explicitAll.mode === "all" && explicitAll.fromAd === null && explicitAll.toAd === null,
);
check(
  "all-dates state is kept in pagination query",
  explicitAll.query.dateAll === "1" && explicitAll.activeCount === 1,
);

const dateAll = parseRegisterDateFilter({ dateAll: "1" }, { today });
check("dateAll=1 keeps all dates", dateAll.mode === "all" && dateAll.fromAd === null);

const monthKey = `${todayBs.slice(0, 7)}`;
const monthRange = bsMonthRange(monthKey)!;
const monthWins = parseRegisterDateFilter(
  { bsMonth: monthKey, bsQuarter: "2083-Q2", fromBs: "2083-04-01", toBs: "2083-04-05" },
  { today },
);
check(
  "BS month wins over quarter and range",
  monthWins.mode === "month" && monthWins.bsMonth === monthKey && monthWins.query.bsMonth === monthKey,
  JSON.stringify(monthWins),
);
check(
  "BS month clears range inputs and resolves month bounds",
  monthWins.fromBs === "" &&
    monthWins.toBs === "" &&
    monthWins.fromAd?.getTime() === monthRange.startAd.getTime() &&
    monthWins.toAd?.getTime() === monthRange.endAd.getTime(),
);
const monthYear = Number(monthKey.slice(0, 4));
const monthNumber = Number(monthKey.slice(5, 7));
const monthStartYear = monthNumber >= 4 ? monthYear : monthYear - 1;
const monthFyExpected = `${monthStartYear}/${String((monthStartYear + 1) % 100).padStart(2, "0")}`;
check("BS month sets its own fiscal year", monthWins.fiscalYear === monthFyExpected, `${monthWins.fiscalYear} vs ${monthFyExpected}`);

const quarterKey = "2083-Q2";
const quarterRange = bsQuarterRange(quarterKey)!;
const quarterWins = parseRegisterDateFilter(
  { bsQuarter: quarterKey, fromBs: "2083-04-01", toBs: "2083-04-05" },
  { today },
);
check(
  "BS quarter wins over date range",
  quarterWins.mode === "quarter" &&
    quarterWins.bsQuarter === quarterKey &&
    quarterWins.fromBs === "" &&
    quarterWins.toBs === "" &&
    quarterWins.query.bsQuarter === quarterKey,
);
check(
  "Q2 covers Kartik 1 to Poush end",
  quarterRange.startBs === "2083-07-01" && quarterRange.endBs.startsWith("2083-09-"),
  JSON.stringify(quarterRange),
);
check(
  "quarter bounds resolve to AD",
  quarterWins.fromAd?.getTime() === quarterRange.startAd.getTime() &&
    quarterWins.toAd?.getTime() === quarterRange.endAd.getTime(),
);
check("BS quarter sets its fiscal year", quarterWins.fiscalYear === "2083/84", quarterWins.fiscalYear);
const q1 = bsQuarterRange("2083-Q1");
const q4 = bsQuarterRange("2083-Q4");
check("Q1 starts Shrawan 1", q1?.startBs === "2083-04-01");
check("Q4 starts Baisakh 1 of next year", q4?.startBs === "2084-01-01", q4?.startBs);

const swapped = parseRegisterDateFilter(
  { fromBs: "2083-09-10", toBs: "2083-09-01" },
  { today },
);
check(
  "reversed BS range is swapped",
  swapped.fromBs === "2083-09-01" &&
    swapped.toBs === "2083-09-10" &&
    swapped.query.fromBs === "2083-09-01" &&
    swapped.query.toBs === "2083-09-10",
);

const onlyFrom = parseRegisterDateFilter({ fromBs: "2083-09-01", toBs: "" }, { today });
check(
  "one-sided BS range is allowed",
  onlyFrom.mode === "range" &&
    onlyFrom.fromAd?.getTime() === bsToAd("2083-09-01").getTime() &&
    onlyFrom.toAd === null,
);
check("registerDateRange returns Prisma bounds", registerDateRange(onlyFrom)?.gte instanceof Date);

const invalid = parseRegisterDateFilter(
  { fromBs: "2083-13-40", toBs: "not-a-date", bsMonth: "bad", bsQuarter: "2083-Q9" },
  { today },
);
check("invalid BS values fall back to all dates", invalid.mode === "all" && invalid.fromAd === null);

const timestampRange = registerTimestampRange(
  parseRegisterDateFilter({ fromBs: "2083-09-01", toBs: "2083-09-01" }, { today }),
);
check(
  "createdAt timestamp range covers a full Nepal day",
  Boolean(timestampRange?.gte && timestampRange.lte) &&
    timestampRange!.lte!.getTime() - timestampRange!.gte!.getTime() === 86_400_000 - 1,
);

console.log("Fiscal year select options");
const months = bsMonthOptionsForFiscalYear("2083/84");
check("a fiscal year has exactly 12 months", months.length === 12, String(months.length));
check(
  "months run in fiscal order and labels have no years",
  months[0]?.value === "2083-04" &&
    months[11]?.value === "2084-03" &&
    months[0]?.label === "Shrawan" &&
    months[11]?.label === "Asar",
  `${months[0]?.value}..${months[11]?.value}`,
);
check("month values are unique", new Set(months.map((m) => m.value)).size === 12);
const quarters = bsQuarterOptionsForFiscalYear("2083/84");
check("a fiscal year has exactly 4 quarters", quarters.length === 4, String(quarters.length));
check(
  "quarters are Q1 to Q4",
  quarters.map((q) => q.value).join(",") === "2083-Q1,2083-Q2,2083-Q3,2083-Q4",
  quarters.map((q) => q.value).join(","),
);
check(
  "quarter labels are only Q1-Q4 without years",
  quarters.every((q, index) => q.label === `Q${index + 1}`),
  quarters.map((q) => q.label).join(" | "),
);
check(
  "another fiscal year gives its own 12 months and 4 quarters",
  bsMonthOptionsForFiscalYear("2082/83")[0]?.value === "2082-04" &&
    bsMonthOptionsForFiscalYear("2082/83").length === 12 &&
    bsQuarterOptionsForFiscalYear("2082/83")[0]?.value === "2082-Q1" &&
    bsQuarterOptionsForFiscalYear("2082/83").length === 4,
);
check(
  "invalid fiscal year has no month or quarter options",
  bsMonthOptionsForFiscalYear("bad").length === 0 && bsQuarterOptionsForFiscalYear("bad").length === 0,
);

console.log("User-created fiscal year rows");
const customRange = {
  fiscalYear: "2083/84",
  startBs: "2083-05-01",
  endBs: "2084-03-30",
  startAd: bsToAd("2083-05-01"),
  endAd: bsToAd("2084-03-30"),
};
const customFilter = parseRegisterDateFilter({}, { today, fiscalYear: "2083/84", fiscalYearRange: customRange });
check(
  "register default range uses FiscalYear row start date and ends today",
  customFilter.fromBs === customRange.startBs &&
    customFilter.toBs === todayBs &&
    customFilter.fromAd?.getTime() === customRange.startAd.getTime() &&
    customFilter.toAd?.getTime() === bsToAd(todayBs).getTime(),
  JSON.stringify(customFilter),
);
const noFyFilter = parseRegisterDateFilter({}, { today, fiscalYear: "" });
check(
  "register filter with no created fiscal year shows all dates and no month/quarter options",
  noFyFilter.mode === "all" && noFyFilter.fiscalYear === "" &&
    bsMonthOptionsForFiscalYear(noFyFilter.fiscalYear).length === 0,
);
const customReport = resolvePeriod(
  {},
  { defaultFiscalYear: "2083/84", fiscalYearRanges: { "2083/84": customRange } },
);
check(
  "report period uses FiscalYear row dates",
  customReport.fiscalYear === "2083/84" &&
    customReport.from.getTime() === customRange.startAd.getTime() &&
    customReport.to.getTime() === customRange.endAd.getTime() &&
    customReport.query.fy === "2083/84",
  JSON.stringify(customReport.query),
);
const noFyReport = resolvePeriod({}, { defaultFiscalYear: "", fiscalYearRanges: {} });
check(
  "report period with no created fiscal year falls back to all time",
  noFyReport.isAllTime && noFyReport.fiscalYear === "All time",
);

console.log("BS reference row builder");
const snapshot = getBsCalendarSnapshot();
const { days, months: monthRows } = buildBsReferenceRows(snapshot);
const expectedDays = snapshot.years.reduce((sum, year) => sum + year.totalDays, 0);
check("one row per BS day", days.length === expectedDays, `${days.length} vs ${expectedDays}`);
check("twelve rows per BS year", monthRows.length === snapshot.years.length * 12);
check("first month starts at calendar start", monthRows[0]?.startBsDate === snapshot.firstBsDate);
check("last month ends at calendar end", monthRows[monthRows.length - 1]?.endBsDate === snapshot.lastBsDate);
const sampleDay = days.find((day) => day.bsDate === "2083-09-17");
check(
  "sample day has AD date, fiscal year and quarter",
  sampleDay?.adDate.getTime() === bsToAd("2083-09-17").getTime() &&
    sampleDay?.bsFiscalYear === "2083/84" &&
    sampleDay?.bsQuarter === "2083-Q2" &&
    sampleDay?.bsMonthNameEn === "Poush",
  JSON.stringify(sampleDay && { ...sampleDay, adDate: sampleDay.adDate.toISOString() }),
);
check("day rows carry month start and end", sampleDay?.monthStartBs === monthRange.startBs && sampleDay?.monthEndBs === monthRange.endBs);
check("weekend flag marks Saturday", sampleDay?.isWeekend === (sampleDay?.weekdayNameEn === "Saturday"));
const baishakhDay = days.find((day) => day.bsDate === "2083-01-01");
check("Baisakh falls in Q4 of previous fiscal year", baishakhDay?.bsFiscalYear === "2082/83" && baishakhDay?.bsQuarter === "2082-Q4");
check("all day rows have a known quarter key", days.every((day) => /^\d{4}-Q[1-4]$/.test(day.bsQuarter)));

console.log("Report and statement periods");
const reportSelectedFy = resolvePeriod({}, { defaultFiscalYear: pastFy });
check(
  "report period follows the selected fiscal year",
  reportSelectedFy.fiscalYear === pastFy &&
    reportSelectedFy.fromBs === pastYearRange.startBs &&
    reportSelectedFy.toBs === pastYearRange.endBs &&
    reportSelectedFy.query.fy === pastFy,
  JSON.stringify(reportSelectedFy.query),
);
const reportMonth = resolvePeriod({ bsMonth: "2083-09" }, { defaultFiscalYear: pastFy });
check(
  "report BS month wins and sets its own fiscal year",
  reportMonth.fiscalYear === "2083/84" &&
    reportMonth.query.bsMonth === "2083-09" &&
    reportMonth.fromBs === monthRange.startBs &&
    reportMonth.toBs === monthRange.endBs,
);
const reportQuarter = resolvePeriod({ bsQuarter: "2082-Q2" }, { defaultFiscalYear: "2083/84" });
check(
  "report BS quarter sets its own fiscal year",
  reportQuarter.fiscalYear === "2082/83" && reportQuarter.query.bsQuarter === "2082-Q2",
);

console.log(`\n${passed} checks passed, ${failures.length} failed.`);
if (failures.length) {
  for (const f of failures) console.error(` - ${f}`);
  process.exit(1);
}
