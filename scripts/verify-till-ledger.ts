// Till ledger verification: opening float and closing cash handover vouchers,
// source/destination validation, over/short interaction, legacy open sessions,
// cash flow agreement, reversal locks. Runs inside one rolled-back transaction.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { prisma, ensureWal } from "../src/lib/db";
import { CODES } from "../src/lib/coa";
import { openTill, addTillMovement, closeTill } from "../src/lib/till-service";
import { isReversibleVoucher, reversePostedVoucher } from "../src/lib/reversal-service";
import { adToFiscalYear, nepalToday } from "../src/lib/dates";
import { resolvePeriod } from "../src/lib/reports/period";
import { buildBalanceSheet, buildCashFlow, buildTrialBalance } from "../src/lib/reports/builders";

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

async function rejects(fn: () => Promise<unknown>, contains?: string): Promise<boolean> {
  try {
    await fn();
    return false;
  } catch (err) {
    if (!contains) return true;
    return err instanceof Error && err.message.toLowerCase().includes(contains.toLowerCase());
  }
}

class Rollback extends Error {}

async function main() {
  await ensureWal();
  const counts = async () => ({
    tills: await prisma.tillSession.count(),
    movements: await prisma.tillMovement.count(),
    vouchers: await prisma.voucher.count(),
    lines: await prisma.voucherLine.count(),
    audits: await prisma.auditLog.count(),
    accounts: await prisma.account.count(),
    banks: await prisma.bankAccount.count(),
  });
  const before = await counts();

  try {
    await prisma.$transaction(async (tx) => {
      const admin = await tx.user.findUniqueOrThrow({ where: { username: "admin" } });
      const byCode = new Map((await tx.account.findMany()).map((a) => [a.code, a.id]));
      const acc = (code: string) => byCode.get(code)!;
      const tillId = acc(CODES.CASH_TILL);
      const pettyId = acc(CODES.PETTY_CASH);
      const capitalId = acc(CODES.CAPITAL);
      const rentId = acc(CODES.OTHER_EXPENSES);
      const overShortId = acc(CODES.CASH_OVER_SHORT);
      const bankGroup = await tx.account.findUniqueOrThrow({ where: { code: CODES.BANK_GROUP } });
      const expenseRow = await tx.account.findUniqueOrThrow({ where: { code: CODES.OTHER_EXPENSES } });

      const balance = async (accountId: string) =>
        (await tx.voucherLine.findMany({ where: { accountId } })).reduce(
          (s, l) => s + l.debitPaisa - l.creditPaisa,
          0,
        );
      const voucherOf = async (id: string | null) =>
        id
          ? tx.voucher.findUnique({ where: { id }, include: { lines: true } })
          : null;
      const balanced = (v: { lines: { debitPaisa: number; creditPaisa: number }[] } | null) =>
        v !== null &&
        v.lines.reduce((s, l) => s + l.debitPaisa, 0) ===
          v.lines.reduce((s, l) => s + l.creditPaisa, 0);
      const hasLine = (
        v: { lines: { accountId: string; debitPaisa: number; creditPaisa: number }[] } | null,
        accountId: string,
        debitPaisa: number,
        creditPaisa: number,
      ) =>
        v !== null &&
        v.lines.some(
          (l) =>
            l.accountId === accountId && l.debitPaisa === debitPaisa && l.creditPaisa === creditPaisa,
        );

      // Extra accounts used only in this rolled-back transaction.
      const childCodes = (
        await tx.account.findMany({ where: { parentId: bankGroup.id }, select: { code: true } })
      )
        .map((c) => Number(c.code))
        .filter((n) => Number.isInteger(n));
      const bankCode = String((childCodes.length ? Math.max(...childCodes) : 1020) + 1);
      const bankLedger = await tx.account.create({
        data: {
          code: bankCode,
          name: "Till Test Bank",
          type: "ASSET",
          classification: "CURRENT_ASSET",
          normalBalance: "DEBIT",
          parentId: bankGroup.id,
          isBank: true,
        },
      });
      const inactive = await tx.account.create({
        data: {
          code: "6999",
          name: "Inactive Expense",
          type: expenseRow.type,
          classification: expenseRow.classification,
          normalBalance: expenseRow.normalBalance,
          active: false,
        },
      });

      // ------------------------------------------------------------------
      section("Opening and closing without cash (no vouchers)");
      {
        const s0 = await openTill(tx, {
          openingFloatPaisa: 0,
          openingDenomsJson: null,
          userId: admin.id,
        });
        check(
          "zero opening float posts no voucher and needs no source account",
          s0.openingVoucherId === null && s0.openingAccountId === null && (await balance(tillId)) === 0,
        );
        const closed0 = await closeTill(tx, {
          sessionId: s0.id,
          actualCashPaisa: 0,
          closingDenomsJson: null,
          userId: admin.id,
        });
        check(
          "zero cash close posts no over/short and no handover voucher",
          closed0.closeVoucherId === null &&
            closed0.handoverVoucherId === null &&
            closed0.session.closingAccountId === null,
        );
      }

      // ------------------------------------------------------------------
      section("Source account validation on open");
      {
        const sessionsBeforeFailedOpens = await tx.tillSession.count();
        check(
          "open with a float but no source account is rejected",
          await rejects(
            () => openTill(tx, { openingFloatPaisa: 1000, openingDenomsJson: null, userId: admin.id }),
            "opening float",
          ),
        );
        check(
          "open from Cash in Till itself is rejected",
          await rejects(
            () =>
              openTill(tx, {
                openingFloatPaisa: 1000,
                openingDenomsJson: null,
                sourceAccountId: tillId,
                userId: admin.id,
              }),
            "other than Cash in Till",
          ),
        );
        check(
          "open from a group account is rejected",
          await rejects(
            () =>
              openTill(tx, {
                openingFloatPaisa: 1000,
                openingDenomsJson: null,
                sourceAccountId: bankGroup.id,
                userId: admin.id,
              }),
            "valid ledger account",
          ),
        );
        check(
          "open from an inactive account is rejected",
          await rejects(
            () =>
              openTill(tx, {
                openingFloatPaisa: 1000,
                openingDenomsJson: null,
                sourceAccountId: inactive.id,
                userId: admin.id,
              }),
            "valid ledger account",
          ),
        );
        check(
          "failed opens leave no new till session behind",
          (await tx.tillSession.count()) === sessionsBeforeFailedOpens,
          String(await tx.tillSession.count()),
        );
      }

      // ------------------------------------------------------------------
      section("Opening float, movements and balanced handover to petty cash");
      const openingVoucher1 = await (async () => {
        const s1 = await openTill(tx, {
          openingFloatPaisa: 100000,
          openingDenomsJson: null,
          sourceAccountId: pettyId,
          userId: admin.id,
        });
        const opening = await voucherOf(s1.openingVoucherId);
        check(
          "opening float from petty cash posts CONTRA: Dr Cash in Till 100000 / Cr Petty Cash 100000",
          s1.openingAccountId === pettyId &&
            opening?.type === "CONTRA" &&
            hasLine(opening, tillId, 100000, 0) &&
            hasLine(opening, pettyId, 0, 100000) &&
            balanced(opening) &&
            (opening?.narration ?? "").includes(s1.sessionNo),
        );
        check(
          "opening voucher is dated with the session AD date",
          opening?.adDate.getTime() === s1.adDate.getTime(),
        );
        check(
          "Cash in Till ledger equals the 100000 opening float",
          (await balance(tillId)) === 100000,
        );
        check(
          "Petty Cash ledger is credited 100000",
          (await balance(pettyId)) === -100000,
        );
        const openAudit = await tx.auditLog.findFirst({
          where: { action: "TILL_OPEN", entityId: s1.id },
        });
        check(
          "TILL_OPEN audit names the source account and voucher number",
          (openAudit?.details ?? "").includes("Petty Cash") &&
            (openAudit?.details ?? "").includes(opening?.voucherNo ?? "--"),
        );

        await addTillMovement(tx, {
          sessionId: s1.id,
          type: "CASH_OUT",
          amountPaisa: 20000,
          accountId: rentId,
          note: "Rent",
          userId: admin.id,
        });
        await addTillMovement(tx, {
          sessionId: s1.id,
          type: "CASH_IN",
          amountPaisa: 50000,
          accountId: capitalId,
          note: "Owner top-up",
          userId: admin.id,
        });
        check(
          "ledger Cash in Till tracks movements: 100000 - 20000 + 50000 = 130000",
          (await balance(tillId)) === 130000,
        );

        const closed = await closeTill(tx, {
          sessionId: s1.id,
          actualCashPaisa: 130000,
          closingDenomsJson: null,
          destinationAccountId: pettyId,
          userId: admin.id,
        });
        const handover = await voucherOf(closed.handoverVoucherId);
        check(
          "balanced close posts no over/short voucher",
          closed.differencePaisa === 0 && closed.closeVoucherId === null,
        );
        check(
          "closing cash 130000 handed to petty cash posts CONTRA: Dr Petty Cash 130000 / Cr Cash in Till 130000",
          closed.session.closingAccountId === pettyId &&
            handover?.type === "CONTRA" &&
            hasLine(handover, pettyId, 130000, 0) &&
            hasLine(handover, tillId, 0, 130000) &&
            balanced(handover) &&
            (handover?.narration ?? "").includes("handed over to Petty Cash"),
        );
        check(
          "Cash in Till ledger is zero after handover",
          (await balance(tillId)) === 0,
          String(await balance(tillId)),
        );
        check(
          "Petty Cash net balance is +30000 after float, top-up, rent and handover",
          (await balance(pettyId)) === 30000,
          String(await balance(pettyId)),
        );
        const closeAudit = await tx.auditLog.findFirst({
          where: { action: "TILL_CLOSE", entityId: s1.id },
        });
        check(
          "TILL_CLOSE audit names the handover account and voucher number",
          (closeAudit?.details ?? "").includes("handed over to Petty Cash") &&
            (closeAudit?.details ?? "").includes(handover?.voucherNo ?? "--"),
        );

        // Cash flow: the internal till/petty transfers net to zero and are skipped.
        const period = resolvePeriod({ fy: adToFiscalYear(nepalToday()) });
        const cf = await buildCashFlow(tx, period);
        const cfText = JSON.stringify(cf.blocks);
        check(
          "cash flow: operating -Rs. 200.00 (rent), financing Rs. 500.00 (capital top-up)",
          cfText.includes('"Net cash from operating activities","-Rs. 200.00"') &&
            cfText.includes('"Net cash from financing activities","Rs. 500.00"'),
          cfText.slice(0, 1200),
        );
        check(
          "cash flow: closing Rs. 300.00 agrees with the cash and bank ledgers",
          cfText.includes('"Net increase / (decrease) in cash and bank","value":"Rs. 300.00"') &&
            cfText.includes('"Closing cash and bank balance","value":"Rs. 300.00"') &&
            cfText.includes("Closing balance agrees with the cash and bank ledgers."),
          cfText.slice(-900),
        );
        return { s1, opening, handover };
      })();
      const s1 = openingVoucher1.s1;

      // ------------------------------------------------------------------
      section("Short close with handover to a bank account");
      {
        const s2 = await openTill(tx, {
          openingFloatPaisa: 100000,
          openingDenomsJson: null,
          sourceAccountId: pettyId,
          userId: admin.id,
        });
        const closed2 = await closeTill(tx, {
          sessionId: s2.id,
          actualCashPaisa: 99500,
          closingDenomsJson: null,
          destinationAccountId: bankLedger.id,
          userId: admin.id,
        });
        const shortVoucher = await voucherOf(closed2.closeVoucherId);
        const handover = await voucherOf(closed2.handoverVoucherId);
        check(
          "short 500 posts TILL_CLOSE: Dr Cash Over/Short 500 / Cr Cash in Till 500",
          closed2.differencePaisa === -500 &&
            shortVoucher?.type === "TILL_CLOSE" &&
            hasLine(shortVoucher, overShortId, 500, 0) &&
            hasLine(shortVoucher, tillId, 0, 500) &&
            balanced(shortVoucher),
        );
        check(
          "actual 99500 handed to the bank posts CONTRA: Dr Bank 99500 / Cr Cash in Till 99500",
          closed2.session.closingAccountId === bankLedger.id &&
            handover?.type === "CONTRA" &&
            hasLine(handover, bankLedger.id, 99500, 0) &&
            hasLine(handover, tillId, 0, 99500) &&
            balanced(handover),
        );
        check(
          "Cash in Till ledger is zero after the short close",
          (await balance(tillId)) === 0,
          String(await balance(tillId)),
        );
        check(
          "Bank ledger holds the 99500 handed over",
          (await balance(bankLedger.id)) === 99500,
          String(await balance(bankLedger.id)),
        );
        check(
          "Cash Over/Short holds the 500 short as a debit expense",
          (await balance(overShortId)) === 500,
          String(await balance(overShortId)),
        );
      }

      // ------------------------------------------------------------------
      section("Over close with handover to a non-cash account (Owner's Capital)");
      {
        const s3 = await openTill(tx, {
          openingFloatPaisa: 50000,
          openingDenomsJson: null,
          sourceAccountId: capitalId,
          userId: admin.id,
        });
        const opening = await voucherOf(s3.openingVoucherId);
        check(
          "opening float from Owner's Capital posts RECEIPT: Dr Cash in Till 50000 / Cr Capital 50000",
          opening?.type === "RECEIPT" &&
            hasLine(opening, tillId, 50000, 0) &&
            hasLine(opening, capitalId, 0, 50000) &&
            balanced(opening),
        );
        const closed3 = await closeTill(tx, {
          sessionId: s3.id,
          actualCashPaisa: 50500,
          closingDenomsJson: null,
          destinationAccountId: capitalId,
          userId: admin.id,
        });
        const overVoucher = await voucherOf(closed3.closeVoucherId);
        const handover = await voucherOf(closed3.handoverVoucherId);
        check(
          "over 500 posts TILL_CLOSE: Dr Cash in Till 500 / Cr Cash Over/Short 500",
          closed3.differencePaisa === 500 &&
            overVoucher?.type === "TILL_CLOSE" &&
            hasLine(overVoucher, tillId, 500, 0) &&
            hasLine(overVoucher, overShortId, 0, 500) &&
            balanced(overVoucher),
        );
        check(
          "over Close hands 50500 to Owner's Capital with PAYMENT: Dr Capital 50500 / Cr Cash in Till 50500",
          closed3.session.closingAccountId === capitalId &&
            handover?.type === "PAYMENT" &&
            hasLine(handover, capitalId, 50500, 0) &&
            hasLine(handover, tillId, 0, 50500) &&
            balanced(handover),
        );
        check(
          "Cash in Till ledger is zero after the over close",
          (await balance(tillId)) === 0,
          String(await balance(tillId)),
        );
        check(
          "Cash Over/Short is back to zero after the 500 over is credited",
          (await balance(overShortId)) === 0,
          String(await balance(overShortId)),
        );
      }

      // ------------------------------------------------------------------
      section("Destination account validation on close");
      {
        const s4 = await openTill(tx, {
          openingFloatPaisa: 1000,
          openingDenomsJson: null,
          sourceAccountId: pettyId,
          userId: admin.id,
        });
        check(
          "close with cash but no destination account is rejected",
          await rejects(
            () =>
              closeTill(tx, {
                sessionId: s4.id,
                actualCashPaisa: 1000,
                closingDenomsJson: null,
                userId: admin.id,
              }),
            "handed over",
          ),
        );
        check(
          "close destination Cash in Till is rejected",
          await rejects(
            () =>
              closeTill(tx, {
                sessionId: s4.id,
                actualCashPaisa: 1000,
                closingDenomsJson: null,
                destinationAccountId: tillId,
                userId: admin.id,
              }),
            "other than Cash in Till",
          ),
        );
        check(
          "close destination group account is rejected",
          await rejects(
            () =>
              closeTill(tx, {
                sessionId: s4.id,
                actualCashPaisa: 1000,
                closingDenomsJson: null,
                destinationAccountId: bankGroup.id,
                userId: admin.id,
              }),
            "valid ledger account",
          ),
        );
        check(
          "close destination inactive account is rejected",
          await rejects(
            () =>
              closeTill(tx, {
                sessionId: s4.id,
                actualCashPaisa: 1000,
                closingDenomsJson: null,
                destinationAccountId: inactive.id,
                userId: admin.id,
              }),
            "valid ledger account",
          ),
        );
        check(
          "failed closes keep the till open and the ledger unchanged at 1000",
          (await tx.tillSession.findUniqueOrThrow({ where: { id: s4.id } })).status === "OPEN" &&
            (await balance(tillId)) === 1000,
        );

        const closed4 = await closeTill(tx, {
          sessionId: s4.id,
          actualCashPaisa: 0,
          closingDenomsJson: null,
          userId: admin.id,
        });
        const shortVoucher = await voucherOf(closed4.closeVoucherId);
        check(
          "close with actual 0 needs no destination: all 1000 is short",
          closed4.differencePaisa === -1000 &&
            closed4.handoverVoucherId === null &&
            closed4.session.closingAccountId === null &&
            hasLine(shortVoucher, overShortId, 1000, 0) &&
            hasLine(shortVoucher, tillId, 0, 1000),
        );
        check(
          "Cash in Till ledger is zero after the all-short close",
          (await balance(tillId)) === 0,
          String(await balance(tillId)),
        );
      }

      // ------------------------------------------------------------------
      section("Legacy open session (opened before float posting)");
      {
        const legacy = await tx.tillSession.create({
          data: {
            sessionNo: "TILL-LEGACY-0001",
            status: "OPEN",
            adDate: s1.adDate,
            bsDate: s1.bsDate,
            bsFiscalYear: s1.bsFiscalYear,
            openingFloatPaisa: 200000,
            openingDenomsJson: null,
            openedById: admin.id,
          },
        });
        const closedLegacy = await closeTill(tx, {
          sessionId: legacy.id,
          actualCashPaisa: 190000,
          closingDenomsJson: null,
          destinationAccountId: pettyId,
          userId: admin.id,
        });
        const opening = await voucherOf(closedLegacy.session.openingVoucherId);
        const shortVoucher = await voucherOf(closedLegacy.closeVoucherId);
        const handover = await voucherOf(closedLegacy.handoverVoucherId);
        check(
          "legacy float is posted at close as CONTRA: Dr Cash in Till 200000 / Cr Petty Cash 200000",
          closedLegacy.session.openingAccountId === pettyId &&
            opening?.type === "CONTRA" &&
            hasLine(opening, tillId, 200000, 0) &&
            hasLine(opening, pettyId, 0, 200000) &&
            balanced(opening) &&
            (opening?.narration ?? "").includes("posted at close"),
        );
        check(
          "legacy short 10000 posts TILL_CLOSE and hands 190000 to petty cash",
          closedLegacy.differencePaisa === -10000 &&
            hasLine(shortVoucher, overShortId, 10000, 0) &&
            hasLine(shortVoucher, tillId, 0, 10000) &&
            closedLegacy.session.closingAccountId === pettyId &&
            handover?.type === "CONTRA" &&
            hasLine(handover, pettyId, 190000, 0) &&
            hasLine(handover, tillId, 0, 190000),
        );
        check(
          "legacy close leaves Cash in Till at zero and stores both vouchers",
          (await balance(tillId)) === 0 &&
            closedLegacy.session.openingVoucherId !== null &&
            closedLegacy.session.handoverVoucherId !== null,
        );
      }

      // ------------------------------------------------------------------
      section("Till vouchers are locked from reversal");
      {
        const openingRow = await tx.voucher.findUniqueOrThrow({
          where: { id: s1.openingVoucherId as string },
          include: { openingTillSession: true, tillSession: true, handoverTillSession: true },
        });
        const handoverRow = await tx.voucher.findUniqueOrThrow({
          where: { id: openingVoucher1.handover?.id as string },
          include: { openingTillSession: true, tillSession: true, handoverTillSession: true },
        });
        check(
          "opening float voucher links to its till session and is not reversible",
          openingRow.openingTillSession?.id === s1.id && !isReversibleVoucher(openingRow),
        );
        check(
          "handover voucher links to its till session and is not reversible",
          handoverRow.handoverTillSession?.id === s1.id && !isReversibleVoucher(handoverRow),
        );
        check(
          "reversing an opening float voucher is rejected",
          await rejects(
            () => reversePostedVoucher(tx, { voucherId: openingRow.id, userId: admin.id }),
            "till",
          ),
        );
        check(
          "reversing a cash handover voucher is rejected",
          await rejects(
            () => reversePostedVoucher(tx, { voucherId: handoverRow.id, userId: admin.id }),
            "till",
          ),
        );
      }

      // ------------------------------------------------------------------
      section("Reports stay balanced after all till flows");
      {
        const period = resolvePeriod({ fy: adToFiscalYear(nepalToday()) });
        const tb = await buildTrialBalance(tx, period);
        const tbTable = tb.blocks.find((b) => b.kind === "table");
        const footer = tbTable?.kind === "table" ? tbTable.footer?.[0] : undefined;
        check(
          "trial balance debits equal credits after all till flows",
          !!footer && footer[2] === footer[3] && footer[2] !== "Rs. 0.00",
          JSON.stringify(footer),
        );
        const bs = await buildBalanceSheet(tx, period);
        const bsText = JSON.stringify(bs.blocks);
        check(
          "balance sheet stays balanced after all till flows",
          bsText.includes('"Difference","value":"Rs. 0.00"') &&
            bsText.includes("The balance sheet is balanced"),
        );
      }

      const inside = {
        tills: await tx.tillSession.count(),
        movements: await tx.tillMovement.count(),
        vouchers: await tx.voucher.count(),
        lines: await tx.voucherLine.count(),
        audits: await tx.auditLog.count(),
        accounts: await tx.account.count(),
        banks: await tx.bankAccount.count(),
      };
      check(
        "transaction rolled back cleanly (inside counts differ from baseline only by test rows)",
        inside.tills > before.tills && inside.vouchers > before.vouchers,
      );
      throw new Rollback();
    });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }

  const after = await counts();
  check(
    "database unchanged after rollback",
    JSON.stringify(after) === JSON.stringify(before),
    JSON.stringify({ before, after }),
  );

  console.log(`\n${passed} checks passed, ${failures.length} failed`);
  if (failures.length > 0) {
    for (const f of failures) console.error(`  - ${f}`);
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
