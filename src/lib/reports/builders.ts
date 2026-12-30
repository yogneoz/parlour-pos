// NFRS/NAS report builders. Every builder returns a ReportDocument that the HTML
// page, CSV export and PDF export render identically. All money is integer paisa.

import { CODES } from "@/lib/coa";
import { averageCostFromValue } from "@/lib/accounting/inventory";
import {
  adToBs,
  formatAdDate,
  formatBsReadable,
  nepalToday,
} from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { formatQtyFromMilli } from "@/lib/quantity";
import { paymentModeLabel } from "@/lib/sales";
import { loadOpenBills } from "@/lib/due-bills";
import { enrollmentDuePaisa } from "@/lib/academy-service";
import type { Tx } from "@/lib/accounting/post";
import { loadBalances, type BalanceRow } from "@/lib/reports/balances";
import type { ReportPeriod } from "@/lib/reports/period";
import {
  percentText,
  voucherTypeLabel,
  type ReportBlock,
  type ReportDocument,
  type ReportLineRow,
} from "@/lib/reports/types";

const fmt = formatNPR;

async function companyName(db: Tx): Promise<string> {
  const c = await db.companyProfile.findUnique({ where: { id: 1 }, select: { name: true } });
  return c?.name ?? "Parlour POS";
}

function baseMeta(company: string, period: ReportPeriod): string[] {
  const basis = period.isAllTime
    ? "Basis: all posted vouchers to date"
    : period.custom
      ? "Basis: posted vouchers in the custom period"
      : `Basis: posted vouchers, fiscal year ${period.fiscalYear}`;
  return [company, basis, `Generated ${formatBsReadable(adToBs(nepalToday()))} BS`];
}

function sum(rows: BalanceRow[]): number {
  return rows.reduce((acc, r) => acc + r.periodNormal, 0);
}

/** Status text for reports: Reversal for a reversal voucher, Reversed for the original it cancels. */
function voucherStatusLabel(v: { type: string; status: string }): string {
  if (v.type === "REVERSAL") return "Reversal";
  if (v.status === "REVERSED") return "Reversed";
  return "Posted";
}

// ---------------------------------------------------------------------------
// Day book
// ---------------------------------------------------------------------------

