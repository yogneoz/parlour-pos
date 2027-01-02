// Verification for the dual-date write guard, the BS snapshot columns added for
// expiry dates, fiscal year closes, VAT filing and item price history, and the backfill.
// The write-path checks run in one transaction that is rolled back, so no data is left behind.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { prisma, ensureWal } from "../src/lib/db";
import {
  adToBs,
  dualDate,
  dualDateFromBs,
  fiscalYearRange,
  isDualDatePairValid,
  nepalToday,
  optionalDualDate,
  parseAdDate,
  requireDualDate,
} from "../src/lib/dates";
import { ensureBsCalendarLoaded } from "../src/lib/bs-calendar-server";
import { createPurchase } from "../src/lib/purchases-service";
import { createBatch } from "../src/lib/batches";
import { closeFiscalYear } from "../src/lib/accounting/fiscal-year";
import { createFiscalYear } from "../src/lib/fiscal-year-service";
import { previousBsMonthKey, saveVatReturn } from "../src/lib/vat-return-service";
import { recordItemPriceChange } from "../src/lib/item-price-history";
import { backfillDualDates } from "../src/lib/dual-date-backfill";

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

function section(title: string) {
  console.log(`\n${title}`);
}

function thrown(fn: () => unknown): string {
  try {
    fn();
    return "";
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

async function thrownAsync(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
    return "";
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

async function count(sql: string): Promise<number> {
  const rows = await prisma.$queryRawUnsafe<Array<{ c: number | bigint }>>(sql);
  return Number(rows[0]?.c ?? 0);
}

const ISO_BS = "[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]";
const ISO_FY = "[0-9][0-9][0-9][0-9]/[0-9][0-9]";

class Rollback extends Error {}

async function main() {
  await ensureWal();
  await ensureBsCalendarLoaded();

  section("Write guard helpers");
  {
    const ad = parseAdDate("2026-12-29");
    const dual = requireDualDate(ad);
    check("requireDualDate returns a 10-character BS date", /^\d{4}-\d{2}-\d{2}$/.test(dual.bsDate), dual.bsDate);
    check("requireDualDate returns a BS fiscal year", /^\d{4}\/\d{2}$/.test(dual.bsFiscalYear), dual.bsFiscalYear);
    check("requireDualDate matches dualDate", dual.bsDate === dualDate(ad).bsDate && dual.bsFiscalYear === dualDate(ad).bsFiscalYear);
    const roundTrip = dualDateFromBs(dual.bsDate);
    check(
      "BS date round-trips to the stored AD date",
      roundTrip.bsDate === dual.bsDate && roundTrip.adDate.getTime() === ad.getTime(),
    );
    check("requireDualDate rejects an invalid date", thrown(() => requireDualDate(new Date("not a date"))).includes("not a valid date"));
    check(
      "requireDualDate rejects a date past the BS calendar",
      thrown(() => requireDualDate(parseAdDate("2035-01-01"), "Expiry date")).includes("past the end of the BS calendar"),
    );
    check("requireDualDate uses the field label in the error", thrown(() => requireDualDate(new Date("not a date"), "Expiry date")).startsWith("Expiry date"));

    const empty = optionalDualDate(null);
    check("optionalDualDate(null) returns null for both fields", empty.adDate === null && empty.bsDate === null);
    const blank = optionalDualDate(undefined);
    check("optionalDualDate(undefined) returns null for both fields", blank.adDate === null && blank.bsDate === null);
    const pair = optionalDualDate(ad, "Expiry date");
    check("optionalDualDate keeps the AD date and adds its BS snapshot", pair.adDate?.getTime() === dual.adDate.getTime() && pair.bsDate === dual.bsDate);
    check(
      "optionalDualDate rejects a date past the BS calendar",
      thrown(() => optionalDualDate(parseAdDate("2035-01-01"), "Expiry date")).includes("past the end of the BS calendar"),
    );

    check("isDualDatePairValid accepts a matching pair", isDualDatePairValid(ad, dual.bsDate));
    check("isDualDatePairValid accepts null / null", isDualDatePairValid(null, null));
    check("isDualDatePairValid rejects a missing BS snapshot", !isDualDatePairValid(ad, null));
    check("isDualDatePairValid rejects a wrong BS snapshot", !isDualDatePairValid(ad, "2083-01-01"));
    check("isDualDatePairValid rejects a BS snapshot without an AD date", !isDualDatePairValid(null, dual.bsDate));
  }

  section("Schema and stored rows");
  {
    const expectedColumns: Array<[string, string]> = [
      ["PurchaseLine", "expiryBsDate"],
      ["ItemBatch", "expiryBsDate"],
      ["FiscalYearClose", "fromBs"],
      ["FiscalYearClose", "toBs"],
      ["FiscalYearClose", "closedBsDate"],
      ["VatReturn", "filedOnBsDate"],
      ["ItemPriceHistory", "changedBsDate"],
    ];
    let missingColumns = 0;
    for (const [table, column] of expectedColumns) {
      missingColumns += await count(`SELECT COUNT(*) AS c FROM pragma_table_info('${table}') WHERE name = '${column}'`) === 1 ? 0 : 1;
    }
    check("migration adds all BS snapshot columns", missingColumns === 0, `${missingColumns} missing`);

    const requiredDual = [
      "Voucher",
      "TillSession",
      "TillMovement",
      "Sale",
      "DueReceipt",
      "Purchase",
      "VendorPayment",
      "StockAdjustment",
      "SalesReturn",
      "PurchaseReturn",
      "WalletTransaction",
      "Appointment",
      "Stocktake",
      "PaymentSettlement",
      "StaffAdvance",
      "StaffAdvanceRepayment",
      "StaffPayment",
      "PayrollRun",
      "Enrollment",
      "StudentFeeReceipt",
      "FeeAdjustment",
    ];
    let badRequired = 0;
    for (const table of requiredDual) {
      badRequired += await count(
        `SELECT COUNT(*) AS c FROM "${table}" WHERE bsDate IS NULL OR bsDate NOT GLOB '${ISO_BS}' OR bsFiscalYear IS NULL OR bsFiscalYear NOT GLOB '${ISO_FY}'`,
      );
    }
    check("all required business-date tables store a valid BS date and fiscal year", badRequired === 0, `${badRequired} bad rows`);

    const optionalPairs: Array<[string, string, string]> = [
      ["Sale", "dueDate", "dueBsDate"],
      ["Purchase", "dueDate", "dueBsDate"],
      ["Staff", "joinAdDate", "joinBsDate"],
      ["Batch", "startAdDate", "startBsDate"],
      ["Batch", "endAdDate", "endBsDate"],
      ["Student", "admissionAdDate", "admissionBsDate"],
      ["Enrollment", "dueAdDate", "dueBsDate"],
      ["StaffSalaryRevision", "effectiveFromAd", "effectiveFromBs"],
      ["PurchaseLine", "expiryDate", "expiryBsDate"],
      ["ItemBatch", "expiryDate", "expiryBsDate"],
      ["VatReturn", "filedOnAd", "filedOnBsDate"],
    ];
    let badOptional = 0;
    for (const [table, adColumn, bsColumn] of optionalPairs) {
      badOptional += await count(
        `SELECT COUNT(*) AS c FROM "${table}" WHERE (${adColumn} IS NULL AND ${bsColumn} IS NOT NULL) OR (${adColumn} IS NOT NULL AND (${bsColumn} IS NULL OR ${bsColumn} NOT GLOB '${ISO_BS}'))`,
      );
    }
    check("all optional business dates have a matching BS snapshot", badOptional === 0, `${badOptional} bad rows`);

    const badCloses = await count(
      `SELECT COUNT(*) AS c FROM "FiscalYearClose" WHERE fromBs NOT GLOB '${ISO_BS}' OR toBs NOT GLOB '${ISO_BS}' OR closedBsDate NOT GLOB '${ISO_BS}'`,
    );
    check("fiscal year closes store BS start, end and close dates", badCloses === 0, `${badCloses} bad rows`);
    const badPrice = await count(`SELECT COUNT(*) AS c FROM "ItemPriceHistory" WHERE changedBsDate NOT GLOB '${ISO_BS}'`);
    check("price history rows store a BS change date", badPrice === 0, `${badPrice} bad rows`);
    const badVatFy = await count(`SELECT COUNT(*) AS c FROM "VatReturn" WHERE bsFiscalYear IS NULL OR bsFiscalYear NOT GLOB '${ISO_FY}'`);
    check("VAT returns store a BS fiscal year", badVatFy === 0, `${badVatFy} bad rows`);

    const [lineRows, batchRows, closeRows, vatRows, priceRows] = await Promise.all([
      prisma.purchaseLine.findMany({ where: { expiryDate: { not: null } }, select: { expiryDate: true, expiryBsDate: true } }),
      prisma.itemBatch.findMany({ where: { expiryDate: { not: null } }, select: { expiryDate: true, expiryBsDate: true } }),
      prisma.fiscalYearClose.findMany({ select: { fromAd: true, fromBs: true, toAd: true, toBs: true, closedAt: true, closedBsDate: true } }),
      prisma.vatReturn.findMany({ where: { filedOnAd: { not: null } }, select: { filedOnAd: true, filedOnBsDate: true } }),
      prisma.itemPriceHistory.findMany({ select: { changedAt: true, changedBsDate: true } }),
    ]);
    check("stored purchase line expiry snapshots match the calendar", lineRows.every((r) => isDualDatePairValid(r.expiryDate, r.expiryBsDate)));
    check("stored batch expiry snapshots match the calendar", batchRows.every((r) => isDualDatePairValid(r.expiryDate, r.expiryBsDate)));
    check(
      "stored fiscal year close snapshots match the calendar",
      closeRows.every(
        (r) =>
          isDualDatePairValid(r.fromAd, r.fromBs) &&
          isDualDatePairValid(r.toAd, r.toBs) &&
          isDualDatePairValid(r.closedAt, r.closedBsDate),
      ),
    );
    check("stored VAT filing snapshots match the calendar", vatRows.every((r) => isDualDatePairValid(r.filedOnAd, r.filedOnBsDate)));
    check("stored price history snapshots match the calendar", priceRows.every((r) => isDualDatePairValid(r.changedAt, r.changedBsDate)));
  }

  section("Write paths (rolled back)");
  const before = {
    purchases: await prisma.purchase.count(),
    purchaseLines: await prisma.purchaseLine.count(),
    batches: await prisma.itemBatch.count(),
    vouchers: await prisma.voucher.count(),
    closes: await prisma.fiscalYearClose.count(),
    vatReturns: await prisma.vatReturn.count(),
    priceHistory: await prisma.itemPriceHistory.count(),
    vendors: await prisma.vendor.count(),
    items: await prisma.item.count(),
    audits: await prisma.auditLog.count(),
  };

  try {
    await prisma.$transaction(async (tx) => {
      const admin = await tx.user.findUniqueOrThrow({ where: { username: "admin" } });
      const vendor = await tx.vendor.create({ data: { name: "Dual Date Vendor" } });
      const product = await tx.item.create({
        data: {
          kind: "RETAIL_PRODUCT",
          name: "Dual Date Product",
          unit: "pcs",
          salePricePaisa: 10000,
          purchasePricePaisa: 10000,
        },
      });

      // Purchase line and batch expiry snapshots.
      const expiryAd = parseAdDate("2026-12-31");
      const expiryBs = dualDate(expiryAd).bsDate;
      const { purchase } = await createPurchase(tx, {
        vendorId: vendor.id,
        paymentMode: "CREDIT",
        lines: [
          {
            itemId: product.id,
            qtyMilli: 2000,
            unitCostPaisa: 10000,
            batchNo: "DD-1",
            expiryDate: "2026-12-31",
          },
        ],
        userId: admin.id,
      });
      const line = purchase.lines[0];
      check("purchase line stores AD and BS expiry dates", line.expiryDate?.getTime() === expiryAd.getTime() && line.expiryBsDate === expiryBs, `${line.expiryBsDate}`);
      check("purchase line expiry pair matches the calendar", isDualDatePairValid(line.expiryDate, line.expiryBsDate));
      const batchFromPurchase = await tx.itemBatch.findFirstOrThrow({ where: { itemId: product.id, batchNo: "DD-1" } });
      check(
        "batch created from a purchase stores the same BS expiry snapshot",
        batchFromPurchase.expiryBsDate === expiryBs && isDualDatePairValid(batchFromPurchase.expiryDate, batchFromPurchase.expiryBsDate),
        `${batchFromPurchase.expiryBsDate}`,
      );
      const purchaseOut = await thrownAsync(() =>
        createPurchase(tx, {
          vendorId: vendor.id,
          paymentMode: "CREDIT",
          lines: [{ itemId: product.id, qtyMilli: 1000, unitCostPaisa: 10000, expiryDate: "2035-01-01" }],
          userId: admin.id,
        }),
      );
      check("purchase with an out-of-calendar expiry date is rejected", purchaseOut.includes("past the end of the BS calendar"), purchaseOut);

      // Manual batch path.
      const manual = await createBatch(tx, {
        itemId: product.id,
        batchNo: "DD-MAN",
        expiryDate: expiryAd,
        qtyMilli: 500,
        userId: admin.id,
      });
      check("manual batch stores the BS expiry snapshot", manual?.expiryBsDate === expiryBs && isDualDatePairValid(manual?.expiryDate, manual?.expiryBsDate));
      const bare = await createBatch(tx, { itemId: product.id, batchNo: "DD-BARE", qtyMilli: 100, userId: admin.id });
      check("batch without expiry stores no BS expiry", bare !== null && bare.expiryDate === null && bare.expiryBsDate === null);
      const batchOut = await thrownAsync(() =>
        createBatch(tx, {
          itemId: product.id,
          batchNo: "DD-OUT",
          expiryDate: parseAdDate("2035-01-01"),
          qtyMilli: 100,
          userId: admin.id,
        }),
      );
      check("manual batch with an out-of-calendar expiry date is rejected", batchOut.includes("past the end of the BS calendar"), batchOut);

      // Remove the manual test batches (they have no stock movement) so the close gate
      // sees a consistent database.
      await tx.itemBatch.deleteMany({
        where: { itemId: product.id, batchNo: { in: ["DD-MAN", "DD-BARE"] } },
      });

      // Fiscal year close snapshots.
      const range = fiscalYearRange("2082/83");
      await createFiscalYear(tx, {
        name: "2082/83",
        startBsDate: range.startBs,
        endBsDate: range.endBs,
        userId: admin.id,
      });
      const closed = await closeFiscalYear(tx, { fiscalYear: "2082/83", userId: admin.id });
      check(
        "fiscal year close stores BS start and end dates",
        closed.close.fromBs === range.startBs && closed.close.toBs === range.endBs,
        `${closed.close.fromBs} .. ${closed.close.toBs}`,
      );
      check(
        "fiscal year close stores the BS close date snapshot",
        closed.close.closedBsDate === dualDate(closed.close.closedAt).bsDate && isDualDatePairValid(closed.close.closedAt, closed.close.closedBsDate),
        closed.close.closedBsDate,
      );

      // VAT filing snapshot. VAT Returns is available only for VAT billing.
      await tx.companyProfile.update({
        where: { id: 1 },
        data: { billingType: "VAT", vatEnabled: true, vatNo: "VAT-DD-1" },
      });
      const todayKey = adToBs(nepalToday()).slice(0, 7);
      const filedAd = parseAdDate("2026-12-29");
      const filedAdBs = dualDate(filedAd).bsDate;
      const filed = await saveVatReturn(tx, {
        periodKey: todayKey,
        markFiled: true,
        filedOnAd: filedAd,
        acknowledgementNo: "DD-ACK-1",
        userId: admin.id,
      });
      check(
        "VAT filing stores the BS filing date snapshot",
        filed.status === "FILED" && filed.filedOnBsDate === filedAdBs && isDualDatePairValid(filed.filedOnAd, filed.filedOnBsDate),
        `${filed.filedOnBsDate}`,
      );
      const prevKey = previousBsMonthKey(todayKey);
      const vatOut = await thrownAsync(() =>
        saveVatReturn(tx, {
          periodKey: prevKey,
          markFiled: true,
          filedOnAd: new Date("2035-01-01T06:00:00.000Z"),
          acknowledgementNo: "DD-ACK-OUT",
          userId: admin.id,
        }),
      );
      check("VAT filing with an out-of-calendar date is rejected", vatOut.includes("past the end of the BS calendar"), vatOut);

      // Price history snapshot.
      const changedNow = new Date("2026-12-29T08:15:00.000Z");
      await recordItemPriceChange(tx, {
        itemId: product.id,
        field: "SALE",
        oldPaisa: 10000,
        newPaisa: 12000,
        changedById: admin.id,
        now: changedNow,
      });
      const priceRow = await tx.itemPriceHistory.findFirstOrThrow({ where: { itemId: product.id, newPaisa: 12000 } });
      check(
        "price history stores the BS change date snapshot",
        priceRow.changedBsDate === dualDate(changedNow).bsDate &&
          priceRow.changedAt.getTime() === changedNow.getTime() &&
          isDualDatePairValid(priceRow.changedAt, priceRow.changedBsDate),
        `${priceRow.changedBsDate}`,
      );
      const priceOut = await thrownAsync(() =>
        recordItemPriceChange(tx, {
          itemId: product.id,
          field: "SALE",
          oldPaisa: 12000,
          newPaisa: 13000,
          changedById: admin.id,
          now: new Date("2035-01-01T06:00:00.000Z"),
        }),
      );
      check("price history with an out-of-calendar date is rejected", priceOut.includes("past the end of the BS calendar"), priceOut);

      // Backfill of old rows with missing snapshots.
      await tx.purchaseLine.update({ where: { id: line.id }, data: { expiryBsDate: null } });
      const legacyBatch = await tx.itemBatch.create({
        data: {
          itemId: product.id,
          batchNo: "LEGACY-DD",
          expiryDate: expiryAd,
          qtyMilli: 100,
          remainingQtyMilli: 100,
          createdById: admin.id,
        },
      });
      const legacyRange = fiscalYearRange("2069/70");
      const legacyClosedAt = new Date("2013-07-17T06:15:00.000Z");
      const legacyClose = await tx.fiscalYearClose.create({
        data: {
          fiscalYear: "2069/70",
          fromAd: legacyRange.startAd,
          toAd: legacyRange.endAd,
          closedAt: legacyClosedAt,
          closedById: admin.id,
        },
      });
      const legacyVat = await tx.vatReturn.create({
        data: {
          periodKey: "2050-01",
          bsFiscalYear: "2050/51",
          status: "FILED",
          filedOnAd: filedAd,
          acknowledgementNo: "OLD-ACK",
          createdById: admin.id,
        },
      });
      const legacyPriceAt = new Date("2026-12-28T07:00:00.000Z");
      const legacyPrice = await tx.itemPriceHistory.create({
        data: {
          itemId: product.id,
          field: "COST",
          oldPaisa: 9000,
          newPaisa: 9500,
          changedById: admin.id,
          changedAt: legacyPriceAt,
        },
      });

      const counts = await backfillDualDates(tx);
      check("backfill reports the five legacy rows", counts.purchaseLines === 1 && counts.itemBatches === 1 && counts.fiscalYearCloses === 1 && counts.vatReturns === 1 && counts.priceHistory === 1, JSON.stringify(counts));
      const lineAfter = await tx.purchaseLine.findUniqueOrThrow({ where: { id: line.id } });
      check("backfill fills a legacy purchase line expiry BS date", lineAfter.expiryBsDate === expiryBs);
      const batchAfter = await tx.itemBatch.findUniqueOrThrow({ where: { id: legacyBatch.id } });
      check("backfill fills a legacy batch expiry BS date", batchAfter.expiryBsDate === expiryBs);
      const closeAfter = await tx.fiscalYearClose.findUniqueOrThrow({ where: { id: legacyClose.id } });
      check(
        "backfill fills legacy fiscal year close BS snapshots",
        closeAfter.fromBs === legacyRange.startBs &&
          closeAfter.toBs === legacyRange.endBs &&
          closeAfter.closedBsDate === dualDate(legacyClosedAt).bsDate,
        `${closeAfter.fromBs} .. ${closeAfter.toBs} / ${closeAfter.closedBsDate}`,
      );
      const vatAfter = await tx.vatReturn.findUniqueOrThrow({ where: { id: legacyVat.id } });
      check("backfill fills a legacy VAT filing BS date", vatAfter.filedOnBsDate === filedAdBs);
      const priceAfter = await tx.itemPriceHistory.findUniqueOrThrow({ where: { id: legacyPrice.id } });
      check("backfill fills a legacy price history BS date", priceAfter.changedBsDate === dualDate(legacyPriceAt).bsDate);
      const second = await backfillDualDates(tx);
      check(
        "backfill is idempotent (second run changes nothing)",
        second.purchaseLines === 0 &&
          second.itemBatches === 0 &&
          second.fiscalYearCloses === 0 &&
          second.vatReturns === 0 &&
          second.priceHistory === 0,
        JSON.stringify(second),
      );

      throw new Rollback("rollback");
    });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }

  section("Rollback safety");
  const after = {
    purchases: await prisma.purchase.count(),
    purchaseLines: await prisma.purchaseLine.count(),
    batches: await prisma.itemBatch.count(),
    vouchers: await prisma.voucher.count(),
    closes: await prisma.fiscalYearClose.count(),
    vatReturns: await prisma.vatReturn.count(),
    priceHistory: await prisma.itemPriceHistory.count(),
    vendors: await prisma.vendor.count(),
    items: await prisma.item.count(),
    audits: await prisma.auditLog.count(),
  };
  check("rolled-back checks leave no data behind", JSON.stringify(before) === JSON.stringify(after), JSON.stringify({ before, after }));

  await prisma.$disconnect();

  console.log(`\n${passed} checks passed, ${failures.length} failed.`);
  if (failures.length) {
    for (const f of failures) console.error(` - ${f}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
