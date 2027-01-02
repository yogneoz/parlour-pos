// Focused checks for user-created fiscal years: standard date validation, voucher links,
// row-based filters/periods and the no-fiscal-year state. Runs in one rolled-back transaction.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { prisma, ensureWal } from "../src/lib/db";
import { bsMonthRange, bsToAd, nepalToday } from "../src/lib/dates";
import { CODES } from "../src/lib/coa";
import { accountIdByCode, postVoucher } from "../src/lib/accounting/post";
import {
  createFiscalYear,
  deleteFiscalYear,
  normalizeFiscalYearName,
  standardFiscalYearDates,
  updateFiscalYear,
} from "../src/lib/fiscal-year-service";
import { fiscalYearDateRange } from "../src/lib/fiscal-year";
import { parseRegisterDateFilter } from "../src/lib/register-filters";
import { resolvePeriod } from "../src/lib/reports/period";
import { resetDemoData, seedDemoData } from "../src/lib/demo-data";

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

async function rejects(fn: () => Promise<unknown>, contains?: string): Promise<boolean> {
  try {
    await fn();
    return false;
  } catch (err) {
    if (!contains) return true;
    return err instanceof Error && err.message.includes(contains);
  }
}

class Rollback extends Error {}

async function main() {
  await ensureWal();
  const admin = await prisma.user.findFirstOrThrow({
    where: { role: "ADMIN", active: true },
    orderBy: { createdAt: "asc" },
  });

  const testName = "2089/90";
  const standard = standardFiscalYearDates(testName);
  const startBs = `${testName.slice(0, 4)}-04-01`;
  const expectedEnd = bsMonthRange("2090-03")?.endBs ?? "";

  console.log("Fiscal year name and standard dates");
  check("name accepts 2089/90", normalizeFiscalYearName(testName) === testName);
  check("name rejects 2089/91", normalizeFiscalYearName("2089/91") === null);
  check(
    "standard dates are Shrawan 1 to the last day of Asar",
    Boolean(standard) && standard!.startBsDate === startBs && standard!.endBsDate === expectedEnd,
    JSON.stringify(standard),
  );

  console.log("Create fiscal year validation");
  check(
    "rejects a start date that is not Shrawan 1",
    await rejects(
      () =>
        prisma.$transaction((tx) =>
          createFiscalYear(tx, {
            name: testName,
            startBsDate: "2089-04-02",
            endBsDate: expectedEnd,
            userId: admin.id,
          }),
        ),
      "Shrawan 1",
    ),
  );
  check(
    "rejects an end date that is not the last day of Asar",
    await rejects(
      () =>
        prisma.$transaction((tx) =>
          createFiscalYear(tx, {
            name: testName,
            startBsDate: startBs,
            endBsDate: "2090-03-01",
            userId: admin.id,
          }),
        ),
      "last day of Asar",
    ),
  );
  let rollbackError: unknown = null;
  try {
    await prisma.$transaction(
      async (tx) => {
        // Keep the test independent of existing years in the database.
        const prior = await tx.fiscalYear.findUnique({ where: { name: testName } });
        if (prior) {
          throw new Error(`Test fiscal year ${testName} already exists; choose another test year.`);
        }

        check(
          "rejects dates that do not match the named fiscal year",
          await rejects(
            () =>
              createFiscalYear(tx, {
                name: "2088/89",
                startBsDate: startBs,
                endBsDate: expectedEnd,
                userId: admin.id,
              }),
            "must run from Shrawan 1",
          ),
        );
        const editName = "2087/88";
        const editedName = "2088/89";
        const editStandard = standardFiscalYearDates(editName)!;
        const editedStandard = standardFiscalYearDates(editedName)!;
        if (
          (await tx.fiscalYear.findUnique({ where: { name: editName } })) ||
          (await tx.fiscalYear.findUnique({ where: { name: editedName } }))
        ) {
          throw new Error(`Test fiscal year ${editName}/${editedName} already exists; choose another test year.`);
        }
        const editable = await createFiscalYear(tx, {
          name: editName,
          startBsDate: editStandard.startBsDate,
          endBsDate: editStandard.endBsDate,
          userId: admin.id,
        });
        check(
          "edit rejects non-standard dates",
          await rejects(
            () =>
              updateFiscalYear(tx, {
                id: editable.id,
                name: editedName,
                startBsDate: "2088-04-02",
                endBsDate: editedStandard.endBsDate,
                userId: admin.id,
              }),
            "must run from Shrawan 1",
          ),
        );
        const updated = await updateFiscalYear(tx, {
          id: editable.id,
          name: editedName,
          startBsDate: editedStandard.startBsDate,
          endBsDate: editedStandard.endBsDate,
          userId: admin.id,
        });
        check(
          "edit empty fiscal year updates name, BS dates and AD dates",
          updated.name === editedName &&
            updated.startBsDate === editedStandard.startBsDate &&
            updated.endBsDate === editedStandard.endBsDate &&
            updated.startAdDate.getTime() === bsToAd(editedStandard.startBsDate).getTime() &&
            updated.endAdDate.getTime() === bsToAd(editedStandard.endBsDate).getTime(),
          JSON.stringify({ name: updated.name, start: updated.startBsDate, end: updated.endBsDate }),
        );
        check(
          "edit writes an audit row with old and new dates",
          Boolean(
            (await tx.auditLog.findFirst({
              where: { action: "FISCAL_YEAR_UPDATE", entityId: editable.id },
            }))?.details?.includes(`${editName} (`),
          ),
        );
        const deleted = await deleteFiscalYear(tx, {
          id: updated.id,
          userId: admin.id,
        });
        check(
          "delete empty fiscal year removes the row",
          deleted.name === editedName &&
            !(await tx.fiscalYear.findUnique({ where: { id: updated.id } })),
        );
        check(
          "delete writes an audit row",
          Boolean(
            await tx.auditLog.findFirst({
              where: { action: "FISCAL_YEAR_DELETE", entityId: updated.id },
            }),
          ),
        );

        const row = await createFiscalYear(tx, {
          name: testName,
          startBsDate: startBs,
          endBsDate: expectedEnd,
          userId: admin.id,
        });
        check(
          "creates a standard fiscal year row with row dates and AD dates",
          row.name === testName &&
            row.startBsDate === startBs &&
            row.endBsDate === expectedEnd &&
            row.startAdDate.getTime() === bsToAd(startBs).getTime() &&
            row.endAdDate.getTime() === bsToAd(expectedEnd).getTime() &&
            row.status === "OPEN" &&
            row.createdById === admin.id,
          JSON.stringify({
            name: row.name,
            start: row.startBsDate,
            end: row.endBsDate,
            status: row.status,
          }),
        );
        check(
          "rejects a duplicate fiscal year name",
          await rejects(
            () =>
              createFiscalYear(tx, {
                name: testName,
                startBsDate: startBs,
                endBsDate: expectedEnd,
                userId: admin.id,
              }),
            "already exists",
          ),
        );

        const range = fiscalYearDateRange(row);
        const today = nepalToday();
        const filter = parseRegisterDateFilter(
          {},
          { today, fiscalYear: row.name, fiscalYearRange: range },
        );
        check(
          "register filter default uses the FiscalYear row dates",
          filter.fiscalYear === row.name &&
            filter.fromBs === row.startBsDate &&
            filter.fromAd?.getTime() === row.startAdDate.getTime() &&
            filter.toBs === (today >= row.startAdDate && today <= row.endAdDate
              ? filter.toBs
              : row.endBsDate),
        );

        const period = resolvePeriod(
          {},
          { defaultFiscalYear: row.name, fiscalYearRanges: { [row.name]: range } },
        );
        check(
          "report period default uses the FiscalYear row name and dates",
          period.fiscalYear === row.name &&
            period.from.getTime() === row.startAdDate.getTime() &&
            period.to.getTime() === row.endAdDate.getTime(),
        );
        const monthPeriod = resolvePeriod(
          { bsMonth: "2089-04" },
          { defaultFiscalYear: row.name, fiscalYearRanges: { [row.name]: range } },
        );
        const quarterPeriod = resolvePeriod(
          { bsQuarter: "2089-Q2" },
          { defaultFiscalYear: row.name, fiscalYearRanges: { [row.name]: range } },
        );
        check(
          "report month and quarter periods pick the created FiscalYear name",
          monthPeriod.fiscalYear === row.name &&
            quarterPeriod.fiscalYear === row.name &&
            monthPeriod.fromBs === "2089-04-01" &&
            quarterPeriod.fromBs === "2089-07-01",
          `${monthPeriod.fiscalYear} / ${quarterPeriod.fiscalYear}`,
        );

        const pettyId = await accountIdByCode(tx, CODES.PETTY_CASH);
        const incomeId = await accountIdByCode(tx, CODES.OTHER_INCOME);
        const voucher = await postVoucher(tx, {
          type: "JOURNAL",
          adDate: bsToAd(startBs),
          narration: "Fiscal year relation check",
          createdById: admin.id,
          lines: [
            { accountId: pettyId, debitPaisa: 100, creditPaisa: 0 },
            { accountId: incomeId, debitPaisa: 0, creditPaisa: 100 },
          ],
        });
        check(
          "voucher links to the FiscalYear row and uses its name",
          voucher.fiscalYearId === row.id && voucher.bsFiscalYear === row.name,
          JSON.stringify({ fiscalYearId: voucher.fiscalYearId, bsFiscalYear: voucher.bsFiscalYear }),
        );

        check(
          "edit fiscal year with records is rejected",
          await rejects(
            () =>
              updateFiscalYear(tx, {
                id: row.id,
                name: testName,
                startBsDate: startBs,
                endBsDate: expectedEnd,
                userId: admin.id,
              }),
            "has records",
          ),
        );
        check(
          "delete fiscal year with records is rejected",
          await rejects(() => deleteFiscalYear(tx, { id: row.id, userId: admin.id }), "has records"),
        );
        check(
          "locked fiscal year row stays unchanged",
          (await tx.fiscalYear.findUnique({ where: { id: row.id } }))?.name === row.name,
        );

        await tx.fiscalYear.update({ where: { id: row.id }, data: { status: "CLOSED" } });
        check(
          "closed FiscalYear row rejects new postings",
          await rejects(
            () =>
              postVoucher(tx, {
                type: "JOURNAL",
                adDate: bsToAd(startBs),
                createdById: admin.id,
                lines: [
                  { accountId: pettyId, debitPaisa: 100, creditPaisa: 0 },
                  { accountId: incomeId, debitPaisa: 0, creditPaisa: 100 },
                ],
              }),
            "closed",
          ),
        );

        await tx.fiscalYear.update({ where: { id: row.id }, data: { status: "OPEN" } });
        await tx.voucherLine.deleteMany({ where: { voucherId: voucher.id } });
        await tx.voucher.deleteMany({ where: { id: voucher.id } });
        const closeOnly = await tx.fiscalYearClose.create({
          data: {
            fiscalYear: row.name,
            fiscalYearId: row.id,
            fromAd: row.startAdDate,
            toAd: row.endAdDate,
            fromBs: row.startBsDate,
            toBs: row.endBsDate,
            closedById: admin.id,
          },
        });
        check(
          "delete fiscal year with a year-end close is rejected",
          await rejects(
            () => deleteFiscalYear(tx, { id: row.id, userId: admin.id }),
            "year-end close",
          ),
        );
        await tx.fiscalYearClose.delete({ where: { id: closeOnly.id } });
        await tx.fiscalYearClose.updateMany({ data: { fiscalYearId: null } });
        await tx.voucher.updateMany({ data: { fiscalYearId: null } });
        await tx.fiscalYear.deleteMany();

        const noFyFilter = parseRegisterDateFilter({}, { today, fiscalYear: "" });
        check(
          "no FiscalYear: register filter falls back to all dates with no year",
          noFyFilter.mode === "all" && noFyFilter.fiscalYear === "",
        );
        const noFyPeriod = resolvePeriod({}, { defaultFiscalYear: "", fiscalYearRanges: {} });
        check(
          "no FiscalYear: report period falls back to All time",
          noFyPeriod.isAllTime && noFyPeriod.fiscalYear === "All time",
        );
        check(
          "no FiscalYear: posting a voucher is rejected with a clear message",
          await rejects(
            () =>
              postVoucher(tx, {
                type: "JOURNAL",
                adDate: today,
                createdById: admin.id,
                lines: [
                  { accountId: pettyId, debitPaisa: 100, creditPaisa: 0 },
                  { accountId: incomeId, debitPaisa: 0, creditPaisa: 100 },
                ],
              }),
            "No fiscal year",
          ),
        );

        const emptyCount =
          (await tx.item.count()) +
          (await tx.customer.count()) +
          (await tx.vendor.count()) +
          (await tx.staff.count()) +
          (await tx.purchase.count()) +
          (await tx.sale.count()) +
          (await tx.voucher.count());
        if (emptyCount === 0) {
          check(
            "no FiscalYear: demo seed is rejected before creating records",
            await rejects(() => seedDemoData(tx, { userId: admin.id }), "No fiscal year"),
          );
          check(
            "no FiscalYear: demo reset is rejected with a clear message",
            await rejects(() => resetDemoData(tx, { userId: admin.id }), "No fiscal year"),
          );
          check(
            "no FiscalYear: demo reset leaves no business records or fiscal years",
            (await tx.item.count()) === 0 &&
              (await tx.customer.count()) === 0 &&
              (await tx.vendor.count()) === 0 &&
              (await tx.purchase.count()) === 0 &&
              (await tx.sale.count()) === 0 &&
              (await tx.voucher.count()) === 0 &&
              (await tx.fiscalYear.count()) === 0,
          );
        }

        throw new Rollback();
      },
      { timeout: 60_000 },
    );
  } catch (err) {
    if (!(err instanceof Rollback)) rollbackError = err;
  }
  if (rollbackError) throw rollbackError;

  console.log(`\n${passed} checks passed, ${failures.length} failed.`);
  if (failures.length > 0) {
    for (const f of failures) console.error(` - ${f}`);
    process.exit(1);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