export async function buildDayBook(db: Tx, period: ReportPeriod): Promise<ReportDocument> {
  const [company, vouchers] = await Promise.all([
    companyName(db),
    db.voucher.findMany({
      where: { adDate: { gte: period.from, lte: period.to } },
      orderBy: [{ adDate: "asc" }, { voucherNo: "asc" }],
      include: {
        lines: { include: { account: { select: { code: true, name: true } } } },
      },
    }),
  ]);

  const rows: string[][] = [];
  let totalDr = 0;
  let totalCr = 0;
  for (const v of vouchers) {
    v.lines.forEach((l, index) => {
      totalDr += l.debitPaisa;
      totalCr += l.creditPaisa;
      rows.push([
        index === 0 ? formatBsReadable(v.bsDate) : "",
        index === 0 ? v.voucherNo : "",
        index === 0 ? voucherTypeLabel(v.type) : "",
        index === 0 ? (v.narration ?? "") : "",
        `${l.account.code} ${l.account.name}`,
        l.debitPaisa > 0 ? fmt(l.debitPaisa) : "",
        l.creditPaisa > 0 ? fmt(l.creditPaisa) : "",
        index === 0 ? voucherStatusLabel(v) : "",
      ]);
    });
  }

  return {
    title: "Day Book",
    subtitle: period.rangeText,
    meta: baseMeta(company, period),
    blocks: [
      {
        kind: "table",
        columns: [
          { label: "Date (BS)" },
          { label: "Voucher" },
          { label: "Type" },
          { label: "Narration" },
          { label: "Ledger" },
          { label: "Debit", align: "right" },
          { label: "Credit", align: "right" },
          { label: "Status" },
        ],
        rows,
        footer: rows.length ? [["", "", "", "", "Total", fmt(totalDr), fmt(totalCr), ""]] : undefined,
        emptyText: "No vouchers were posted in this period.",
      },
      {
        kind: "note",
        text: rows.length
          ? `${vouchers.length} voucher(s) listed. Total debit ${fmt(totalDr)} equals total credit ${fmt(totalCr)}. Reversed vouchers and their reversal vouchers are both listed and net to zero.`
          : "Post a sale, purchase, receipt or payment to see entries here.",
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// General ledger
// ---------------------------------------------------------------------------

export async function buildGeneralLedger(
  db: Tx,
  period: ReportPeriod,
  opts: { accountId?: string | null },
): Promise<ReportDocument> {
  if (!opts.accountId) throw new Error("Choose a ledger account.");
  const account = await db.account.findUnique({ where: { id: opts.accountId } });
  if (!account || account.isGroup) throw new Error("Choose a ledger account.");

  const [company, balances, lines] = await Promise.all([
    companyName(db),
    loadBalances(db, period),
    db.voucherLine.findMany({
      where: { accountId: account.id, voucher: { adDate: { gte: period.from, lte: period.to } } },
      orderBy: [
        { voucher: { adDate: "asc" } },
        { voucher: { voucherNo: "asc" } },
        { createdAt: "asc" },
      ],
      include: {
        voucher: { select: { voucherNo: true, type: true, status: true, narration: true, bsDate: true } },
      },
    }),
  ]);

  const bal = balances.byId.get(account.id);
  const openingNormal = bal
    ? account.normalBalance === "DEBIT"
      ? bal.openingNet
      : -bal.openingNet
    : 0;

  let running = openingNormal;
  let totalDr = 0;
  let totalCr = 0;
  const rows: string[][] = [
    ["", "", "", "Opening balance", "", "", fmt(openingNormal)],
  ];
  for (const l of lines) {
    const delta =
      account.normalBalance === "DEBIT"
        ? l.debitPaisa - l.creditPaisa
        : l.creditPaisa - l.debitPaisa;
    running += delta;
    totalDr += l.debitPaisa;
    totalCr += l.creditPaisa;
    rows.push([
      formatBsReadable(l.voucher.bsDate),
      l.voucher.voucherNo,
      l.voucher.status === "REVERSED"
        ? `${voucherTypeLabel(l.voucher.type)} (reversed)`
        : voucherTypeLabel(l.voucher.type),
      l.narration || l.voucher.narration || "—",
      l.debitPaisa > 0 ? fmt(l.debitPaisa) : "",
      l.creditPaisa > 0 ? fmt(l.creditPaisa) : "",
      fmt(running),
    ]);
  }

  return {
    title: "General Ledger",
    subtitle: `${account.code} ${account.name} · ${period.rangeText}`,
    meta: baseMeta(company, period),
    blocks: [
      {
        kind: "table",
        columns: [
          { label: "Date (BS)" },
          { label: "Voucher" },
          { label: "Type" },
          { label: "Particulars" },
          { label: "Debit", align: "right" },
          { label: "Credit", align: "right" },
          { label: "Balance", align: "right" },
        ],
        rows,
        footer: [["", "", "", "Closing balance", fmt(totalDr), fmt(totalCr), fmt(running)]],
      },
      {
        kind: "note",
        text:
          `${lines.length} ledger line(s) in this period. Balance is on the account's normal side ` +
          `(${account.normalBalance === "DEBIT" ? "debit" : "credit"}). ` +
          "Opening balance includes the account's opening balance and all entries before the period. " +
          "Reversed vouchers and their reversal vouchers are both listed and net to zero.",
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Trial balance
// ---------------------------------------------------------------------------

export async function buildTrialBalance(db: Tx, period: ReportPeriod): Promise<ReportDocument> {
  const [company, balances] = await Promise.all([companyName(db), loadBalances(db, period)]);
  let totalDr = 0;
  let totalCr = 0;
  const rows: string[][] = [];
  for (const r of balances.rows) {
    if (r.cumNet === 0) continue;
    const debit = r.cumNet > 0 ? r.cumNet : 0;
    const credit = r.cumNet < 0 ? -r.cumNet : 0;
    totalDr += debit;
    totalCr += credit;
    rows.push([r.code, r.name, debit ? fmt(debit) : "", credit ? fmt(credit) : ""]);
  }
  const balanced = totalDr === totalCr;

  return {
    title: "Trial Balance",
    subtitle: period.asOfText,
    meta: baseMeta(company, period),
    blocks: [
      {
        kind: "table",
        columns: [
          { label: "Code" },
          { label: "Account" },
          { label: "Debit", align: "right" },
          { label: "Credit", align: "right" },
        ],
        rows,
        footer: [["", "Total", fmt(totalDr), fmt(totalCr)]],
        emptyText: "No balances to report. Post vouchers first.",
      },
      {
        kind: "note",
        text: balanced
          ? `Debits equal credits at ${fmt(totalDr)}. Closing balances include opening balances and all vouchers up to the as-of date.`
          : `Out of balance by ${fmt(Math.abs(totalDr - totalCr))}. Check the account opening balances.`,
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Shared P&L grouping
// ---------------------------------------------------------------------------

type PnlGroups = {
  revenue: BalanceRow[];
  contraRevenue: BalanceRow[];
  cogs: BalanceRow[];
  otherIncome: BalanceRow[];
  expenses: BalanceRow[];
  revenueTotal: number;
  discountTotal: number;
  netSales: number;
  cogsTotal: number;
  grossProfit: number;
  otherIncomeTotal: number;
  expensesTotal: number;
  netProfit: number;
};

function pnlGroups(rows: BalanceRow[]): PnlGroups {
  const nonzero = (r: BalanceRow) => r.periodNormal !== 0;
  const revenue = rows.filter((r) => r.type === "INCOME" && r.classification === "REVENUE" && nonzero(r));
  const contraRevenue = rows.filter((r) => r.classification === "CONTRA_REVENUE" && nonzero(r));
  const cogs = rows.filter((r) => r.type === "COGS" && nonzero(r));
  const otherIncome = rows.filter(
    (r) =>
      r.type === "INCOME" &&
      r.classification !== "REVENUE" &&
      r.classification !== "CONTRA_REVENUE" &&
      nonzero(r),
  );
  const expenses = rows.filter((r) => r.type === "EXPENSE" && nonzero(r));

  const revenueTotal = sum(revenue);
  const discountTotal = sum(contraRevenue);
  const netSales = revenueTotal - discountTotal;
  const cogsTotal = sum(cogs);
  const grossProfit = netSales - cogsTotal;
  const otherIncomeTotal = sum(otherIncome);
  const expensesTotal = sum(expenses);
  const netProfit = grossProfit + otherIncomeTotal - expensesTotal;

  return {
    revenue,
    contraRevenue,
    cogs,
    otherIncome,
    expenses,
    revenueTotal,
    discountTotal,
    netSales,
    cogsTotal,
    grossProfit,
    otherIncomeTotal,
    expensesTotal,
    netProfit,
  };
}

// ---------------------------------------------------------------------------
// Trading account
// ---------------------------------------------------------------------------

export async function buildTradingAccount(db: Tx, period: ReportPeriod): Promise<ReportDocument> {
  const [company, balances] = await Promise.all([companyName(db), loadBalances(db, period)]);
  const g = pnlGroups(balances.rows);

  const rows: ReportLineRow[] = [{ label: "Sales", value: "", bold: true }];
  for (const r of g.revenue) rows.push({ label: `${r.code} ${r.name}`, value: fmt(r.periodNormal), indent: true });
  rows.push({ label: "Total sales", value: fmt(g.revenueTotal) });
  rows.push({ label: "Less: Discount allowed", value: fmt(g.discountTotal) });
  rows.push({ label: "Net sales", value: fmt(g.netSales), bold: true });
  rows.push({ label: "Cost of goods sold", value: "", bold: true });
  for (const r of g.cogs) rows.push({ label: `${r.code} ${r.name}`, value: fmt(r.periodNormal), indent: true });
  rows.push({ label: "Total cost of goods sold", value: fmt(g.cogsTotal) });
  rows.push({ label: "Gross profit", value: fmt(g.grossProfit), bold: true });
  rows.push({ label: "Gross profit margin", value: percentText(g.grossProfit, g.netSales) });

  const blocks: ReportBlock[] = [{ kind: "lines", rows }];
  if (g.revenueTotal === 0 && g.cogsTotal === 0 && g.discountTotal === 0) {
    blocks.push({ kind: "note", text: "No trading activity (sales or direct costs) in this period." });
  } else {
    blocks.push({
      kind: "note",
      text: "Trading account covers revenue accounts (4000, 4100), discount allowed (contra-revenue), and direct cost / COGS accounts.",
    });
  }

  return {
    title: "Trading Account",
    subtitle: period.rangeText,
    meta: baseMeta(company, period),
    blocks,
  };
}

// ---------------------------------------------------------------------------
// Profit & loss
// ---------------------------------------------------------------------------

export async function buildProfitLoss(db: Tx, period: ReportPeriod): Promise<ReportDocument> {
  const [company, balances] = await Promise.all([companyName(db), loadBalances(db, period)]);
  const g = pnlGroups(balances.rows);

  const tradingRows: ReportLineRow[] = [];
  for (const r of g.revenue) tradingRows.push({ label: `${r.code} ${r.name}`, value: fmt(r.periodNormal), indent: true });
  tradingRows.push({ label: "Total sales", value: fmt(g.revenueTotal) });
  tradingRows.push({ label: "Less: Discount allowed", value: fmt(g.discountTotal) });
  tradingRows.push({ label: "Net sales", value: fmt(g.netSales), bold: true });
  for (const r of g.cogs) tradingRows.push({ label: `${r.code} ${r.name}`, value: fmt(r.periodNormal), indent: true });
  tradingRows.push({ label: "Total cost of goods sold", value: fmt(g.cogsTotal) });
  tradingRows.push({ label: "Gross profit", value: fmt(g.grossProfit), bold: true });

  const otherRows: ReportLineRow[] = g.otherIncome.map((r) => ({
    label: `${r.code} ${r.name}`,
    value: fmt(r.periodNormal),
    indent: true,
  }));
  if (otherRows.length === 0) otherRows.push({ label: "No other income", value: fmt(0) });
  otherRows.push({ label: "Total other income", value: fmt(g.otherIncomeTotal), bold: true });

  const expenseRows: ReportLineRow[] = g.expenses.map((r) => ({
    label: `${r.code} ${r.name}`,
    value: fmt(r.periodNormal),
    indent: true,
  }));
  if (expenseRows.length === 0) expenseRows.push({ label: "No operating expenses", value: fmt(0) });
  expenseRows.push({ label: "Total operating expenses", value: fmt(g.expensesTotal), bold: true });

  return {
    title: "Profit & Loss Account",
    subtitle: period.rangeText,
    meta: baseMeta(company, period),
    blocks: [
      { kind: "heading", text: "Trading account" },
      { kind: "lines", rows: tradingRows },
      { kind: "heading", text: "Other income" },
      { kind: "lines", rows: otherRows },
      { kind: "heading", text: "Operating expenses" },
      { kind: "lines", rows: expenseRows },
      { kind: "heading", text: "Result" },
      {
        kind: "lines",
        rows: [
          { label: "Gross profit", value: fmt(g.grossProfit) },
          { label: "Add: Other income", value: fmt(g.otherIncomeTotal) },
          { label: "Less: Operating expenses", value: fmt(g.expensesTotal) },
          { label: "Net profit / (loss)", value: fmt(g.netProfit), bold: true },
          { label: "Net profit margin", value: percentText(g.netProfit, g.netSales) },
        ],
      },
      {
        kind: "note",
        text: "Profit & loss is prepared from posted vouchers for the period. VAT/TDS is not calculated by the app yet.",
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Balance sheet
// ---------------------------------------------------------------------------

export async function buildBalanceSheet(db: Tx, period: ReportPeriod): Promise<ReportDocument> {
  const [company, balances] = await Promise.all([companyName(db), loadBalances(db, period)]);
  const rows = balances.rows;
  const nz = (r: BalanceRow) => r.cumNet !== 0;

  // Asset contributions are debit-positive (contra-assets are negative).
  const currentAssets = rows.filter((r) => r.type === "ASSET" && r.classification === "CURRENT_ASSET" && nz(r));
  const nonCurrentAssets = rows.filter((r) => r.type === "ASSET" && r.classification === "NON_CURRENT_ASSET" && nz(r));
  const contraAssets = rows.filter((r) => r.type === "ASSET" && r.classification === "CONTRA_ASSET" && nz(r));
  const assetRows = [...currentAssets, ...nonCurrentAssets, ...contraAssets];
  const totalAssets = assetRows.reduce((acc, r) => acc + r.cumNet, 0);

  const currentLiabilities = rows.filter((r) => r.type === "LIABILITY" && r.classification === "CURRENT_LIABILITY" && nz(r));
  const nonCurrentLiabilities = rows.filter((r) => r.type === "LIABILITY" && r.classification === "NON_CURRENT_LIABILITY" && nz(r));
  const liabilityRows = [...currentLiabilities, ...nonCurrentLiabilities];
  const totalLiabilities = liabilityRows.reduce((acc, r) => acc + r.closingNormal, 0);

  const equityRows = rows.filter((r) => r.type === "EQUITY" && nz(r));
  const totalEquityAccounts = equityRows.reduce((acc, r) => acc + r.closingNormal, 0);
  // Income, COGS and expense accounts are not closed yet; their net is added to equity.
  const earnings = -rows
    .filter((r) => r.type === "INCOME" || r.type === "COGS" || r.type === "EXPENSE")
    .reduce((acc, r) => acc + r.cumNet, 0);
  const totalEquity = totalEquityAccounts + earnings;
  const totalLiabilitiesAndEquity = totalLiabilities + totalEquity;
  const difference = totalAssets - totalLiabilitiesAndEquity;
  const balanced = difference === 0;

  const assetLines: ReportLineRow[] = [];
  if (currentAssets.length) {
    assetLines.push({ label: "Current assets", value: "", bold: true });
    for (const r of currentAssets) assetLines.push({ label: `${r.code} ${r.name}`, value: fmt(r.cumNet), indent: true });
  }
  if (nonCurrentAssets.length) {
    assetLines.push({ label: "Non-current assets", value: "", bold: true });
    for (const r of nonCurrentAssets) assetLines.push({ label: `${r.code} ${r.name}`, value: fmt(r.cumNet), indent: true });
  }
  if (contraAssets.length) {
    assetLines.push({ label: "Less: Contra assets", value: "", bold: true });
    for (const r of contraAssets) assetLines.push({ label: `${r.code} ${r.name}`, value: fmt(r.cumNet), indent: true });
  }
  if (assetLines.length === 0) assetLines.push({ label: "No asset balances", value: fmt(0) });
  assetLines.push({ label: "Total assets", value: fmt(totalAssets), bold: true });

  const liabilityLines: ReportLineRow[] = [];
  if (currentLiabilities.length) {
    liabilityLines.push({ label: "Current liabilities", value: "", bold: true });
    for (const r of currentLiabilities) liabilityLines.push({ label: `${r.code} ${r.name}`, value: fmt(r.closingNormal), indent: true });
  }
  if (nonCurrentLiabilities.length) {
    liabilityLines.push({ label: "Non-current liabilities", value: "", bold: true });
    for (const r of nonCurrentLiabilities) liabilityLines.push({ label: `${r.code} ${r.name}`, value: fmt(r.closingNormal), indent: true });
  }
  if (liabilityLines.length === 0) liabilityLines.push({ label: "No liability balances", value: fmt(0) });
  liabilityLines.push({ label: "Total liabilities", value: fmt(totalLiabilities), bold: true });

  const equityLines: ReportLineRow[] = equityRows.map((r) => ({
    label: `${r.code} ${r.name}`,
    value: fmt(r.closingNormal),
    indent: true,
  }));
  equityLines.push({ label: "Unclosed profit / (loss) to date", value: fmt(earnings), indent: true });
  equityLines.push({ label: "Total equity", value: fmt(totalEquity), bold: true });

  return {
    title: "Balance Sheet",
    subtitle: period.asOfText,
    meta: baseMeta(company, period),
    blocks: [
      { kind: "heading", text: "Assets" },
      { kind: "lines", rows: assetLines },
      { kind: "heading", text: "Liabilities" },
      { kind: "lines", rows: liabilityLines },
      { kind: "heading", text: "Equity" },
      { kind: "lines", rows: equityLines },
      { kind: "heading", text: "Balance check" },
      {
        kind: "lines",
        rows: [
          { label: "Total assets", value: fmt(totalAssets) },
          { label: "Total liabilities and equity", value: fmt(totalLiabilitiesAndEquity) },
          { label: "Difference", value: fmt(difference), bold: true },
        ],
      },
      {
        kind: "note",
        text: balanced
          ? "Assets equal liabilities plus equity. The balance sheet is balanced."
          : "The balance sheet does not balance. Check account opening balances and posted vouchers.",
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Cash flow statement (direct method)
// ---------------------------------------------------------------------------

type CashFlowRow = { date: string; voucher: string; description: string; amount: number };

export async function buildCashFlow(db: Tx, period: ReportPeriod): Promise<ReportDocument> {
  const [company, balances, vouchers] = await Promise.all([
    companyName(db),
    loadBalances(db, period),
    db.voucher.findMany({
      where: { adDate: { gte: period.from, lte: period.to } },
      orderBy: [{ adDate: "asc" }, { voucherNo: "asc" }],
      include: {
        lines: {
          include: {
            account: {
              select: {
                code: true,
                name: true,
                type: true,
                classification: true,
                isCash: true,
                isBank: true,
                isTill: true,
              },
            },
          },
        },
      },
    }),
  ]);

  const isCashAccount = (a: { isCash: boolean; isBank: boolean; isTill: boolean }) =>
    a.isCash || a.isBank || a.isTill;

  const operating: CashFlowRow[] = [];
  const investing: CashFlowRow[] = [];
  const financing: CashFlowRow[] = [];

  for (const v of vouchers) {
    let cashDelta = 0;
    let nonCashInvesting = false;
    let nonCashFinancing = false;
    for (const l of v.lines) {
      if (isCashAccount(l.account)) {
        cashDelta += l.debitPaisa - l.creditPaisa;
      } else {
        if (l.account.classification === "NON_CURRENT_ASSET") nonCashInvesting = true;
        if (l.account.type === "EQUITY" || l.account.classification === "NON_CURRENT_LIABILITY") {
          nonCashFinancing = true;
        }
      }
    }
    if (cashDelta === 0) continue; // internal cash/bank transfers net to zero
    const statusSuffix =
      v.status === "REVERSED" ? " (reversed)" : v.type === "REVERSAL" ? " (reversal)" : "";
    const row: CashFlowRow = {
      date: formatBsReadable(v.bsDate),
      voucher: `${v.voucherNo}${statusSuffix}`,
      description: v.narration || voucherTypeLabel(v.type),
      amount: cashDelta,
    };
    if (nonCashInvesting) investing.push(row);
    else if (nonCashFinancing) financing.push(row);
    else operating.push(row);
  }

  const cashBalances = balances.rows.filter(isCashAccount);
  const opening = cashBalances.reduce((acc, r) => acc + r.openingNet, 0);
  const closingLedger = cashBalances.reduce((acc, r) => acc + r.cumNet, 0);

  const totalOf = (rows: CashFlowRow[]) => rows.reduce((acc, r) => acc + r.amount, 0);
  const operatingTotal = totalOf(operating);
  const investingTotal = totalOf(investing);
  const financingTotal = totalOf(financing);
  const netChange = operatingTotal + investingTotal + financingTotal;
  const closing = opening + netChange;

  const sectionBlocks = (
    label: string,
    rows: CashFlowRow[],
    total: number,
    emptyText: string,
  ): ReportBlock[] => {
    if (rows.length === 0) {
      return [{ kind: "heading", text: label }, { kind: "note", text: emptyText }];
    }
    return [
      { kind: "heading", text: label },
      {
        kind: "table",
        columns: [
          { label: "Date (BS)" },
          { label: "Voucher" },
          { label: "Description" },
          { label: "Amount", align: "right" },
        ],
        rows: rows.map((r) => [r.date, r.voucher, r.description, fmt(r.amount)]),
        footer: [["", "", `Net cash from ${label.toLowerCase()}`, fmt(total)]],
      },
    ];
  };

  return {
    title: "Cash Flow Statement",
    subtitle: period.rangeText,
    meta: baseMeta(company, period),
    blocks: [
      ...sectionBlocks("Operating activities", operating, operatingTotal, "No operating cash movements in this period."),
      ...sectionBlocks("Investing activities", investing, investingTotal, "No investing cash movements in this period."),
      ...sectionBlocks("Financing activities", financing, financingTotal, "No financing cash movements in this period."),
      { kind: "heading", text: "Net change in cash and bank" },
      {
        kind: "lines",
        rows: [
          { label: "Net increase / (decrease) in cash and bank", value: fmt(netChange), bold: true },
          { label: "Opening cash and bank balance", value: fmt(opening) },
          { label: "Closing cash and bank balance", value: fmt(closing), bold: true },
        ],
      },
      {
        kind: "note",
        text:
          "Direct method: cash and bank lines are grouped by voucher. Transfers between cash and bank accounts net to zero and are excluded. Reversed vouchers and their reversals are listed separately and net to zero. " +
          (closing === closingLedger
            ? "Closing balance agrees with the cash and bank ledgers."
            : `Check: the cash and bank ledgers show ${fmt(closingLedger)}.`),
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Aging report (receivables and payables)
// ---------------------------------------------------------------------------

type AgingRow = { partyId: string; buckets: [number, number, number, number]; total: number };

function buildAgingRows(
  lines: Array<{ partyId: string | null; debitPaisa: number; creditPaisa: number; voucher: { adDate: Date } }>,
  invoiceSide: "debit" | "credit",
  asOf: Date,
): AgingRow[] {
  const openByParty = new Map<string, Array<{ date: Date; open: number }>>();
  for (const line of lines) {
    if (!line.partyId) continue;
    const list = openByParty.get(line.partyId) ?? [];
    openByParty.set(line.partyId, list);
    const invoiceAmount = invoiceSide === "debit" ? line.debitPaisa : line.creditPaisa;
    const settleAmount = invoiceSide === "debit" ? line.creditPaisa : line.debitPaisa;
    if (invoiceAmount > 0) {
      list.push({ date: line.voucher.adDate, open: invoiceAmount });
    }
    if (settleAmount > 0) {
      let remaining = settleAmount;
      for (const inv of list) {
        if (remaining <= 0) break;
        const take = Math.min(inv.open, remaining);
        inv.open -= take;
        remaining -= take;
      }
    }
  }

  const result: AgingRow[] = [];
  for (const [partyId, invoices] of openByParty) {
    const buckets: [number, number, number, number] = [0, 0, 0, 0];
    let total = 0;
    for (const inv of invoices) {
      if (inv.open <= 0) continue;
      const days = Math.max(0, Math.floor((asOf.getTime() - inv.date.getTime()) / 86_400_000));
      const bucket = days <= 30 ? 0 : days <= 60 ? 1 : days <= 90 ? 2 : 3;
      buckets[bucket] += inv.open;
      total += inv.open;
    }
    if (total > 0) result.push({ partyId, buckets, total });
  }
  return result.sort((a, b) => b.total - a.total);
}

export async function buildAging(db: Tx, period: ReportPeriod): Promise<ReportDocument> {
  // Age open items as of the period end, but never later than today
  // (a current fiscal year ends in the future, which would over-age every invoice).
  const today = nepalToday();
  const asOf = period.to.getTime() > today.getTime() ? today : period.to;
  const [company, arLines, apLines, customers, vendors] = await Promise.all([
    companyName(db),
    db.voucherLine.findMany({
      where: {
        partyType: "CUSTOMER",
        account: { code: CODES.RECEIVABLE },
        voucher: { adDate: { lte: asOf } },
      },
      select: { partyId: true, debitPaisa: true, creditPaisa: true, voucher: { select: { adDate: true } } },
      orderBy: [{ voucher: { adDate: "asc" } }],
    }),
    db.voucherLine.findMany({
      where: {
        partyType: "VENDOR",
        account: { code: CODES.PAYABLE },
        voucher: { adDate: { lte: asOf } },
      },
      select: { partyId: true, debitPaisa: true, creditPaisa: true, voucher: { select: { adDate: true } } },
      orderBy: [{ voucher: { adDate: "asc" } }],
    }),
    db.customer.findMany({ select: { id: true, name: true, phone: true } }),
    db.vendor.findMany({ select: { id: true, name: true, phone: true } }),
  ]);

  const customerById = new Map(customers.map((c) => [c.id, c]));
  const vendorById = new Map(vendors.map((v) => [v.id, v]));

  const makeTable = (
    agingRows: AgingRow[],
    lookup: Map<string, { name: string; phone: string }>,
  ): { rows: string[][]; footer: string[][]; totals: [number, number, number, number, number] } => {
    const totals: [number, number, number, number, number] = [0, 0, 0, 0, 0];
    const rows = agingRows.map((a) => {
      const party = lookup.get(a.partyId);
      const cells = a.buckets.map((b, i) => {
        totals[i] += b;
        return b > 0 ? fmt(b) : "—";
      });
      totals[4] += a.total;
      return [
        party?.name ?? "Unknown party",
        party?.phone || "—",
        ...cells,
        fmt(a.total),
      ];
    });
    return {
      rows,
      footer: [["Total", "", fmt(totals[0]), fmt(totals[1]), fmt(totals[2]), fmt(totals[3]), fmt(totals[4])]],
      totals,
    };
  };

  const arAging = buildAgingRows(arLines, "debit", asOf);
  const apAging = buildAgingRows(apLines, "credit", asOf);
  const arTable = makeTable(arAging, customerById);
  const apTable = makeTable(apAging, vendorById);

  // Overdue bills: open credit bills whose saved due date is before the report date.
  const [arBills, apBills] = await Promise.all([
    loadOpenBills(db, { partyType: "CUSTOMER", asOf, today: asOf }),
    loadOpenBills(db, { partyType: "VENDOR", asOf, today: asOf }),
  ]);
  const overdueRows = (
    bills: Awaited<ReturnType<typeof loadOpenBills>>,
    lookup: Map<string, { name: string }>,
  ): string[][] =>
    bills
      .filter((b) => b.dueDate && b.overdueDays > 0)
      .map((b) => [
        lookup.get(b.partyId)?.name ?? "Unknown party",
        b.docNo,
        formatBsReadable(adToBs(b.docDate)),
        b.dueBsDate ? formatBsReadable(b.dueBsDate) : formatBsReadable(adToBs(b.dueDate as Date)),
        String(b.overdueDays),
        fmt(b.openPaisa),
      ]);
  const arOverdue = overdueRows(arBills, customerById);
  const apOverdue = overdueRows(apBills, vendorById);
  const overdueColumns = [
    { label: "Party" },
    { label: "Bill no." },
    { label: "Bill date (BS)" },
    { label: "Due date (BS)" },
    { label: "Days overdue", align: "right" as const },
    { label: "Unpaid", align: "right" as const },
  ];
  const overdueBlocks: ReportBlock[] = [];
  if (arOverdue.length > 0 || apOverdue.length > 0) {
    overdueBlocks.push(
      { kind: "heading", text: "Overdue customer bills (past due date)" },
      { kind: "table", columns: overdueColumns, rows: arOverdue, emptyText: "No overdue customer bills." },
      { kind: "heading", text: "Overdue vendor bills (past due date)" },
      { kind: "table", columns: overdueColumns, rows: apOverdue, emptyText: "No overdue vendor bills." },
    );
  }

  const columns = [
    { label: "Party" },
    { label: "Phone" },
    { label: "0-30 days", align: "right" as const },
    { label: "31-60 days", align: "right" as const },
    { label: "61-90 days", align: "right" as const },
    { label: "90+ days", align: "right" as const },
    { label: "Total", align: "right" as const },
  ];

  return {
    title: "Aging Report",
    subtitle: `As of ${formatBsReadable(adToBs(asOf))} BS (${formatAdDate(asOf)} AD)`,
    meta: baseMeta(company, period),
    blocks: [
      { kind: "heading", text: "Customer receivables aging" },
      {
        kind: "table",
        columns,
        rows: arTable.rows,
        footer: arAging.length ? arTable.footer : undefined,
        emptyText: "No outstanding customer dues as of this date.",
      },
      { kind: "heading", text: "Vendor payables aging" },
      {
        kind: "table",
        columns,
        rows: apTable.rows,
        footer: apAging.length ? apTable.footer : undefined,
        emptyText: "No outstanding vendor payables as of this date.",
      },
      ...overdueBlocks,
      {
        kind: "note",
        text: "Invoices are aged from their voucher date as of the as-of date. Receipts and payments are applied to the oldest invoice first. Overdue bills are open credit bills past their saved due date (bill date plus credit days; 0 = due on bill date).",
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// MIS summary
// ---------------------------------------------------------------------------

export async function buildMis(db: Tx, period: ReportPeriod): Promise<ReportDocument> {
  const [company, sales, balances] = await Promise.all([
    companyName(db),
    db.sale.findMany({
      where: {
        adDate: { gte: period.from, lte: period.to },
        voucher: { status: { not: "REVERSED" } },
      },
      orderBy: [{ adDate: "asc" }, { createdAt: "asc" }],
      include: {
        payments: { include: { bankAccount: { select: { name: true } } } },
        items: true,
      },
    }),
    loadBalances(db, period),
  ]);

  let grossSales = 0;
  let discounts = 0;
  let netSales = 0;
  const byDay = new Map<string, { bills: number; net: number; cogs: number }>();
  const paymentMix = new Map<string, number>();
  const byItem = new Map<
    string,
    { name: string; unit: string; qtyMilli: number; revenue: number; cost: number }
  >();
  const byCategory = new Map<string, number>();
  const soldItemIds = [...new Set(sales.flatMap((s) => s.items.map((i) => i.itemId)))];
  const categoryByItem = new Map<string, string>();
  if (soldItemIds.length > 0) {
    const itemCategories = await db.item.findMany({
      where: { id: { in: soldItemIds } },
      select: { id: true, category: { select: { name: true } } },
    });
    for (const row of itemCategories) {
      if (row.category?.name) categoryByItem.set(row.id, row.category.name);
    }
  }

  for (const s of sales) {
    grossSales += s.subtotalPaisa;
    discounts += s.discountPaisa;
    netSales += s.totalPaisa;

    const day = byDay.get(s.bsDate) ?? { bills: 0, net: 0, cogs: 0 };
    day.bills += 1;
    day.net += s.totalPaisa;
    day.cogs += s.costTotalPaisa;
    byDay.set(s.bsDate, day);

    for (const p of s.payments) {
      const label = paymentModeLabel(p.mode, p.bankAccount?.name);
      paymentMix.set(label, (paymentMix.get(label) ?? 0) + p.amountPaisa);
    }

    for (const item of s.items) {
      const entry = byItem.get(item.itemId) ?? {
        name: item.itemName,
        unit: item.unit,
        qtyMilli: 0,
        revenue: 0,
        cost: 0,
      };
      entry.qtyMilli += item.qtyMilli;
      entry.revenue += item.lineTotalPaisa;
      entry.cost += item.costPaisa;
      byItem.set(item.itemId, entry);
      const categoryName =
        categoryByItem.get(item.itemId) ?? (item.kind === "SERVICE" ? "Services" : "Retail products");
      byCategory.set(categoryName, (byCategory.get(categoryName) ?? 0) + item.lineTotalPaisa);
    }
  }

  const bills = sales.length;
  // Use the ledger COGS total so gross profit and net profit match the P&L
  // (includes salon consumables used and other direct costs, not only POS bill cost).
  const cogs = balances.rows
    .filter((r) => r.type === "COGS")
    .reduce((acc, r) => acc + r.periodNormal, 0);
  const grossProfit = netSales - cogs;
  const avgBill = bills > 0 ? Math.floor((netSales + Math.floor(bills / 2)) / bills) : 0;

  const expenseRows = balances.rows.filter((r) => r.type === "EXPENSE" && r.periodNormal !== 0);
  const expensesTotal = expenseRows.reduce((acc, r) => acc + r.periodNormal, 0);
  const otherIncomeTotal = balances.rows
    .filter((r) => r.type === "INCOME" && r.classification === "OTHER_INCOME")
    .reduce((acc, r) => acc + r.periodNormal, 0);
  const netProfit = grossProfit + otherIncomeTotal - expensesTotal;

  const dayRows = [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([bsDate, d]) => [
      formatBsReadable(bsDate),
      String(d.bills),
      fmt(d.net),
      fmt(d.cogs),
      fmt(d.net - d.cogs),
    ]);

  const paymentRows = [...paymentMix.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([label, amount]) => [label, fmt(amount), percentText(amount, netSales)]);

  const itemRows = [...byItem.values()]
    .sort((a, b) => b.revenue - a.revenue || b.qtyMilli - a.qtyMilli)
    .slice(0, 10)
    .map((i) => [
      i.name,
      `${formatQtyFromMilli(i.qtyMilli)} ${i.unit}`,
      fmt(i.revenue),
      fmt(i.cost),
      fmt(i.revenue - i.cost),
    ]);

  const categoryRows = [...byCategory.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, revenue]) => [name, fmt(revenue), percentText(revenue, grossSales)]);

  return {
    title: "Management Information Summary (MIS)",
    subtitle: period.rangeText,
    meta: baseMeta(company, period),
    blocks: [
      { kind: "heading", text: "Key figures" },
      {
        kind: "lines",
        rows: [
          { label: "Bills (sales count)", value: String(bills) },
          { label: "Gross sales", value: fmt(grossSales) },
          { label: "Less: Discounts given", value: fmt(discounts) },
          { label: "Net sales", value: fmt(netSales), bold: true },
          { label: "Cost of goods sold", value: fmt(cogs) },
          { label: "Gross profit", value: fmt(grossProfit), bold: true },
          { label: "Gross margin", value: percentText(grossProfit, netSales) },
          { label: "Other income", value: fmt(otherIncomeTotal) },
          { label: "Operating expenses", value: fmt(expensesTotal) },
          { label: "Net profit / (loss)", value: fmt(netProfit), bold: true },
          { label: "Net margin", value: percentText(netProfit, netSales) },
          { label: "Average bill value", value: fmt(avgBill) },
        ],
      },
      { kind: "heading", text: "Sales by day" },
      {
        kind: "table",
        columns: [
          { label: "Date (BS)" },
          { label: "Bills", align: "right" },
          { label: "Net sales", align: "right" },
          { label: "COGS", align: "right" },
          { label: "Gross profit", align: "right" },
        ],
        rows: dayRows,
        footer: dayRows.length
          ? [["Total", String(bills), fmt(netSales), fmt(cogs), fmt(grossProfit)]]
          : undefined,
        emptyText: "No sales in this period.",
      },
      { kind: "heading", text: "Payment mix" },
      {
        kind: "table",
        columns: [{ label: "Payment mode" }, { label: "Amount", align: "right" }, { label: "Share", align: "right" }],
        rows: paymentRows,
        footer: paymentRows.length ? [["Total", fmt(netSales), "100.00%"]] : undefined,
        emptyText: "No payments collected in this period.",
      },
      { kind: "heading", text: "Sales by category" },
      {
        kind: "table",
        columns: [{ label: "Category" }, { label: "Revenue (gross)", align: "right" }, { label: "Share", align: "right" }],
        rows: grossSales > 0 ? categoryRows : [],
        footer: grossSales > 0 ? [["Total", fmt(grossSales), "100.00%"]] : undefined,
        emptyText: "No item sales in this period.",
      },
      { kind: "heading", text: "Top items by revenue" },
      {
        kind: "table",
        columns: [
          { label: "Item" },
          { label: "Qty", align: "right" },
          { label: "Revenue", align: "right" },
          { label: "Cost", align: "right" },
          { label: "Margin", align: "right" },
        ],
        rows: itemRows,
        emptyText: "No items sold in this period.",
      },
      { kind: "heading", text: "Operating expenses" },
      {
        kind: "table",
        columns: [{ label: "Account" }, { label: "Amount", align: "right" }],
        rows: expenseRows.map((r) => [`${r.code} ${r.name}`, fmt(r.periodNormal)]),
        footer: [["Total operating expenses", fmt(expensesTotal)]],
        emptyText: "No operating expenses posted in this period.",
      },
      {
        kind: "note",
        text: "Revenue figures come from POS bills; reversed bills are excluded. COGS comes from the COGS ledger accounts and includes weighted average cost and salon consumables used. Item revenue is before bill-level discounts.",
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// VAT summary
// ---------------------------------------------------------------------------

export async function buildVatSummary(db: Tx, period: ReportPeriod): Promise<ReportDocument> {
  const dateWhere = { gte: period.from, lte: period.to };
  const [company, companyProfile, sales, salesReturns, purchases, purchaseReturns, balances] =
    await Promise.all([
      companyName(db),
      db.companyProfile.findUnique({ where: { id: 1 } }),
      db.sale.findMany({
        where: { adDate: dateWhere, voucher: { status: { not: "REVERSED" } } },
        orderBy: [{ adDate: "asc" }, { createdAt: "asc" }],
      }),
      db.salesReturn.findMany({
        where: { adDate: dateWhere, voucher: { status: { not: "REVERSED" } } },
        orderBy: [{ adDate: "asc" }, { createdAt: "asc" }],
      }),
      db.purchase.findMany({
        where: { adDate: dateWhere, voucher: { status: { not: "REVERSED" } } },
        include: { vendor: { select: { name: true } } },
        orderBy: [{ adDate: "asc" }, { createdAt: "asc" }],
      }),
      db.purchaseReturn.findMany({
        where: { adDate: dateWhere, voucher: { status: { not: "REVERSED" } } },
        include: { vendor: { select: { name: true } } },
        orderBy: [{ adDate: "asc" }, { createdAt: "asc" }],
      }),
      loadBalances(db, period),
    ]);

  let salesTaxable = 0;
  let salesVat = 0;
  const salesRows: string[][] = [];
  for (const s of sales) {
    const taxable = s.totalPaisa - s.vatPaisa;
    salesTaxable += taxable;
    salesVat += s.vatPaisa;
    salesRows.push([
      s.invoiceNo,
      formatBsReadable(s.bsDate),
      fmt(taxable),
      s.vatRatePercent > 0 ? `${s.vatRatePercent}%` : "—",
      fmt(s.vatPaisa),
      fmt(s.totalPaisa),
    ]);
  }
  let returnTaxable = 0;
  let returnVat = 0;
  const returnRows: string[][] = [];
  for (const r of salesReturns) {
    const taxable = r.totalPaisa - r.vatPaisa;
    returnTaxable += taxable;
    returnVat += r.vatPaisa;
    returnRows.push([
      r.returnNo,
      formatBsReadable(r.bsDate),
      fmt(-taxable),
      fmt(-r.vatPaisa),
      fmt(-r.totalPaisa),
    ]);
  }
  let purchaseTaxable = 0;
  let purchaseVat = 0;
  const purchaseRows: string[][] = [];
  for (const p of purchases) {
    const taxable = p.totalPaisa - p.vatPaisa;
    purchaseTaxable += taxable;
    purchaseVat += p.vatPaisa;
    purchaseRows.push([
      p.purchaseNo,
      formatBsReadable(p.bsDate),
      p.vendor.name,
      fmt(taxable),
      p.vatRatePercent > 0 ? `${p.vatRatePercent}%` : "—",
      fmt(p.vatPaisa),
      fmt(p.totalPaisa),
    ]);
  }
  let purchaseReturnTaxable = 0;
  let purchaseReturnVat = 0;
  const purchaseReturnRows: string[][] = [];
  for (const r of purchaseReturns) {
    const taxable = r.totalPaisa - r.vatPaisa;
    purchaseReturnTaxable += taxable;
    purchaseReturnVat += r.vatPaisa;
    purchaseReturnRows.push([
      r.returnNo,
      formatBsReadable(r.bsDate),
      r.vendor.name,
      fmt(-taxable),
      fmt(-r.vatPaisa),
      fmt(-r.totalPaisa),
    ]);
  }

  const netOutputVat = salesVat - returnVat;
  const netInputVat = purchaseVat - purchaseReturnVat;
  const netPayable = netOutputVat - netInputVat;
  const vatAccount = balances.rows.find((r) => r.code === CODES.TAX_PAYABLE);
  const rate = companyProfile?.vatRatePercent ?? 0;
  const enabled = companyProfile?.vatEnabled ?? false;

  return {
    title: "VAT Summary",
    subtitle: period.rangeText,
    meta: [
      ...baseMeta(company, period),
      `VAT billing: ${enabled ? `on (${rate}%)` : "off"}${companyProfile?.vatNo ? ` · VAT No. ${companyProfile.vatNo}` : ""}`,
    ],
    blocks: [
      {
        kind: "note",
        text: enabled
          ? "Prices are before VAT. Output VAT is added on sales bills; input VAT is charged on purchases. Both post to account 2200 Duties & Taxes Payable (VAT/TDS)."
          : "VAT billing is currently off in the shop profile. Old VAT bills and purchase VAT, if any, still appear in this report.",
      },
      { kind: "heading", text: "VAT summary" },
      {
        kind: "lines",
        rows: [
          { label: "Output VAT on sales", value: fmt(salesVat) },
          { label: "Less: output VAT on sales returns", value: fmt(returnVat) },
          { label: "Net output VAT", value: fmt(netOutputVat), bold: true },
          { label: "Input VAT on purchases", value: fmt(purchaseVat) },
          { label: "Less: input VAT reversed on purchase returns", value: fmt(purchaseReturnVat) },
          { label: "Net input VAT", value: fmt(netInputVat), bold: true },
          {
            label: netPayable >= 0 ? "Net VAT payable to government" : "Net VAT credit / (refundable)",
            value: fmt(Math.abs(netPayable)),
            bold: true,
          },
          {
            label: `Account 2200 balance at period end (${vatAccount?.name ?? "Duties & Taxes Payable"})`,
            value: vatAccount ? fmt(vatAccount.closingNormal) : "—",
            indent: true,
          },
        ],
      },
      { kind: "heading", text: "Sales VAT" },
      {
        kind: "table",
        columns: [
          { label: "Invoice" },
          { label: "Date (BS)" },
          { label: "Taxable", align: "right" },
          { label: "Rate", align: "right" },
          { label: "VAT", align: "right" },
          { label: "Total", align: "right" },
        ],
        rows: salesRows,
        footer: salesRows.length
          ? [["Total", "", fmt(salesTaxable), "", fmt(salesVat), fmt(salesTaxable + salesVat)]]
          : undefined,
        emptyText: "No sales in this period.",
      },
      { kind: "heading", text: "Sales returns (minus)" },
      {
        kind: "table",
        columns: [
          { label: "Return" },
          { label: "Date (BS)" },
          { label: "Taxable", align: "right" },
          { label: "VAT", align: "right" },
          { label: "Total", align: "right" },
        ],
        rows: returnRows,
        footer: returnRows.length
          ? [["Total", "", fmt(-returnTaxable), fmt(-returnVat), fmt(-(returnTaxable + returnVat))]]
          : undefined,
        emptyText: "No sales returns in this period.",
      },
      { kind: "heading", text: "Purchase VAT (input)" },
      {
        kind: "table",
        columns: [
          { label: "Purchase" },
          { label: "Date (BS)" },
          { label: "Vendor" },
          { label: "Taxable", align: "right" },
          { label: "Rate", align: "right" },
          { label: "VAT", align: "right" },
          { label: "Total", align: "right" },
        ],
        rows: purchaseRows,
        footer: purchaseRows.length
          ? [["Total", "", "", fmt(purchaseTaxable), "", fmt(purchaseVat), fmt(purchaseTaxable + purchaseVat)]]
          : undefined,
        emptyText: "No purchases in this period.",
      },
      { kind: "heading", text: "Purchase returns (minus)" },
      {
        kind: "table",
        columns: [
          { label: "Return" },
          { label: "Date (BS)" },
          { label: "Vendor" },
          { label: "Taxable", align: "right" },
          { label: "VAT", align: "right" },
          { label: "Total", align: "right" },
        ],
        rows: purchaseReturnRows,
        footer: purchaseReturnRows.length
          ? [["Total", "", "", fmt(-purchaseReturnTaxable), fmt(-purchaseReturnVat), fmt(-(purchaseReturnTaxable + purchaseReturnVat))]]
          : undefined,
        emptyText: "No purchase returns in this period.",
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Staff commission
// ---------------------------------------------------------------------------

export async function buildStaffCommission(db: Tx, period: ReportPeriod): Promise<ReportDocument> {
  const [company, sales] = await Promise.all([
    companyName(db),
    db.sale.findMany({
      where: {
        adDate: { gte: period.from, lte: period.to },
        voucher: { status: { not: "REVERSED" } },
      },
      include: { items: { where: { staffId: { not: null } } } },
      orderBy: [{ adDate: "asc" }, { createdAt: "asc" }],
    }),
  ]);

  const byStaff = new Map<
    string,
    { name: string; lines: number; netSales: number; commission: number }
  >();
  let totalNet = 0;
  let totalCommission = 0;
  let totalLines = 0;
  const rowsDetailed: string[][] = [];
  for (const s of sales) {
    for (const item of s.items) {
      const key = item.staffId ?? "unknown";
      const entry = byStaff.get(key) ?? {
        name: item.staffName ?? "Unknown staff",
        lines: 0,
        netSales: 0,
        commission: 0,
      };
      const net = item.lineTotalPaisa - item.discountPaisa;
      entry.lines += 1;
      entry.netSales += net;
      entry.commission += item.commissionPaisa;
      byStaff.set(key, entry);
      totalNet += net;
      totalCommission += item.commissionPaisa;
      totalLines += 1;
      rowsDetailed.push([
        formatBsReadable(s.bsDate),
        s.invoiceNo,
        entry.name,
        item.itemName,
        `${formatQtyFromMilli(item.qtyMilli)} ${item.unit}`,
        fmt(net),
        `${(item.commissionRateBp / 100).toFixed(2)}%`,
        fmt(item.commissionPaisa),
      ]);
    }
  }

  const summaryRows = [...byStaff.values()]
    .sort((a, b) => b.commission - a.commission || a.name.localeCompare(b.name))
    .map((s) => [s.name, String(s.lines), fmt(s.netSales), fmt(s.commission)]);

  return {
    title: "Staff Commission Report",
    subtitle: period.rangeText,
    meta: baseMeta(company, period),
    blocks: [
      { kind: "heading", text: "Commission by staff" },
      {
        kind: "table",
        columns: [
          { label: "Staff" },
          { label: "Lines", align: "right" },
          { label: "Net sales", align: "right" },
          { label: "Commission earned", align: "right" },
        ],
        rows: summaryRows,
        footer: summaryRows.length
          ? [["Total", String(totalLines), fmt(totalNet), fmt(totalCommission)]]
          : undefined,
        emptyText: "No staff-linked sale lines in this period.",
      },
      { kind: "heading", text: "Sale lines" },
      {
        kind: "table",
        columns: [
          { label: "Date (BS)" },
          { label: "Invoice" },
          { label: "Staff" },
          { label: "Item" },
          { label: "Qty", align: "right" },
          { label: "Net sales", align: "right" },
          { label: "Rate", align: "right" },
          { label: "Commission", align: "right" },
        ],
        rows: rowsDetailed,
        footer: rowsDetailed.length
          ? [["Total", "", "", "", "", fmt(totalNet), "", fmt(totalCommission)]]
          : undefined,
        emptyText: "No staff-linked sale lines in this period.",
      },
      {
        kind: "note",
        text: "Commission is calculated on each staff-linked line after line discount, using the staff rate at the time of sale. Earned commission posts to account 6000 Staff Salaries & Commissions and 2150 Staff Commission Payable. Pay staff from the Payments menu or a journal voucher.",
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Payroll register
// ---------------------------------------------------------------------------

export async function buildPayrollRegister(db: Tx, period: ReportPeriod): Promise<ReportDocument> {
  const [company, runs, staffCostLines] = await Promise.all([
    companyName(db),
    db.payrollRun.findMany({
      where: {
        adDate: { gte: period.from, lte: period.to },
        voucher: { status: "POSTED" },
      },
      orderBy: [{ adDate: "asc" }, { payrollNo: "asc" }],
      include: {
        lines: { orderBy: { staffName: "asc" } },
        voucher: { select: { voucherNo: true } },
      },
    }),
    db.voucherLine.findMany({
      where: {
        account: { code: CODES.SALARIES },
        voucher: { adDate: { gte: period.from, lte: period.to } },
      },
      select: { debitPaisa: true, creditPaisa: true },
    }),
  ]);

  const staffCost = staffCostLines.reduce((s, l) => s + l.debitPaisa - l.creditPaisa, 0);
  const runRows: string[][] = [];
  const detailRows: string[][] = [];
  let staffCount = 0;
  let totalBasic = 0;
  let totalAllowance = 0;
  let totalRecovery = 0;
  let totalTds = 0;
  let totalNet = 0;

  for (const run of runs) {
    staffCount += run.lines.length;
    totalBasic += run.basicTotalPaisa;
    totalAllowance += run.allowanceTotalPaisa;
    totalRecovery += run.advanceRecoveryTotalPaisa;
    totalTds += run.tdsTotalPaisa;
    totalNet += run.netTotalPaisa;
    runRows.push([
      run.payrollNo,
      run.periodLabel,
      formatBsReadable(run.bsDate),
      String(run.lines.length),
      fmt(run.basicTotalPaisa),
      fmt(run.allowanceTotalPaisa),
      fmt(run.advanceRecoveryTotalPaisa),
      fmt(run.tdsTotalPaisa),
      fmt(run.netTotalPaisa),
    ]);
    for (const line of run.lines) {
      detailRows.push([
        run.payrollNo,
        run.periodLabel,
        `${line.staffName}${line.staffCode ? ` (${line.staffCode})` : ""}`,
        fmt(line.basicSalaryPaisa),
        fmt(line.allowancePaisa),
        fmt(line.advanceRecoveryPaisa),
        fmt(line.tdsPaisa),
        fmt(line.netSalaryPaisa),
        fmt(line.commissionBalancePaisa),
      ]);
    }
  }

  return {
    title: "Payroll Register",
    subtitle: period.rangeText,
    meta: baseMeta(company, period),
    blocks: [
      {
        kind: "lines",
        rows: [
          { label: "Payroll runs posted", value: String(runs.length) },
          { label: "Staff salary lines", value: String(staffCount) },
          { label: "Basic salary", value: fmt(totalBasic) },
          { label: "Allowance / bonus", value: fmt(totalAllowance) },
          { label: "Advance recovered", value: fmt(totalRecovery) },
          { label: "TDS withheld", value: fmt(totalTds) },
          { label: "Net salary payable", value: fmt(totalNet), bold: true },
          { label: "Total staff cost in ledger (6000, salary + commission)", value: fmt(staffCost), bold: true },
        ],
      },
      { kind: "heading", text: "Payroll runs" },
      {
        kind: "table",
        columns: [
          { label: "Payroll no." },
          { label: "Period" },
          { label: "Posted (BS)" },
          { label: "Staff", align: "right" },
          { label: "Basic", align: "right" },
          { label: "Allowance", align: "right" },
          { label: "Advance", align: "right" },
          { label: "TDS", align: "right" },
          { label: "Net salary", align: "right" },
        ],
        rows: runRows,
        footer: runRows.length
          ? [["Total", "", "", String(staffCount), fmt(totalBasic), fmt(totalAllowance), fmt(totalRecovery), fmt(totalTds), fmt(totalNet)]]
          : undefined,
        emptyText: "No payroll runs posted in this period.",
      },
      { kind: "heading", text: "Staff salary lines" },
      {
        kind: "table",
        columns: [
          { label: "Payroll no." },
          { label: "Period" },
          { label: "Staff" },
          { label: "Basic", align: "right" },
          { label: "Allowance", align: "right" },
          { label: "Advance recovery", align: "right" },
          { label: "TDS", align: "right" },
          { label: "Net salary", align: "right" },
          { label: "Commission due (memo)", align: "right" },
        ],
        rows: detailRows,
        footer: detailRows.length
          ? [["Total", "", "", fmt(totalBasic), fmt(totalAllowance), fmt(totalRecovery), fmt(totalTds), fmt(totalNet), ""]]
          : undefined,
        emptyText: "No staff salary lines in this period.",
      },
      {
        kind: "note",
        text: "Reversed payroll runs are excluded. Payroll posts Dr 6000 salary + allowance / Cr 2160 net salary payable, Cr 1300 advance recovered, Cr 2200 TDS. Commission is posted at sale (Dr 6000 / Cr 2150) and paid from Staff Payments. Staff cost in ledger shows the full account 6000 movement for the period.",
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Academy fees
// ---------------------------------------------------------------------------

export async function buildAcademyFees(db: Tx, period: ReportPeriod): Promise<ReportDocument> {
  const today = nepalToday();
  const [company, receipts, adjustments, enrollments] = await Promise.all([
    companyName(db),
    db.studentFeeReceipt.findMany({
      where: {
        adDate: { gte: period.from, lte: period.to },
        voucher: { status: { not: "REVERSED" } },
      },
      orderBy: [{ adDate: "asc" }, { createdAt: "asc" }],
      include: {
        student: { select: { name: true, studentNo: true } },
        enrollment: { include: { batch: { include: { course: { select: { name: true } } } } } },
        bankAccount: { select: { name: true } },
      },
    }),
    db.feeAdjustment.findMany({
      where: {
        adDate: { gte: period.from, lte: period.to },
        voucher: { status: { not: "REVERSED" } },
      },
      select: { kind: true, amountPaisa: true },
    }),
    db.enrollment.findMany({
      where: { status: { not: "DROPPED" } },
      orderBy: [{ adDate: "asc" }, { createdAt: "asc" }],
      include: {
        student: { select: { name: true } },
        batch: { include: { course: { select: { name: true } } } },
      },
    }),
  ]);

  let feeCollected = 0;
  let advancesReceived = 0;
  const detailRows: string[][] = [];
  const byGroup = new Map<string, { count: number; cash: number; bank: number; total: number }>();
  for (const r of receipts) {
    const isAdvance = r.kind === "ADVANCE";
    const group = isAdvance
      ? "Fee advances received"
      : `${r.enrollment?.batch.course.name ?? "Course"} — ${r.enrollment?.batch.name ?? "Batch"}`;
    if (isAdvance) advancesReceived += r.amountPaisa;
    else feeCollected += r.amountPaisa;
    const entry = byGroup.get(group) ?? { count: 0, cash: 0, bank: 0, total: 0 };
    entry.count += 1;
    entry.total += r.amountPaisa;
    if (r.mode === "BANK") entry.bank += r.amountPaisa;
    else entry.cash += r.amountPaisa;
    byGroup.set(group, entry);
    detailRows.push([
      formatBsReadable(r.bsDate),
      r.receiptNo,
      r.student.name,
      isAdvance ? "Fee advance" : `${r.enrollment?.batch.course.name ?? "Course"} (${r.enrollment?.invoiceNo ?? ""})`,
      r.mode === "BANK" ? r.bankAccount?.name ?? "Bank" : "Cash",
      fmt(r.amountPaisa),
    ]);
  }
  const groupRows = [...byGroup.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([name, g]) => [name, String(g.count), fmt(g.cash), fmt(g.bank), fmt(g.total)]);

  let waivers = 0;
  let refunds = 0;
  let advanceApplied = 0;
  for (const a of adjustments) {
    if (a.kind === "WAIVER") waivers += a.amountPaisa;
    else if (a.kind === "REFUND") refunds += a.amountPaisa;
    else if (a.kind === "ADVANCE_APPLY") advanceApplied += a.amountPaisa;
  }

  const dueRows: string[][] = [];
  let totalDue = 0;
  for (const e of enrollments) {
    const due = await enrollmentDuePaisa(db, e.id);
    if (due <= 0) continue;
    totalDue += due;
    const overdue = e.dueAdDate
      ? Math.max(0, Math.floor((today.getTime() - e.dueAdDate.getTime()) / 86_400_000))
      : 0;
    dueRows.push([
      e.student.name,
      `${e.batch.course.name} — ${e.batch.name}`,
      e.invoiceNo,
      e.dueBsDate ? formatBsReadable(e.dueBsDate) : "—",
      overdue > 0 ? `${overdue} days` : "—",
      fmt(e.netPayablePaisa),
      fmt(due),
    ]);
  }

  return {
    title: "Academy Fees Report",
    subtitle: period.rangeText,
    meta: baseMeta(company, period),
    blocks: [
      {
        kind: "lines",
        rows: [
          { label: "Course fees collected", value: fmt(feeCollected) },
          { label: "Fee advances received", value: fmt(advancesReceived) },
          { label: "Total money received", value: fmt(feeCollected + advancesReceived), bold: true },
          { label: "Waivers in period", value: fmt(waivers) },
          { label: "Refunds in period", value: fmt(refunds) },
          { label: "Advances applied to fees", value: fmt(advanceApplied) },
          { label: "Outstanding student fees today", value: fmt(totalDue), bold: true },
        ],
      },
      { kind: "heading", text: "Collections by course and batch" },
      {
        kind: "table",
        columns: [
          { label: "Course / batch" },
          { label: "Receipts", align: "right" },
          { label: "Cash", align: "right" },
          { label: "Bank", align: "right" },
          { label: "Total", align: "right" },
        ],
        rows: groupRows,
        footer: groupRows.length
          ? [["Total", String(receipts.length), fmt(receipts.filter((r) => r.mode !== "BANK").reduce((s, r) => s + r.amountPaisa, 0)), fmt(receipts.filter((r) => r.mode === "BANK").reduce((s, r) => s + r.amountPaisa, 0)), fmt(feeCollected + advancesReceived)]]
          : undefined,
        emptyText: "No fee receipts in this period.",
      },
      { kind: "heading", text: "Fee receipts" },
      {
        kind: "table",
        columns: [
          { label: "Date (BS)" },
          { label: "Receipt" },
          { label: "Student" },
          { label: "For" },
          { label: "Mode" },
          { label: "Amount", align: "right" },
        ],
        rows: detailRows,
        footer: detailRows.length
          ? [["Total", "", "", "", "", fmt(feeCollected + advancesReceived)]]
          : undefined,
        emptyText: "No fee receipts in this period.",
      },
      { kind: "heading", text: "Outstanding fees today" },
      {
        kind: "table",
        columns: [
          { label: "Student" },
          { label: "Course / batch" },
          { label: "Invoice" },
          { label: "Due date (BS)" },
          { label: "Overdue", align: "right" },
          { label: "Net payable", align: "right" },
          { label: "Due", align: "right" },
        ],
        rows: dueRows,
        footer: dueRows.length
          ? [["Total", "", "", "", "", "", fmt(totalDue)]]
          : undefined,
        emptyText: "No outstanding student fees.",
      },
      {
        kind: "note",
        text: "Admission invoices post Dr 1150 Student Fee Receivable / Cr 4400 Academy Training Fee Income (discount to 4210). Fee receipts settle 1150; advance fees credit 2170. Reversed receipts and adjustments are excluded. Outstanding fees are as of today.",
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Stock ledger (WAC) tied to Inventory 1200 / 1210
// ---------------------------------------------------------------------------

type StockSum = { qty: number; value: number };

export async function buildStockLedger(db: Tx, period: ReportPeriod): Promise<ReportDocument> {
  const [company, openingGroups, periodGroups, balances] = await Promise.all([
    companyName(db),
    db.stockMovement.groupBy({
      by: ["itemId"],
      where: { adDate: { lt: period.from } },
      _sum: { qtyMilli: true, valuePaisa: true },
    }),
    db.stockMovement.groupBy({
      by: ["itemId", "category"],
      where: { adDate: { gte: period.from, lte: period.to } },
      _sum: { qtyMilli: true, valuePaisa: true },
    }),
    loadBalances(db, period),
  ]);

  const itemIds = new Set<string>();
  for (const g of openingGroups) itemIds.add(g.itemId);
  for (const g of periodGroups) itemIds.add(g.itemId);
  const items = itemIds.size
    ? await db.item.findMany({
        where: { id: { in: [...itemIds] } },
        select: {
          id: true,
          name: true,
          sku: true,
          kind: true,
          unit: true,
          purchasePricePaisa: true,
        },
      })
    : [];

  const openingByItem = new Map<string, StockSum>();
  for (const g of openingGroups) {
    openingByItem.set(g.itemId, {
      qty: g._sum.qtyMilli ?? 0,
      value: g._sum.valuePaisa ?? 0,
    });
  }
  const emptySums = (): Record<"RECEIVED" | "DELIVERED" | "DAMAGED", StockSum> => ({
    RECEIVED: { qty: 0, value: 0 },
    DELIVERED: { qty: 0, value: 0 },
    DAMAGED: { qty: 0, value: 0 },
  });
  const periodByItem = new Map<string, Record<"RECEIVED" | "DELIVERED" | "DAMAGED", StockSum>>();
  for (const g of periodGroups) {
    if (g.category !== "RECEIVED" && g.category !== "DELIVERED" && g.category !== "DAMAGED") continue;
    const sums = periodByItem.get(g.itemId) ?? emptySums();
    sums[g.category].qty += g._sum.qtyMilli ?? 0;
    sums[g.category].value += g._sum.valuePaisa ?? 0;
    periodByItem.set(g.itemId, sums);
  }

  type LedgerRow = {
    item: (typeof items)[number];
    openingQty: number;
    openingValue: number;
    receivedQty: number;
    receivedValue: number;
    deliveredQty: number;
    deliveredValue: number;
    damagedQty: number;
    damagedValue: number;
    closingQty: number;
    closingValue: number;
    wacRate: number | null;
  };

  const data: LedgerRow[] = items.map((item) => {
    const opening = openingByItem.get(item.id) ?? { qty: 0, value: 0 };
    const sums = periodByItem.get(item.id) ?? emptySums();
    const receivedQty = sums.RECEIVED.qty;
    const receivedValue = sums.RECEIVED.value;
    const deliveredQty = -sums.DELIVERED.qty;
    const deliveredValue = -sums.DELIVERED.value;
    const damagedQty = -sums.DAMAGED.qty;
    const damagedValue = -sums.DAMAGED.value;
    const closingQty = opening.qty + receivedQty - deliveredQty - damagedQty;
    const closingValue = opening.value + receivedValue - deliveredValue - damagedValue;
    let wacRate: number | null = null;
    if (closingQty > 0 && closingValue >= 0) {
      try {
        wacRate = averageCostFromValue(closingValue, closingQty);
      } catch {
        wacRate = null;
      }
    }
    return {
      item,
      openingQty: opening.qty,
      openingValue: opening.value,
      receivedQty,
      receivedValue,
      deliveredQty,
      deliveredValue,
      damagedQty,
      damagedValue,
      closingQty,
      closingValue,
      wacRate,
    };
  });
  data.sort(
    (a, b) =>
      (a.item.sku ?? "~" + a.item.name).localeCompare(b.item.sku ?? "~" + b.item.name) ||
      a.item.name.localeCompare(b.item.name),
  );

  const qtyText = (qty: number, unit: string) => `${formatQtyFromMilli(qty)} ${unit}`;
  const rows: string[][] = data.map((r) => [
    r.item.sku ? `${r.item.sku} — ${r.item.name}` : r.item.name,
    fmt(r.item.purchasePricePaisa),
    qtyText(r.openingQty, r.item.unit),
    fmt(r.openingValue),
    qtyText(r.receivedQty, r.item.unit),
    fmt(r.receivedValue),
    qtyText(r.deliveredQty, r.item.unit),
    fmt(r.deliveredValue),
    qtyText(r.damagedQty, r.item.unit),
    qtyText(r.closingQty, r.item.unit),
    r.wacRate === null ? "—" : fmt(r.wacRate),
    fmt(r.closingValue),
  ]);

  const totalOpeningValue = data.reduce((s, r) => s + r.openingValue, 0);
  const totalReceivedValue = data.reduce((s, r) => s + r.receivedValue, 0);
  const totalDeliveredValue = data.reduce((s, r) => s + r.deliveredValue, 0);
  const totalClosingValue = data.reduce((s, r) => s + r.closingValue, 0);

  const retailAccount = balances.rows.find((r) => r.code === CODES.INVENTORY_RETAIL);
  const consumablesAccount = balances.rows.find((r) => r.code === CODES.INVENTORY_CONSUMABLES);
  const retailAccounting = retailAccount?.closingNormal ?? 0;
  const consumablesAccounting = consumablesAccount?.closingNormal ?? 0;
  const retailLedger = data.filter((r) => r.item.kind === "RETAIL_PRODUCT").reduce((s, r) => s + r.closingValue, 0);
  const consumablesLedger = data.filter((r) => r.item.kind === "SALON_CONSUMABLE").reduce((s, r) => s + r.closingValue, 0);
  const totalAccounting = retailAccounting + consumablesAccounting;
  const totalLedger = retailLedger + consumablesLedger;
  const reconRows: string[][] = [
    [
      "1200 Inventory - Retail Stock",
      fmt(retailLedger),
      fmt(retailAccounting),
      fmt(retailAccounting - retailLedger),
    ],
    [
      "1210 Inventory - Salon Consumables",
      fmt(consumablesLedger),
      fmt(consumablesAccounting),
      fmt(consumablesAccounting - consumablesLedger),
    ],
  ];
  const tied = totalAccounting - totalLedger === 0;
  const meta = baseMeta(company, period);
  meta[1] = "Basis: stock movement ledger at weighted average cost, tied to Inventory 1200/1210";

  return {
    title: "Stock Ledger",
    subtitle: `Quantities and WAC value by item · ${period.rangeText}`,
    meta,
    blocks: [
      {
        kind: "table",
        columns: [
          { label: "Product SKU & Name" },
          { label: "Unit Cost", align: "right" },
          { label: "Opening Qty", align: "right" },
          { label: "Opening Value", align: "right" },
          { label: "Received Qty", align: "right" },
          { label: "Received Value", align: "right" },
          { label: "Delivered Qty", align: "right" },
          { label: "Delivered Value", align: "right" },
          { label: "Damaged Qty", align: "right" },
          { label: "Closing Qty", align: "right" },
          { label: "WAC Rate", align: "right" },
          { label: "Closing Value (NPR)", align: "right" },
        ],
        rows,
        footer: rows.length
          ? [
              [
                "Total",
                "",
                "",
                fmt(totalOpeningValue),
                "",
                fmt(totalReceivedValue),
                "",
                fmt(totalDeliveredValue),
                "",
                "",
                "",
                fmt(totalClosingValue),
              ],
            ]
          : undefined,
        emptyText: "No stock movements up to this period end. Post opening stock, a purchase or a sale first.",
      },
      { kind: "heading", text: "Accounting tie — Inventory 1200 / 1210" },
      {
        kind: "table",
        columns: [
          { label: "Account" },
          { label: "Stock ledger closing value", align: "right" },
          { label: "Accounting balance", align: "right" },
          { label: "Difference (accounting - ledger)", align: "right" },
        ],
        rows: reconRows,
        footer: [
          ["Total", fmt(totalLedger), fmt(totalAccounting), fmt(totalAccounting - totalLedger)],
        ],
      },
      {
        kind: "note",
        text:
          "Opening Qty and Opening Value are the stock ledger balance before the period start. " +
          "Received includes purchases, sales returns, opening entries and stocktake gains; a reversal reduces its original column. " +
          "Delivered includes sales, salon consumable use and purchase returns. " +
          "Damaged includes wastage, expired, internal-use, other stock adjustments and stocktake shortages. " +
          "Closing Value is the tracked book value, and WAC Rate is closing value divided by closing quantity (rounded to paisa). " +
          "Unit Cost is the item's saved purchase cost. " +
          (tied
            ? "Stock ledger closing values agree with Inventory - Retail Stock (1200) and Inventory - Salon Consumables (1210) at the period end."
            : "Stock ledger closing values differ from Inventory accounts 1200/1210. Check the opening entry date and stock documents posted before the ledger start."),
      },
    ],
  };
}

export const REPORT_DEFS = [
  {
    slug: "day-book",
    title: "Day Book",
    description: "All vouchers in the period with their ledger lines, debits and credits.",
  },
  {
    slug: "general-ledger",
    title: "General Ledger",
    description: "Ledger account statement with opening balance, running balance and closing balance.",
  },
  {
    slug: "stock-ledger",
    title: "Stock Ledger",
    description: "Stock quantities and WAC value by item, with opening, received, delivered, damaged and closing values tied to Inventory 1200/1210.",
  },
  {
    slug: "trial-balance",
    title: "Trial Balance",
    description: "Closing debit and credit balances of every ledger account as of a date.",
  },
  {
    slug: "trading-account",
    title: "Trading Account",
    description: "Net sales, cost of goods sold and gross profit for the period.",
  },
  {
    slug: "profit-loss",
    title: "Profit & Loss",
    description: "Trading result, other income, operating expenses and net profit.",
  },
  {
    slug: "balance-sheet",
    title: "Balance Sheet",
    description: "Assets, liabilities and equity with the unclosed profit for the period.",
  },
  {
    slug: "cash-flow",
    title: "Cash Flow",
    description: "Direct-method operating, investing and financing cash movements.",
  },
  {
    slug: "aging",
    title: "Aging Report",
    description: "Customer receivables and vendor payables aged in 30-day buckets.",
  },
  {
    slug: "mis",
    title: "MIS Summary",
    description: "Daily sales, payment mix, top items, margins and expenses at a glance.",
  },
  {
    slug: "vat",
    title: "VAT Summary",
    description: "Output VAT on sales, input VAT on purchases, returns and net VAT payable.",
  },
  {
    slug: "staff-commission",
    title: "Staff Commission",
    description: "Commission earned by each staff member and staff-linked sale lines.",
  },
  {
    slug: "payroll-register",
    title: "Payroll Register",
    description: "Monthly payroll runs and staff salary lines with advance recovery, TDS and staff cost.",
  },
  {
    slug: "academy-fees",
    title: "Academy Fees",
    description: "Academy fee collections by course and batch, advances, refunds and outstanding dues.",
  },
] as const;

export type ReportSlug = (typeof REPORT_DEFS)[number]["slug"];

export function getReportDef(slug: string): (typeof REPORT_DEFS)[number] | undefined {
  return REPORT_DEFS.find((r) => r.slug === slug);
}

export function isReportSlug(slug: string): slug is ReportSlug {
  return REPORT_DEFS.some((r) => r.slug === slug);
}

/** Default general ledger account: the first ledger (by code) with postings, else the first ledger. */
export async function defaultLedgerAccountId(db: Tx): Promise<string | null> {
  const accounts = await db.account.findMany({
    where: { isGroup: false },
    orderBy: { code: "asc" },
    select: { id: true },
  });
  if (accounts.length === 0) return null;
  const used = await db.voucherLine.groupBy({ by: ["accountId"] });
  const usedIds = new Set(used.map((u) => u.accountId));
  return (accounts.find((a) => usedIds.has(a.id)) ?? accounts[0]).id;
}

export async function buildReport(
  db: Tx,
  slug: string,
  period: ReportPeriod,
  opts: { accountId?: string | null } = {},
): Promise<ReportDocument> {
  switch (slug) {
    case "day-book":
      return buildDayBook(db, period);
    case "general-ledger":
      return buildGeneralLedger(db, period, opts);
    case "stock-ledger":
      return buildStockLedger(db, period);
    case "trial-balance":
      return buildTrialBalance(db, period);
    case "trading-account":
      return buildTradingAccount(db, period);
    case "profit-loss":
      return buildProfitLoss(db, period);
    case "balance-sheet":
      return buildBalanceSheet(db, period);
    case "cash-flow":
      return buildCashFlow(db, period);
    case "aging":
      return buildAging(db, period);
    case "mis":
      return buildMis(db, period);
    case "vat":
      return buildVatSummary(db, period);
    case "staff-commission":
      return buildStaffCommission(db, period);
    case "payroll-register":
      return buildPayrollRegister(db, period);
    case "academy-fees":
      return buildAcademyFees(db, period);
    default:
      throw new Error("Unknown report.");
  }
}
