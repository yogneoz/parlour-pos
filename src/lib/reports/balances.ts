// Account balances from posted voucher lines. Works inside any Prisma client or
// transaction (pass the transaction client from verification scripts).

import type { Tx } from "@/lib/accounting/post";

export type BalanceRow = {
  id: string;
  code: string;
  name: string;
  type: string;
  classification: string;
  normalBalance: string;
  isCash: boolean;
  isBank: boolean;
  isTill: boolean;
  /** Opening balance converted to debit-positive net (includes lines before the period). */
  openingNet: number;
  periodDebit: number;
  periodCredit: number;
  /** Debit - credit in the period. */
  periodNet: number;
  cumDebit: number;
  cumCredit: number;
  /** Debit-positive closing balance including opening balance and all lines up to the period end. */
  cumNet: number;
  /** Period movement on the account's normal side (positive = normal increase). */
  periodNormal: number;
  /** Closing balance on the account's normal side (positive = normal balance). */
  closingNormal: number;
};

export type Balances = {
  rows: BalanceRow[];
  byId: Map<string, BalanceRow>;
};

type SumRow = { accountId: string; _sum: { debitPaisa: number | null; creditPaisa: number | null } };

export async function loadBalances(
  db: Tx,
  range: { from: Date; to: Date },
): Promise<Balances> {
  const accounts = await db.account.findMany({ orderBy: { code: "asc" } });

  const sumLines = (adDate: { lt?: Date; gte?: Date; lte?: Date }) =>
    db.voucherLine.groupBy({
      by: ["accountId"],
      where: { voucher: { adDate } },
      _sum: { debitPaisa: true, creditPaisa: true },
    });

  const [beforeRows, periodRows, uptoRows] = await Promise.all([
    sumLines({ lt: range.from }),
    sumLines({ gte: range.from, lte: range.to }),
    sumLines({ lte: range.to }),
  ]);

  const toMap = (rows: SumRow[]) =>
    new Map(
      rows.map((r) => [
        r.accountId,
        { debit: r._sum.debitPaisa ?? 0, credit: r._sum.creditPaisa ?? 0 },
      ]),
    );
  const before = toMap(beforeRows);
  const period = toMap(periodRows);
  const upto = toMap(uptoRows);

  const rows: BalanceRow[] = accounts
    .filter((a) => !a.isGroup)
    .map((a) => {
      const b = before.get(a.id) ?? { debit: 0, credit: 0 };
      const p = period.get(a.id) ?? { debit: 0, credit: 0 };
      const u = upto.get(a.id) ?? { debit: 0, credit: 0 };

      const openingSigned = a.normalBalance === "DEBIT" ? a.openingBalancePaisa : -a.openingBalancePaisa;
      const openingNet = openingSigned + (b.debit - b.credit);
      const periodNet = p.debit - p.credit;
      // cumNet is opening balance plus every line up to period end (u already includes b).
      const cumNet = openingSigned + (u.debit - u.credit);
      const periodNormal = a.normalBalance === "DEBIT" ? periodNet : -periodNet;
      const closingNormal = a.normalBalance === "DEBIT" ? cumNet : -cumNet;

      return {
        id: a.id,
        code: a.code,
        name: a.name,
        type: a.type,
        classification: a.classification,
        normalBalance: a.normalBalance,
        isCash: a.isCash,
        isBank: a.isBank,
        isTill: a.isTill,
        openingNet,
        periodDebit: p.debit,
        periodCredit: p.credit,
        periodNet,
        cumDebit: u.debit,
        cumCredit: u.credit,
        cumNet,
        periodNormal,
        closingNormal,
      };
    });

  return { rows, byId: new Map(rows.map((r) => [r.id, r])) };
}
