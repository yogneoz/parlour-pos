// Phase 2 verification: quantity, denominations, till maths and a full till + voucher
// cycle that runs inside a transaction and is rolled back (no data is left behind).
// Run: npm run check

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { prisma, ensureWal } from "../src/lib/db";
import { CODES } from "../src/lib/coa";
import { parseQtyToMilli, formatQtyFromMilli } from "../src/lib/quantity";
import {
  DENOMINATIONS,
  denomTotalPaisa,
  expectedCashPaisa,
  hasDenoms,
  parseDenomsJson,
  readDenomCounts,
  serializeDenoms,
} from "../src/lib/till";
import { openTill, addTillMovement, closeTill } from "../src/lib/till-service";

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

function throws(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

async function throwsAsync(fn: () => Promise<unknown>): Promise<boolean> {
  try {
    await fn();
    return false;
  } catch {
    return true;
  }
}

class Rollback extends Error {}

async function main() {
  section("Quantities (integer milli-units)");
  {
    check("parse 2.5 -> 2500", parseQtyToMilli("2.5") === 2500);
    check("parse 0.125 -> 125", parseQtyToMilli("0.125") === 125);
    check("parse 500 -> 500000", parseQtyToMilli("500") === 500000);
    check("parse rejects 4 decimals", throws(() => parseQtyToMilli("1.2345")));
    check("parse rejects garbage", throws(() => parseQtyToMilli("abc")));
    check("parse negative", parseQtyToMilli("-1.5") === -1500);
    check("format 2500 -> 2.5", formatQtyFromMilli(2500) === "2.5");
    check("format 500000 -> 500", formatQtyFromMilli(500000) === "500");
    check("format 125 -> 0.125", formatQtyFromMilli(125) === "0.125");
    check("format 0 -> 0", formatQtyFromMilli(0) === "0");
  }

  section("Denomination counter");
  {
    const counts = [
      { rupees: 1000, qty: 2 },
      { rupees: 500, qty: 1 },
      { rupees: 100, qty: 3 },
      { rupees: 5, qty: 4 },
    ];
    check("denomination total 2x1000 + 1x500 + 3x100 + 4x5 = 2820", denomTotalPaisa(counts) === 282000);
    check("hasDenoms true when notes counted", hasDenoms(counts));
    check("hasDenoms false for zeros", !hasDenoms(DENOMINATIONS.map((rupees) => ({ rupees, qty: 0 }))));
    const json = serializeDenoms(counts);
    check("serialize keeps only notes with count", json === JSON.stringify(counts), json ?? "null");
    check("serialize all-zero -> null", serializeDenoms([{ rupees: 1000, qty: 0 }]) === null);
    check("parse denoms json round trip", parseDenomsJson(json).length === 4);
    check("parse bad denoms json -> []", parseDenomsJson("not json").length === 0);

    const get = (values: Record<string, string>) => (name: string) => values[name];
    const read = readDenomCounts(get({ denom_1000: "2", denom_500: "1", denom_100: "3" }));
    check("readDenomCounts reads form fields", denomTotalPaisa(read) === 200000 + 50000 + 30000);
    check("readDenomCounts rejects negative", throws(() => readDenomCounts(get({ denom_1000: "-1" }))));
    check("readDenomCounts rejects text", throws(() => readDenomCounts(get({ denom_100: "two" }))));
  }

  section("Expected cash formula");
  {
    const expected = expectedCashPaisa(100000, [
      { type: "CASH_IN", amountPaisa: 50000 },
      { type: "CASH_SALE", amountPaisa: 20000 },
      { type: "DUE_COLLECTION", amountPaisa: 5000 },
      { type: "CASH_OUT", amountPaisa: 30000 },
      { type: "REFUND", amountPaisa: 1000 },
    ]);
    check("float + in + sales + collections - out - refunds", expected === 144000, String(expected));
    check("unknown movement type throws", throws(() => expectedCashPaisa(0, [{ type: "BOGUS", amountPaisa: 1 }])));
  }

  section("New Phase 2 tables are reachable");
  await ensureWal();
  {
    const [customers, vendors, items, banks, tills, movements] = await Promise.all([
      prisma.customer.count(),
      prisma.vendor.count(),
      prisma.item.count(),
      prisma.bankAccount.count(),
      prisma.tillSession.count(),
      prisma.tillMovement.count(),
    ]);
    check("customer, vendor, item, bank, till tables query", [customers, vendors, items, banks, tills, movements].every((n) => n >= 0));
  }

  section("Till cycle and double-entry posting (rolled back)");
  {
    const admin = await prisma.user.findUnique({ where: { username: "admin" } });
    if (!admin) throw new Error("Seed admin user is missing.");
    const byCode = new Map(
      (await prisma.account.findMany()).map((a) => [a.code, a.id]),
    );
    const tillId = byCode.get(CODES.CASH_TILL)!;
    const pettyId = byCode.get(CODES.PETTY_CASH)!;
    const capitalId = byCode.get(CODES.CAPITAL)!;
    const expenseId = byCode.get(CODES.OTHER_EXPENSES)!;
    const overShortId = byCode.get(CODES.CASH_OVER_SHORT)!;
    check("required system accounts exist", [tillId, pettyId, capitalId, expenseId, overShortId].every(Boolean));

    const before = {
      tills: await prisma.tillSession.count(),
      vouchers: await prisma.voucher.count(),
      lines: await prisma.voucherLine.count(),
      movements: await prisma.tillMovement.count(),
    };

    try {
      await prisma.$transaction(async (tx) => {
        const ledgerBalance = async (accountId: string) =>
          (await tx.voucherLine.findMany({ where: { accountId } })).reduce(
            (s, l) => s + l.debitPaisa - l.creditPaisa,
            0,
          );

        // ---- Day 1 ----
        const s1 = await openTill(tx, {
          openingFloatPaisa: 500000,
          openingDenomsJson: JSON.stringify([{ rupees: 500, qty: 10 }]),
          sourceAccountId: pettyId,
          userId: admin.id,
        });
        check("openTill creates an OPEN session", s1.status === "OPEN");
        check("session number format TILL-YYYY-0001", /^TILL-\d{4}-0001$/.test(s1.sessionNo), s1.sessionNo);
        check("session stores dual date", s1.bsDate.length === 10 && /^\d{4}\/\d{2}$/.test(s1.bsFiscalYear));
        const openingVoucher1 = s1.openingVoucherId
          ? await tx.voucher.findUnique({ where: { id: s1.openingVoucherId }, include: { lines: true } })
          : null;
        check(
          "opening float from petty cash posts a CONTRA voucher: Dr Cash in Till / Cr Petty Cash",
          s1.openingAccountId === pettyId &&
            openingVoucher1?.type === "CONTRA" &&
            openingVoucher1.lines.some((l) => l.accountId === tillId && l.debitPaisa === 500000 && l.creditPaisa === 0) &&
            openingVoucher1.lines.some((l) => l.accountId === pettyId && l.creditPaisa === 500000 && l.debitPaisa === 0) &&
            (openingVoucher1.narration ?? "").includes(s1.sessionNo),
        );
        check("Cash in Till ledger equals the 500000 opening float after open", (await ledgerBalance(tillId)) === 500000);
        check(
          "second openTill rejected while one is open",
          await throwsAsync(() => openTill(tx, { openingFloatPaisa: 100, openingDenomsJson: null, sourceAccountId: pettyId, userId: admin.id })),
        );

        const mvOut = await addTillMovement(tx, {
          sessionId: s1.id,
          type: "CASH_OUT",
          amountPaisa: 100000,
          accountId: pettyId,
          note: "Cash drop to petty cash",
          userId: admin.id,
        });
        check("cash out to petty cash posts a CONTRA voucher", mvOut.voucher.type === "CONTRA", mvOut.voucher.type);
        check(
          "CONTRA lines: Dr Petty Cash, Cr Cash in Till",
          mvOut.voucher.lines.some((l) => l.accountId === pettyId && l.debitPaisa === 100000 && l.creditPaisa === 0) &&
            mvOut.voucher.lines.some((l) => l.accountId === tillId && l.creditPaisa === 100000 && l.debitPaisa === 0),
        );
        check("voucher number uses CNT prefix", /^CNT-\d{4}-\d{4}$/.test(mvOut.voucher.voucherNo), mvOut.voucher.voucherNo);
        check("voucher date equals session business date", mvOut.voucher.adDate.getTime() === s1.adDate.getTime());
        check("movement stores full dual date", mvOut.movement.bsDate === s1.bsDate && mvOut.movement.bsFiscalYear === s1.bsFiscalYear);

        const mvIn = await addTillMovement(tx, {
          sessionId: s1.id,
          type: "CASH_IN",
          amountPaisa: 50000,
          accountId: capitalId,
          note: "Owner added cash",
          userId: admin.id,
        });
        check("cash in against capital posts a RECEIPT voucher", mvIn.voucher.type === "RECEIPT", mvIn.voucher.type);
        check(
          "RECEIPT lines: Dr Cash in Till, Cr Owner's Capital",
          mvIn.voucher.lines.some((l) => l.accountId === tillId && l.debitPaisa === 50000) &&
            mvIn.voucher.lines.some((l) => l.accountId === capitalId && l.creditPaisa === 50000),
        );

        const mvExp = await addTillMovement(tx, {
          sessionId: s1.id,
          type: "CASH_OUT",
          amountPaisa: 20000,
          accountId: expenseId,
          note: "Cleaning items",
          userId: admin.id,
        });
        check("cash out for an expense posts a PAYMENT voucher", mvExp.voucher.type === "PAYMENT", mvExp.voucher.type);
        check(
          "PAYMENT lines: Dr Expense, Cr Cash in Till",
          mvExp.voucher.lines.some((l) => l.accountId === expenseId && l.debitPaisa === 20000) &&
            mvExp.voucher.lines.some((l) => l.accountId === tillId && l.creditPaisa === 20000),
        );
        check(
          "voucher numbers are unique across types",
          new Set([mvOut.voucher.voucherNo, mvIn.voucher.voucherNo, mvExp.voucher.voucherNo]).size === 3,
        );

        check(
          "zero amount rejected",
          await throwsAsync(() =>
            addTillMovement(tx, { sessionId: s1.id, type: "CASH_OUT", amountPaisa: 0, accountId: expenseId, userId: admin.id }),
          ),
        );
        check(
          "cash movement against Cash in Till rejected",
          await throwsAsync(() =>
            addTillMovement(tx, { sessionId: s1.id, type: "CASH_OUT", amountPaisa: 100, accountId: tillId, userId: admin.id }),
          ),
        );

        // Expected: 500000 - 100000 + 50000 - 20000 = 430000
        const closed1 = await closeTill(tx, {
          sessionId: s1.id,
          actualCashPaisa: 430000,
          closingDenomsJson: null,
          destinationAccountId: pettyId,
          closeNote: "Balanced",
          userId: admin.id,
        });
        check("balanced close: expected 430000", closed1.expectedCashPaisa === 430000, String(closed1.expectedCashPaisa));
        check("balanced close: zero difference, no voucher", closed1.differencePaisa === 0 && closed1.closeVoucherId === null);
        check("first till is CLOSED", closed1.session.status === "CLOSED");
        const handoverVoucher1 = closed1.handoverVoucherId
          ? await tx.voucher.findUnique({ where: { id: closed1.handoverVoucherId }, include: { lines: true } })
          : null;
        check(
          "closing cash handed over to petty cash posts a CONTRA voucher: Dr Petty Cash / Cr Cash in Till",
          closed1.handoverVoucherId !== null &&
            closed1.session.closingAccountId === pettyId &&
            handoverVoucher1?.type === "CONTRA" &&
            handoverVoucher1.lines.some((l) => l.accountId === pettyId && l.debitPaisa === 430000 && l.creditPaisa === 0) &&
            handoverVoucher1.lines.some((l) => l.accountId === tillId && l.creditPaisa === 430000 && l.debitPaisa === 0) &&
            (handoverVoucher1.narration ?? "").includes(s1.sessionNo),
        );
        check("Cash in Till ledger is zero after the balanced close", (await ledgerBalance(tillId)) === 0, String(await ledgerBalance(tillId)));

        check(
          "movement on closed till rejected",
          await throwsAsync(() =>
            addTillMovement(tx, { sessionId: s1.id, type: "CASH_IN", amountPaisa: 100, accountId: capitalId, userId: admin.id }),
          ),
        );
        check(
          "second close rejected",
          await throwsAsync(() =>
            closeTill(tx, { sessionId: s1.id, actualCashPaisa: 430000, closingDenomsJson: null, destinationAccountId: pettyId, userId: admin.id }),
          ),
        );

        // ---- Day 2: cash short ----
        const s2 = await openTill(tx, { openingFloatPaisa: 100000, openingDenomsJson: null, sourceAccountId: pettyId, userId: admin.id });
        check("new till can open after close", s2.status === "OPEN" && s2.sessionNo !== s1.sessionNo, s2.sessionNo);
        check("second session number increments", /^TILL-\d{4}-0002$/.test(s2.sessionNo), s2.sessionNo);
        check("second opening float is posted from petty cash", (await ledgerBalance(tillId)) === 100000);

        const closed2 = await closeTill(tx, {
          sessionId: s2.id,
          actualCashPaisa: 99700,
          closingDenomsJson: null,
          destinationAccountId: pettyId,
          closeNote: "Short by Rs. 3",
          userId: admin.id,
        });
        check("short close: difference -300", closed2.differencePaisa === -300, String(closed2.differencePaisa));
        const vShort = closed2.closeVoucherId
          ? await tx.voucher.findUnique({ where: { id: closed2.closeVoucherId }, include: { lines: true } })
          : null;
        check("short close posts a TILL_CLOSE voucher", vShort?.type === "TILL_CLOSE");
        check(
          "short lines: Dr Cash Over/Short 300, Cr Cash in Till 300",
          Boolean(
            vShort?.lines.some((l) => l.accountId === overShortId && l.debitPaisa === 300) &&
              vShort?.lines.some((l) => l.accountId === tillId && l.creditPaisa === 300),
          ),
        );
        const handoverVoucher2 = closed2.handoverVoucherId
          ? await tx.voucher.findUnique({ where: { id: closed2.handoverVoucherId }, include: { lines: true } })
          : null;
        check(
          "short close hands the counted 99700 over to petty cash",
          closed2.handoverVoucherId !== null &&
            closed2.session.closingAccountId === pettyId &&
            handoverVoucher2?.type === "CONTRA" &&
            handoverVoucher2.lines.some((l) => l.accountId === pettyId && l.debitPaisa === 99700) &&
            handoverVoucher2.lines.some((l) => l.accountId === tillId && l.creditPaisa === 99700),
        );
        check("Cash in Till ledger is zero after the short close", (await ledgerBalance(tillId)) === 0, String(await ledgerBalance(tillId)));

        // ---- Day 3: cash over, float from and handover to Owner's Capital ----
        const s3 = await openTill(tx, { openingFloatPaisa: 100000, openingDenomsJson: null, sourceAccountId: capitalId, userId: admin.id });
        const openingVoucher3 = s3.openingVoucherId
          ? await tx.voucher.findUnique({ where: { id: s3.openingVoucherId }, include: { lines: true } })
          : null;
        check(
          "opening float from Owner's Capital posts a RECEIPT voucher: Dr Cash in Till / Cr Capital 100000",
          s3.openingAccountId === capitalId &&
            openingVoucher3?.type === "RECEIPT" &&
            openingVoucher3.lines.some((l) => l.accountId === tillId && l.debitPaisa === 100000) &&
            openingVoucher3.lines.some((l) => l.accountId === capitalId && l.creditPaisa === 100000),
        );
        const closed3 = await closeTill(tx, {
          sessionId: s3.id,
          actualCashPaisa: 100500,
          closingDenomsJson: null,
          destinationAccountId: capitalId,
          userId: admin.id,
        });
        const vOver = closed3.closeVoucherId
          ? await tx.voucher.findUnique({ where: { id: closed3.closeVoucherId }, include: { lines: true } })
          : null;
        check("over close: difference +500", closed3.differencePaisa === 500);
        check(
          "over lines: Dr Cash in Till 500, Cr Cash Over/Short 500",
          Boolean(
            vOver?.lines.some((l) => l.accountId === tillId && l.debitPaisa === 500) &&
              vOver?.lines.some((l) => l.accountId === overShortId && l.creditPaisa === 500),
          ),
        );
        const handoverVoucher3 = closed3.handoverVoucherId
          ? await tx.voucher.findUnique({ where: { id: closed3.handoverVoucherId }, include: { lines: true } })
          : null;
        check(
          "cash handover to Owner's Capital posts a PAYMENT voucher: Dr Capital 100500 / Cr Cash in Till",
          closed3.handoverVoucherId !== null &&
            closed3.session.closingAccountId === capitalId &&
            handoverVoucher3?.type === "PAYMENT" &&
            handoverVoucher3.lines.some((l) => l.accountId === capitalId && l.debitPaisa === 100500) &&
            handoverVoucher3.lines.some((l) => l.accountId === tillId && l.creditPaisa === 100500),
        );
        check("Cash in Till ledger is zero after the over close", (await ledgerBalance(tillId)) === 0, String(await ledgerBalance(tillId)));

        // ---- Every posted voucher is balanced and totalPaisa matches ----
        const posted = await tx.voucher.findMany({ include: { lines: true } });
        const allBalanced = posted.every((v) => {
          const dr = v.lines.reduce((s, l) => s + l.debitPaisa, 0);
          const cr = v.lines.reduce((s, l) => s + l.creditPaisa, 0);
          return dr === cr && dr === v.totalPaisa && dr > 0;
        });
        check("all posted vouchers in the cycle are balanced", allBalanced && posted.length >= 5, `count=${posted.length}`);

        const auditCount = await tx.auditLog.count({ where: { action: { in: ["TILL_OPEN", "TILL_CLOSE", "TILL_CASH_IN", "TILL_CASH_OUT"] } } });
        check("till actions are written to the audit log", auditCount >= 8, `count=${auditCount}`);

        // Roll back so no test data is saved.
        throw new Rollback("rollback");
      });
    } catch (err) {
      if (!(err instanceof Rollback)) throw err;
    }

    const after = {
      tills: await prisma.tillSession.count(),
      vouchers: await prisma.voucher.count(),
      lines: await prisma.voucherLine.count(),
      movements: await prisma.tillMovement.count(),
    };
    check(
      "rolled-back test leaves no data behind",
      before.tills === after.tills &&
        before.vouchers === after.vouchers &&
        before.lines === after.lines &&
        before.movements === after.movements,
      JSON.stringify({ before, after }),
    );
  }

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
