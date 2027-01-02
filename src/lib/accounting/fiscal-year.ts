// Fiscal year closing and lock. Fiscal years are user-created rows in FiscalYear.
// A closed fiscal year rejects new vouchers, reversals and backdated entries through
// postVoucher()/reverseVoucher(). Closing entries move all income, COGS and expense
// balances to Retained Earnings (3100) at the end of the user-defined period.

import { CODES } from "@/lib/coa";
import { formatBsReadable, nepalToday, requireDualDate } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { accountIdByCode, audit, postVoucher, type Tx } from "@/lib/accounting/post";
import type { VoucherLineInput } from "@/lib/accounting/voucher";
import { loadBalances } from "@/lib/reports/balances";
import { collectDataIntegrityIssues, formatIntegrityIssues } from "@/lib/data-integrity";

export async function isFiscalYearClosed(tx: Tx, fiscalYear: string): Promise<boolean> {
  const row = await tx.fiscalYear.findUnique({
    where: { name: fiscalYear },
    select: { status: true },
  });
  if (row) return row.status === "CLOSED";
  const close = await tx.fiscalYearClose.findUnique({
    where: { fiscalYear },
    select: { id: true },
  });
  return Boolean(close);
}

export async function closeFiscalYear(
  tx: Tx,
  input: { fiscalYear: string; userId: string },
) {
  const fy = input.fiscalYear.trim();
  const record = await tx.fiscalYear.findUnique({ where: { name: fy } });
  if (!record) {
    throw new Error("Fiscal year not found. Create it first in Settings → Fiscal years.");
  }
  if (record.status === "CLOSED") throw new Error(`Fiscal year ${fy} is already closed.`);

  const today = nepalToday();
  if (record.endAdDate.getTime() >= today.getTime()) {
    throw new Error(
      `Fiscal year ${fy} ends on ${formatBsReadable(record.endBsDate)} BS. You can close it only after it ends.`,
    );
  }

  const existing = await tx.fiscalYearClose.findUnique({ where: { fiscalYear: fy } });
  if (existing) throw new Error(`Fiscal year ${fy} is already closed.`);

  const integrity = await collectDataIntegrityIssues(tx);
  if (!integrity.ok) {
    const count = integrity.issues.length;
    throw new Error(
      `Cannot close fiscal year ${fy}: the data integrity check found ${count} issue${count === 1 ? "" : "s"}. Fix these issues first. ${formatIntegrityIssues(integrity)}`,
    );
  }

  const balances = await loadBalances(tx, { from: record.startAdDate, to: record.endAdDate });
  const lines: VoucherLineInput[] = [];
  let totalIncome = 0;
  let totalExpense = 0;

  for (const b of balances.rows) {
    if (b.type !== "INCOME" && b.type !== "COGS" && b.type !== "EXPENSE") continue;
    if (b.closingNormal === 0) continue;
    if (b.type === "INCOME") {
      totalIncome += b.normalBalance === "CREDIT" ? b.closingNormal : -b.closingNormal;
    } else {
      totalExpense += b.normalBalance === "DEBIT" ? b.closingNormal : -b.closingNormal;
    }
    // Closing line sits on the opposite side of the account's normal balance.
    const debit = b.normalBalance === "CREDIT" ? b.closingNormal : -b.closingNormal;
    if (debit > 0) {
      lines.push({ accountId: b.id, debitPaisa: debit, creditPaisa: 0 });
    } else if (debit < 0) {
      lines.push({ accountId: b.id, debitPaisa: 0, creditPaisa: -debit });
    }
  }

  const netProfitPaisa = totalIncome - totalExpense;
  let voucher: Awaited<ReturnType<typeof postVoucher>> | null = null;

  if (lines.length > 0) {
    const netDebit = lines.reduce((s, l) => s + l.debitPaisa - l.creditPaisa, 0);
    const retainedId = await accountIdByCode(tx, CODES.RETAINED_EARNINGS);
    if (netDebit > 0) {
      lines.push({ accountId: retainedId, debitPaisa: 0, creditPaisa: netDebit });
    } else if (netDebit < 0) {
      lines.push({ accountId: retainedId, debitPaisa: -netDebit, creditPaisa: 0 });
    }
    if (lines.length < 2) {
      throw new Error("There are no income or expense balances to close.");
    }
    voucher = await postVoucher(tx, {
      type: "CLOSING",
      adDate: record.endAdDate,
      narration: `Year-end closing ${fy}`,
      createdById: input.userId,
      lines,
    });
  }

  const closedAt = new Date();
  const closedDual = requireDualDate(closedAt, "Close date");
  const close = await tx.fiscalYearClose.create({
    data: {
      fiscalYear: fy,
      fiscalYearId: record.id,
      fromAd: record.startAdDate,
      toAd: record.endAdDate,
      fromBs: record.startBsDate,
      toBs: record.endBsDate,
      closedAt,
      closedBsDate: closedDual.bsDate,
      closedById: input.userId,
      closingVoucherId: voucher?.id ?? null,
      netProfitPaisa,
      totalIncomePaisa: totalIncome,
      totalExpensePaisa: totalExpense,
    },
    include: { closingVoucher: true, closedBy: { select: { name: true } } },
  });

  await tx.fiscalYear.update({
    where: { id: record.id },
    data: { status: "CLOSED", closedAt },
  });

  await audit(tx, {
    userId: input.userId,
    action: "FISCAL_YEAR_CLOSE",
    entity: "FiscalYearClose",
    entityId: close.id,
    details: `${fy} closed: income ${totalIncome} paisa, expenses ${totalExpense} paisa, net profit ${netProfitPaisa} paisa${voucher ? `, voucher ${voucher.voucherNo}` : ", no balances"}`,
  });

  return { close, voucher, netProfitPaisa };
}

/** Human summary used in admin screens. */
export function closeSummaryText(close: {
  netProfitPaisa: number;
  totalIncomePaisa: number;
  totalExpensePaisa: number;
}): string {
  return `Income ${formatNPR(close.totalIncomePaisa)}, expenses ${formatNPR(close.totalExpensePaisa)}, profit ${formatNPR(close.netProfitPaisa)}`;
}
