// Verification for the BS calendar engine, seed table, year add/import/online parsing and audit.
// The year-add checks save rows and clean them up at the end, so run this on a test database.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import NepaliDate from "nepali-date-converter";
import { prisma, ensureWal } from "../src/lib/db";
import {
  adToBs,
  bsFiscalYear,
  bsToAd,
  formatAdDate,
  isValidBsDate,
  parseAdDate,
} from "../src/lib/dates";
import { BS_DAY_MS, getBsCalendarSnapshot, isoFromStoredAd } from "../src/lib/bs-calendar";
import { ensureBsCalendarLoaded, refreshBsCalendarCache } from "../src/lib/bs-calendar-server";
import {
  addSingleBsYear,
  applyBsCalendarDrafts,
  cleanYearList,
  editBsCalendarYear,
  formatYearList,
  normalizeDraft,
  parseCalendarCsv,
  parseCalendarFeedJson,
  parseDraftPayload,
  planCalendarYears,
  previewImportedCalendar,
  type BsYearDraft,
} from "../src/lib/bs-calendar-service";

let passed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++;
    console.log(`  PASS ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

function throws(fn: () => unknown): string {
  try {
    fn();
    return "";
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

async function throwsAsync(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
    return "";
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/** Old package conversion path for a Nepal civil AD date (local date fields). */
function packageBs(adIso: string): string {
  const [y, m, d] = adIso.split("-").map(Number);
  const nd = new NepaliDate(new Date(y, m - 1, d, 12));
  return `${nd.getYear()}-${String(nd.getMonth() + 1).padStart(2, "0")}-${String(nd.getDate()).padStart(2, "0")}`;
}

async function main() {
  await ensureWal();
  await ensureBsCalendarLoaded();
  const before = {
    calendarYears: await prisma.bsCalendarYear.count(),
    audits: await prisma.auditLog.count(),
  };
  const admin = await prisma.user.findFirst({ where: { role: "ADMIN" } });
  if (!admin) throw new Error("No admin user found. Run the seed first.");

  const original2083 = await prisma.bsCalendarYear.findUnique({ where: { yearBs: 2083 } });
  const testStart = new Date();
  const addedYears: number[] = [];

  try {
    section("Bundled calendar and database seed");
    const snap = getBsCalendarSnapshot();
    check("bundled calendar covers BS 2000 to 2090 or later", snap.minYear === 2000 && snap.maxYear >= 2090, `${snap.minYear}-${snap.maxYear}`);
    check("database is seeded with at least the bundled 91 years", before.calendarYears >= 91, `count ${before.calendarYears}`);
    const row2083 = await prisma.bsCalendarYear.findUnique({ where: { yearBs: 2083 } });
    check(
      "database row 2083 has 12 month days and start date",
      !!row2083 && JSON.parse(row2083.monthsJson).length === 12 && formatAdDate(row2083.startAdDate) === "2026-04-14",
      row2083 ? `${row2083.monthsJson} ${row2083.startAdDate.toISOString()}` : "missing",
    );
    check("AD 2026-12-29 -> BS 2083-09-14", adToBs(parseAdDate("2026-12-29")) === "2083-09-14", adToBs(parseAdDate("2026-12-29")));
    check("BS 2083-04-01 -> AD 2026-07-17", formatAdDate(bsToAd("2083-04-01")) === "2026-07-17", formatAdDate(bsToAd("2083-04-01")));
    check("BS 2090-12-30 is valid", isValidBsDate("2090-12-30"));
    check("BS 2083-04-32 is invalid", !isValidBsDate("2083-04-32"));
    check("BS 2083-13-01 is invalid", !isValidBsDate("2083-13-01"));

    section("Parity with nepali-date-converter (BS 2000-2090)");
    {
      let days = 0;
      let mismatches = 0;
      let firstBad = "";
      for (const year of snap.years) {
        if (year.year > 2090) continue;
        for (let month = 1; month <= 12; month++) {
          const monthDays = year.months[month - 1];
          for (let day = 1; day <= monthDays; day++) {
            const bs = `${year.year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
            const ad = formatAdDate(bsToAd(bs));
            const engine = adToBs(parseAdDate(ad));
            const pkg = packageBs(ad);
            if (engine !== bs || pkg !== bs || formatAdDate(bsToAd(engine)) !== ad) {
              mismatches++;
              if (!firstBad) firstBad = `${bs} ad=${ad} engine=${engine} pkg=${pkg}`;
            }
            days++;
          }
        }
      }
      check("every BS day converts the same as the package", mismatches === 0, `${days} days checked, ${mismatches} mismatches${firstBad ? ` (${firstBad})` : ""}`);
    }

    section("Out-of-range messages");
    const nextYear = snap.nextYear;
    const nextStart = snap.nextStartAd;
    const beforeRangeMsg = throws(() => adToBs(parseAdDate("1943-04-13")));
    check("AD before BS 2000 gives a clear message", beforeRangeMsg.includes("before the start of the BS calendar"), beforeRangeMsg);
    const afterRangeMsg = throws(() => adToBs(parseAdDate(nextStart)));
    check(
      `AD ${nextStart} past the calendar gives a clear message`,
      afterRangeMsg.includes("past the end of the BS calendar") && afterRangeMsg.includes(`Add BS ${nextYear}`) && afterRangeMsg.includes("Settings → BS Calendar"),
      afterRangeMsg,
    );
    const missingYearMsg = throws(() => bsToAd(`${nextYear}-01-01`));
    check(
      `BS ${nextYear} before it is added gives a clear message`,
      missingYearMsg.includes(`BS ${nextYear} is not in the BS calendar`) && missingYearMsg.includes("Settings → BS Calendar"),
      missingYearMsg,
    );
    check(`isValidBsDate(BS ${nextYear}-01-01) is false before adding`, !isValidBsDate(`${nextYear}-01-01`));

    section("Input validation");
    const testMonths = [30, 32, 31, 32, 31, 30, 30, 30, 29, 30, 30, 30]; // 365 days
    check("test months add up to 365", testMonths.reduce((a, b) => a + b, 0) === 365);
    const goodDraft = { year: nextYear, startAd: nextStart, months: testMonths };
    check("valid draft normalizes", normalizeDraft(goodDraft).startAd === nextStart);
    check("month day 33 is rejected", throws(() => normalizeDraft({ ...goodDraft, months: [33, ...testMonths.slice(1)] })).includes("Baisakh days must be a whole number from 29 to 32"));
    check("month day 28 is rejected", throws(() => normalizeDraft({ ...goodDraft, months: [...testMonths.slice(0, 11), 28] })).includes("Chaitra days must be a whole number from 29 to 32"));
    check("11 months is rejected", throws(() => normalizeDraft({ ...goodDraft, months: testMonths.slice(0, 11) })).includes("enter 12 month day counts"));
    check("total 364 is rejected", throws(() => normalizeDraft({ ...goodDraft, months: [...testMonths.slice(0, 11), 29] })).includes("must have 365 or 366 days"));
    check("missing start date is rejected for a manual row", throws(() => normalizeDraft({ ...goodDraft, startAd: "" })).includes("Baisakh 1 AD date is required"));
    check("invalid start date is rejected", throws(() => normalizeDraft({ ...goodDraft, startAd: "2034-02-31" })).includes("Baisakh 1 AD date is not valid"));
    check("year 1999 is rejected", throws(() => normalizeDraft({ ...goodDraft, year: 1999 })).includes("BS year must be a whole number"));
    const skipPlan = planCalendarYears([{ year: 2083, startAd: "2026-04-14", months: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30] }]);
    check("existing year 2083 is skipped as already present", skipPlan.drafts.length === 0 && skipPlan.skippedYears[0] === 2083);
    check("wrong next year is rejected", throws(() => planCalendarYears([{ ...goodDraft, year: nextYear + 1 }])).includes(`The next year to add is BS ${nextYear}`));
    check("wrong start date is rejected", throws(() => planCalendarYears([{ ...goodDraft, startAd: "2034-04-15" }])).includes(`BS ${nextYear} must start on ${nextStart}`));
    check("duplicate years in the input are rejected", throws(() => planCalendarYears([goodDraft, goodDraft])).includes(`BS ${nextYear} appears twice`));

    section("Import file parsing (no save yet)");
    const csv = [
      "BS Year,Baisakh,Jestha,Asar,Shrawan,Bhadra,Aswin,Kartik,Mangsir,Poush,Magh,Falgun,Chaitra,Start AD",
      "2083,31,31,32,31,31,31,30,29,30,29,30,30,2026-04-14",
      `${nextYear},30,32,31,32,31,30,30,30,29,30,30,30,`,
      `${nextYear + 1},30,32,31,32,31,30,30,30,29,30,30,30,`,
    ].join("\r\n");
    const csvEntries = parseCalendarCsv(csv);
    check("CSV rows parse year and 12 months", csvEntries.length === 3 && (csvEntries[0] as { year: string }).year === "2083");
    const csvPreview = previewImportedCalendar(csv, "bs-calendar.csv");
    check("CSV preview skips existing 2083", csvPreview.skippedYears.join(",") === "2083");
    check(
      "CSV preview derives missing start dates in order",
      csvPreview.drafts.length === 2 &&
        csvPreview.drafts[0].year === nextYear &&
        csvPreview.drafts[0].startAd === nextStart &&
        csvPreview.drafts[1].startAd === isoFromStoredAd(new Date(parseAdDate(nextStart).getTime() + 365 * BS_DAY_MS)),
      JSON.stringify(csvPreview.drafts),
    );
    const csvNoHeader = previewImportedCalendar(`${nextYear},30,32,31,32,31,30,30,30,29,30,30,30\n`, "rows.csv");
    check("CSV without a header row also parses", csvNoHeader.drafts.length === 1 && csvNoHeader.drafts[0].startAd === nextStart);
    check("CSV with a bad day count is rejected", throws(() => previewImportedCalendar(`${nextYear},30,32,31,32,31,30,30,30,29,30,30,33\n`, "bad.csv")).includes("Chaitra days"));
    check("CSV gap year is rejected", throws(() => previewImportedCalendar(`${nextYear + 1},30,32,31,32,31,30,30,30,29,30,30,30,${nextStart}\n`, "gap.csv")).includes(`The next year to add is BS ${nextYear}`));
    const jsonFile = JSON.stringify({ years: [goodDraft] });
    const jsonPreview = previewImportedCalendar(jsonFile, "bs-calendar.json");
    check("JSON import preview returns the same draft", jsonPreview.drafts.length === 1 && jsonPreview.drafts[0].year === nextYear);
    check("JSON import without start date is rejected", throws(() => previewImportedCalendar(JSON.stringify([{ year: nextYear, months: testMonths }]), "bad.json")).includes("Baisakh 1 AD date is required"));
    const feedEntries = parseCalendarFeedJson(JSON.stringify({ years: [goodDraft] }));
    check("online feed format parses to one entry", feedEntries.length === 1);
    check("empty online feed is accepted", parseCalendarFeedJson('{"years":[]}').length === 0);
    check("invalid feed JSON is rejected", throws(() => parseCalendarFeedJson("<html>not json</html>")).includes("not valid JSON"));
    check("feed without a years list is rejected", throws(() => parseCalendarFeedJson('{"rows":[1]}')).includes('"years" list'));
    const payload = parseDraftPayload(JSON.stringify(csvPreview.drafts));
    check("preview payload round-trips both years", payload.length === 2 && payload[1].startAd === csvPreview.drafts[1].startAd);
    check("broken preview payload is rejected", throws(() => parseDraftPayload("not-json")).includes("preview data is not valid"));

    section("Manual add and save flow");
    const duplicateMsg = await throwsAsync(() =>
      prisma.$transaction((tx) =>
        addSingleBsYear(tx, {
          draft: { year: 2083, startAd: "2026-04-14", months: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30] },
          source: "manual",
          userId: admin.id,
        }),
      ),
    );
    check("existing year 2083 is rejected as already in the calendar", duplicateMsg.includes("already in the calendar"), duplicateMsg);

    const saved = await prisma.$transaction((tx) =>
      addSingleBsYear(tx, { draft: goodDraft, source: "manual", userId: admin.id }),
    );
    addedYears.push(saved);
    await refreshBsCalendarCache();
    check(`BS ${nextYear} saved and returned`, saved === nextYear);
    check(
      `BS ${nextYear}-01-01 converts to AD ${nextStart}`,
      formatAdDate(bsToAd(`${nextYear}-01-01`)) === nextStart,
      formatAdDate(bsToAd(`${nextYear}-01-01`)),
    );
    check(
      `AD ${nextStart} converts to BS ${nextYear}-01-01`,
      adToBs(parseAdDate(nextStart)) === `${nextYear}-01-01`,
      adToBs(parseAdDate(nextStart)),
    );
    check(`BS ${nextYear}-12-30 is valid`, isValidBsDate(`${nextYear}-12-30`));
    check(`BS ${nextYear}-01-01 is now in range`, isValidBsDate(`${nextYear}-01-01`));
    const midAd = formatAdDate(new Date(parseAdDate(nextStart).getTime() + 40 * BS_DAY_MS));
    check("a date inside the new year converts AD -> BS", adToBs(parseAdDate(midAd)) === `${nextYear}-02-11`, adToBs(parseAdDate(midAd)));
    check("fiscal year of Shrawan 1 in the new year is correct", bsFiscalYear({ year: nextYear, month: 4, day: 1 }) === `${nextYear}/${String((nextYear + 1) % 100).padStart(2, "0")}`);
    const manualAudit = await prisma.auditLog.findFirst({ where: { action: "BS_CALENDAR_YEAR_ADD", entityId: String(nextYear) }, orderBy: { createdAt: "desc" } });
    check(
      "manual add wrote an audit row",
      !!manualAudit && (manualAudit.details ?? "").includes(`BS ${nextYear}`) && (manualAudit.details ?? "").includes("source manual"),
      manualAudit?.details ?? "missing",
    );

    section("Online apply flow (next year after the manual one)");
    const secondYear = nextYear + 1;
    const secondStart = isoFromStoredAd(new Date(parseAdDate(nextStart).getTime() + 365 * BS_DAY_MS));
    const secondDraft: BsYearDraft = { year: secondYear, startAd: secondStart, months: testMonths };
    const onlineResult = await prisma.$transaction((tx) =>
      applyBsCalendarDrafts(tx, { drafts: [secondDraft], source: "online", userId: admin.id }),
    );
    addedYears.push(secondYear);
    await refreshBsCalendarCache();
    check(`second year BS ${secondYear} saved from the online source`, onlineResult.addedYears.join(",") === String(secondYear));
    check(
      `BS ${secondYear}-01-01 converts to AD ${secondStart}`,
      adToBs(parseAdDate(secondStart)) === `${secondYear}-01-01`,
      adToBs(parseAdDate(secondStart)),
    );
    const onlineAudit = await prisma.auditLog.findFirst({ where: { action: "BS_CALENDAR_YEAR_ADD", entityId: String(secondYear) }, orderBy: { createdAt: "desc" } });
    check("online apply wrote an audit row with source online", !!onlineAudit && (onlineAudit.details ?? "").includes("source online"), onlineAudit?.details ?? "missing");
    const reapply = await prisma.$transaction((tx) =>
      applyBsCalendarDrafts(tx, { drafts: [secondDraft], source: "online", userId: admin.id }),
    );
    check("re-applying an existing year adds nothing", reapply.addedYears.length === 0 && reapply.skippedYears.join(",") === String(secondYear));

    section("Edit existing years");
    {
      // Same-length month fix on the added year BS 2091.
      const fixedMonths = [31, 31, 31, 32, 31, 30, 30, 30, 29, 30, 30, 30]; // 365
      check("edited month array adds up to 365", fixedMonths.reduce((a, b) => a + b, 0) === 365);
      const edited = await prisma.$transaction((tx) =>
        editBsCalendarYear(tx, {
          draft: { year: nextYear, startAd: nextStart, months: fixedMonths },
          userId: admin.id,
        }),
      );
      await refreshBsCalendarCache();
      const entry = getBsCalendarSnapshot().byYear.get(nextYear);
      check(
        `BS ${nextYear} month days saved and marked edited`,
        edited === nextYear &&
          !!entry &&
          entry.months.join(",") === fixedMonths.join(",") &&
          entry.source === "edited",
        entry ? `${entry.months.join(",")} ${entry.source}` : "missing",
      );
      check(
        "later year keeps its start date after the edit",
        formatAdDate(bsToAd(`${secondYear}-01-01`)) === secondStart,
        formatAdDate(bsToAd(`${secondYear}-01-01`)),
      );
      check(
        `BS ${nextYear}-01-31 is now valid (Baisakh 31 days)`,
        isValidBsDate(`${nextYear}-01-31`) &&
          formatAdDate(bsToAd(`${nextYear}-01-31`)) ===
            isoFromStoredAd(new Date(parseAdDate(nextStart).getTime() + 30 * BS_DAY_MS)),
        formatAdDate(bsToAd(`${nextYear}-01-31`)),
      );
      const editAudit = await prisma.auditLog.findFirst({
        where: { action: "BS_CALENDAR_YEAR_EDIT", entityId: String(nextYear) },
        orderBy: { createdAt: "desc" },
      });
      check(
        "edit wrote an audit row with the old values",
        !!editAudit && (editAudit.details ?? "").includes("edited") && (editAudit.details ?? "").includes("was 365 days"),
        editAudit?.details ?? "missing",
      );

      // The last year can change its total length (365 -> 366).
      const longerMonths = [...testMonths];
      longerMonths[11] = 31;
      check("longer month array adds up to 366", longerMonths.reduce((a, b) => a + b, 0) === 366);
      await prisma.$transaction((tx) =>
        editBsCalendarYear(tx, {
          draft: { year: secondYear, startAd: secondStart, months: longerMonths },
          userId: admin.id,
        }),
      );
      await refreshBsCalendarCache();
      check(
        `last year BS ${secondYear} can change to 366 days`,
        isValidBsDate(`${secondYear}-12-31`) &&
          formatAdDate(bsToAd(`${secondYear}-12-31`)) ===
            isoFromStoredAd(new Date(parseAdDate(secondStart).getTime() + 365 * BS_DAY_MS)),
        formatAdDate(bsToAd(`${secondYear}-12-31`)),
      );

      // Bundled year month fix (same total) overrides the baseline via a database row.
      const months2083 = getBsCalendarSnapshot().byYear.get(2083)!.months;
      const fixed2083 = [...months2083];
      fixed2083[0] -= 1;
      fixed2083[1] += 1;
      check("bundled 2083 fix keeps the 365-day total", fixed2083.reduce((a, b) => a + b, 0) === 365);
      await prisma.$transaction((tx) =>
        editBsCalendarYear(tx, {
          draft: { year: 2083, startAd: "2026-04-14", months: fixed2083 },
          userId: admin.id,
        }),
      );
      await refreshBsCalendarCache();
      const entry2083 = getBsCalendarSnapshot().byYear.get(2083);
      check(
        "bundled year 2083 edit overrides the baseline",
        !!entry2083 &&
          entry2083.months.join(",") === fixed2083.join(",") &&
          entry2083.source === "edited",
        entry2083 ? `${entry2083.months.join(",")} ${entry2083.source}` : "missing",
      );
      check(
        "bundled year edit keeps later years and calendar dates stable",
        formatAdDate(bsToAd("2084-01-01")) === "2027-04-14" &&
          adToBs(parseAdDate("2026-12-29")) === "2083-09-14",
        `${formatAdDate(bsToAd("2084-01-01"))} ${adToBs(parseAdDate("2026-12-29"))}`,
      );
      const jestha1Ad = new Date(bsToAd("2083-01-01").getTime() + 30 * BS_DAY_MS);
      check(
        "bundled year edit changes the month boundary (Baisakh now 30 days)",
        adToBs(jestha1Ad) === "2083-02-01" && isValidBsDate("2083-02-32"),
        `${adToBs(jestha1Ad)} ${formatAdDate(jestha1Ad)}`,
      );

      const laterYearMsg = await throwsAsync(() =>
        prisma.$transaction((tx) =>
          editBsCalendarYear(tx, {
            draft: {
              year: 2083,
              startAd: "2026-04-14",
              months: [...fixed2083.slice(0, 11), fixed2083[11] + 1],
            },
            userId: admin.id,
          }),
        ),
      );
      check(
        "changing a year length before later years is rejected",
        laterYearMsg.includes("has later years") && laterYearMsg.includes("must add up to 365"),
        laterYearMsg,
      );
      const wrongStartMsg = await throwsAsync(() =>
        prisma.$transaction((tx) =>
          editBsCalendarYear(tx, {
            draft: {
              year: nextYear,
              startAd: isoFromStoredAd(new Date(parseAdDate(nextStart).getTime() + BS_DAY_MS)),
              months: fixedMonths,
            },
            userId: admin.id,
          }),
        ),
      );
      check(
        "edit with a wrong start date is rejected",
        wrongStartMsg.includes(`BS ${nextYear} must start on ${nextStart}`),
        wrongStartMsg,
      );
      const unknownYearMsg = await throwsAsync(() =>
        prisma.$transaction((tx) =>
          editBsCalendarYear(tx, {
            draft: { year: 2200, startAd: "2143-04-14", months: testMonths },
            userId: admin.id,
          }),
        ),
      );
      check(
        "editing a year that is not in the calendar is rejected",
        unknownYearMsg.includes("BS 2200 is not in the BS calendar"),
        unknownYearMsg,
      );
    }

    section("Redirect helper");
    check("cleanYearList reads added years", cleanYearList("2091, 2092,bad").join(",") === "2091,2092");
    check("formatYearList formats years", formatYearList(["2091", "2092"]) === "BS 2091, BS 2092");
  } finally {
    if (original2083) {
      await prisma.bsCalendarYear.update({
        where: { yearBs: 2083 },
        data: {
          startAdDate: original2083.startAdDate,
          monthsJson: original2083.monthsJson,
          source: original2083.source,
        },
      });
    }
    if (addedYears.length > 0) {
      await prisma.bsCalendarYear.deleteMany({ where: { yearBs: { in: addedYears } } });
    }
    await prisma.auditLog.deleteMany({
      where: {
        action: { in: ["BS_CALENDAR_YEAR_ADD", "BS_CALENDAR_YEAR_EDIT"] },
        OR: [
          ...(addedYears.length > 0 ? [{ entityId: { in: addedYears.map(String) } }] : []),
          { entityId: "2083", createdAt: { gte: testStart } },
        ],
      },
    });
    await refreshBsCalendarCache();
  }

  section("Cleanup checks");
  const after = {
    calendarYears: await prisma.bsCalendarYear.count(),
    audits: await prisma.auditLog.count(),
  };
  check("database is back at baseline after cleanup", JSON.stringify(after) === JSON.stringify(before), JSON.stringify(after));
  const snapAfter = getBsCalendarSnapshot();
  check("calendar range is back to the baseline", snapAfter.maxYear === 2090, String(snapAfter.maxYear));
  check("BS 2091 is rejected again after cleanup", !isValidBsDate("2091-01-01"));
  const restored2083 = snapAfter.byYear.get(2083);
  check(
    "BS 2083 is back to its bundled month days",
    !!restored2083 &&
      JSON.stringify(restored2083.months) === JSON.stringify(JSON.parse(original2083?.monthsJson ?? "[]")) &&
      restored2083.source === "seed",
    restored2083 ? `${restored2083.months.join(",")} ${restored2083.source}` : "missing",
  );

  console.log(`\n${passed} checks passed, ${failures.length} failed.`);
  if (failures.length > 0) {
    console.error("Failures:");
    for (const f of failures) console.error(`  - ${f}`);
    process.exitCode = 1;
  }
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  process.exitCode = 1;
  await prisma.$disconnect();
});
