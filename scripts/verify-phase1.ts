// Phase 1 verification: dates, money, voucher invariant, WAL, COA, PIN auth.
// Run: npm run check

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import {
  adToBs,
  bsToAd,
  dualDate,
  fiscalYearRange,
  bsFiscalYear,
  adToFiscalYear,
  nepalToday,
  formatAdDate,
  isValidBsDate,
  parseAdDate,
} from "../src/lib/dates";
import { parseRupeesToPaisa, formatNPR, paisaToRupeeString, percentOfPaisa } from "../src/lib/money";
import { assertBalanced } from "../src/lib/accounting/voucher";
import { COA_SEED, CODES } from "../src/lib/coa";
import { prisma, ensureWal } from "../src/lib/db";
import { createSessionToken, verifySessionToken } from "../src/lib/auth/session";
import { verifyPin } from "../src/lib/auth/password";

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

function prevBsDay(bs: string): string {
  const d = bsToAd(bs);
  return adToBs(new Date(d.getTime() - 86400000));
}

async function main() {
  section("Dual AD/BS date helper");
  {
    const known: Array<[string, string]> = [
      ["2000-01-01", "2056-09-17"],
      ["2024-04-13", "2081-01-01"],
      ["2026-07-17", "2083-04-01"], // Shrawan 1, 2083
    ];
    for (const [ad, bs] of known) {
      const got = adToBs(new Date(`${ad}T12:00:00Z`));
      check(`AD ${ad} -> BS ${bs}`, got === bs, `got ${got}`);
      const back = formatAdDate(bsToAd(bs));
      check(`BS ${bs} -> AD ${ad}`, back === ad, `got ${back}`);
    }

    const today = nepalToday(new Date("2026-12-26T10:00:00Z"));
    const dual = dualDate(today);
    check(
      "dualDate stores AD + BS + FY",
      dual.bsDate.startsWith("2083-") && dual.bsFiscalYear === "2083/84",
      JSON.stringify(dual),
    );

    check("FY of Baisakh 1 2081 is 2080/81", bsFiscalYear({ year: 2081, month: 1, day: 1 }) === "2080/81");
    check("FY of Shrawan 1 2081 is 2081/82", bsFiscalYear({ year: 2081, month: 4, day: 1 }) === "2081/82");
    check("FY of Ashadh end 2081 is 2080/81", bsFiscalYear({ year: 2081, month: 3, day: 30 }) === "2080/81");
    check("adToFiscalYear(dual today) is 2083/84", adToFiscalYear(today) === "2083/84");

    const fy = fiscalYearRange("2083/84");
    check(
      "FY 2083/84 starts Shrawan 1 2083",
      fy.startBs === "2083-04-01" && formatAdDate(bsToAd("2083-04-01")) === formatAdDate(fy.startAd),
    );
    check("FY 2083/84 end is a valid BS date", isValidBsDate(fy.endBs), fy.endBs);
    check("FY 2083/84 ends last day of Ashadh 2084", fy.endBs.startsWith("2084-03-"), fy.endBs);
    check("FY 2083/84 end is one day before Shrawan 1 2084", fy.endBs === prevBsDay("2084-04-01"), `end=${fy.endBs}`);
    check("BS invalid date rejected", !isValidBsDate("2083-13-01") && !isValidBsDate("2083-04-32"));
    check("BS valid date accepted", isValidBsDate("2083-09-11"));
    check("parseAdDate accepts a real date", formatAdDate(parseAdDate("2026-12-26")) === "2026-12-26");
    check(
      "parseAdDate rejects 2026-02-31",
      (() => {
        try {
          parseAdDate("2026-02-31");
          return false;
        } catch {
          return true;
        }
      })(),
    );

    let roundTripOk = true;
    for (let i = 0; i < 60; i++) {
      const ad = new Date(today.getTime() + i * 86400000);
      if (formatAdDate(bsToAd(adToBs(ad))) !== formatAdDate(ad)) roundTripOk = false;
    }
    check("AD -> BS -> AD round trip for 60 days", roundTripOk);
  }

  section("Money (integer paisa)");
  {
    check("parse 100.50 -> 10050", parseRupeesToPaisa("100.50") === 10050);
    check("parse 1,234.5 -> 123450", parseRupeesToPaisa("1,234.5") === 123450);
    check(
      "parse 0.1 + 0.2 == 0.3 exactly",
      parseRupeesToPaisa("0.1") + parseRupeesToPaisa("0.2") === parseRupeesToPaisa("0.3"),
    );
    const throws = (fn: () => unknown) => {
      try {
        fn();
        return false;
      } catch {
        return true;
      }
    };
    check("parse rejects garbage", throws(() => parseRupeesToPaisa("abc")));
    check("parse rejects 3 decimal places", throws(() => parseRupeesToPaisa("100.999")));
    check("parse rejects empty fraction 1.", throws(() => parseRupeesToPaisa("1.")));
    check("parse rejects NaN", throws(() => parseRupeesToPaisa(Number.NaN)));
    check("parse rejects amount above Int limit", throws(() => parseRupeesToPaisa("999999999")));
    check("parse negative amount", parseRupeesToPaisa("-25.5") === -2550);
    check("parse .5 -> 50", parseRupeesToPaisa(".5") === 50);
    check("format NPR 1234567 paisa", formatNPR(1234567) === "Rs. 12,345.67", formatNPR(1234567));
    check("format negative NPR", formatNPR(-500) === "-Rs. 5.00", formatNPR(-500));
    check("format NPR with plus sign", formatNPR(500, { sign: true }) === "+Rs. 5.00");
    check("paisa string 5 -> 0.05", paisaToRupeeString(5) === "0.05");
    check("VAT 13% of 10000 = 1300", percentOfPaisa(10000, 13) === 1300);
  }

  section("Double-entry voucher invariant");
  {
    const ok = (() => {
      try {
        const r = assertBalanced({
          type: "SALES",
          lines: [
            { accountId: "cash", debitPaisa: 10000, creditPaisa: 0 },
            { accountId: "revenue", debitPaisa: 0, creditPaisa: 10050 },
            { accountId: "discount", debitPaisa: 50, creditPaisa: 0 },
          ],
        });
        return r.totalDebit === r.totalCredit && r.totalDebit === 10050;
      } catch {
        return false;
      }
    })();
    check("balanced 3-line voucher accepted", ok);

    const unbalanced = (() => {
      try {
        assertBalanced({
          type: "SALES",
          lines: [
            { accountId: "cash", debitPaisa: 10000, creditPaisa: 0 },
            { accountId: "revenue", debitPaisa: 0, creditPaisa: 9999 },
          ],
        });
        return false;
      } catch {
        return true;
      }
    })();
    check("unbalanced voucher rejected", unbalanced);

    const bothSides = (() => {
      try {
        assertBalanced({
          type: "SALES",
          lines: [
            { accountId: "cash", debitPaisa: 100, creditPaisa: 100 },
            { accountId: "revenue", debitPaisa: 0, creditPaisa: 100 },
            { accountId: "x", debitPaisa: 100, creditPaisa: 0 },
          ],
        });
        return false;
      } catch {
        return true;
      }
    })();
    check("line with both debit and credit rejected", bothSides);
  }

  section("SQLite WAL mode");
  await ensureWal();
  {
    const mode = await prisma.$queryRawUnsafe<Array<{ journal_mode: string }>>("PRAGMA journal_mode;");
    check("journal_mode is wal", (mode[0]?.journal_mode ?? "").toLowerCase() === "wal", mode[0]?.journal_mode);
  }

  section("Chart of Accounts seed");
  {
    const accounts = await prisma.account.findMany();
    const byCode = new Map(accounts.map((a) => [a.code, a]));
    check("COA seed count matches DB", accounts.length >= COA_SEED.length, `db=${accounts.length} seed=${COA_SEED.length}`);
    check("all seed codes unique", new Set(COA_SEED.map((a) => a.code)).size === COA_SEED.length);
    for (const code of Object.values(CODES)) {
      check(`system account ${code} exists`, byCode.has(code));
    }
    check("Bank group exists as group", byCode.get(CODES.BANK_GROUP)?.isGroup === true);
    check(
      "Cash in Till flagged till+cash",
      byCode.get(CODES.CASH_TILL)?.isTill === true && byCode.get(CODES.CASH_TILL)?.isCash === true,
    );
    check(
      "Discount Allowed is contra-revenue, debit normal",
      byCode.get(CODES.DISCOUNT_ALLOWED)?.classification === "CONTRA_REVENUE" &&
        byCode.get(CODES.DISCOUNT_ALLOWED)?.normalBalance === "DEBIT",
    );
  }

  section("PIN auth and session tokens");
  {
    const admin = await prisma.user.findUnique({ where: { username: "admin" } });
    const cashier = await prisma.user.findUnique({ where: { username: "cashier" } });
    check("admin user seeded as ADMIN", admin?.role === "ADMIN");
    check("cashier user seeded as CASHIER", cashier?.role === "CASHIER");
    check(
      "admin PIN verifies",
      admin ? await verifyPin(process.env.SEED_ADMIN_PIN ?? "1234", admin.pinHash) : false,
    );
    check("wrong admin PIN rejected", admin ? !(await verifyPin("9999", admin.pinHash)) : false);

    const token = await createSessionToken({
      id: "u1",
      username: "admin",
      name: "Administrator",
      role: "ADMIN",
    });
    const payload = await verifySessionToken(token);
    check("session token round trip", payload?.sub === "u1" && payload.role === "ADMIN");
    check("tampered token rejected", (await verifySessionToken(token.slice(0, -2) + "xx")) === null);
    check("expired token rejected", (await verifySessionToken(token, Date.now() + 13 * 60 * 60 * 1000)) === null);
    check("empty token rejected", (await verifySessionToken(undefined)) === null);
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
