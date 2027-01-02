// NFRS/NAS report builders. Every builder returns a ReportDocument that the HTML
// page, CSV export and PDF export render identically. All money is integer paisa.

import { CODES } from "@/lib/coa";
import { averageCostFromValue, qtyValuePaisa } from "@/lib/accounting/inventory";
import { allocateProportional } from "@/lib/money";
import { EXPIRY_SOON_DAYS, expiryDaysLeft, isExpiredOn } from "@/lib/expiry";
import {
  adToBs,
  formatAdDate,
  formatBsReadable,
  nepalToday,
} from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { companyBillingType } from "@/lib/tax";
import { formatQtyFromMilli } from "@/lib/quantity";
import { paymentModeLabel } from "@/lib/sales";
import { loadOpenBills } from "@/lib/due-bills";
import { enrollmentDuePaisa } from "@/lib/academy-service";
import { roleLabel } from "@/lib/permissions";
import type { Tx } from "@/lib/accounting/post";
import { loadBalances, type BalanceRow } from "@/lib/reports/balances";
import { loadReportCompany } from "@/lib/reports/company-header";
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
          { label: "Date (BS)", nowrap: true },
          { label: "Voucher", nowrap: true },
          { label: "Type", nowrap: true },
          { label: "Narration" },
          { label: "Ledger" },
          { label: "Debit", align: "right" },
          { label: "Credit", align: "right" },
          { label: "Status", nowrap: true },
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
  const billingType = companyBillingType(companyProfile);
  const enabled = billingType === "VAT";
  const taxId = enabled ? companyProfile?.vatNo : companyProfile?.panNo;

  return {
    title: "VAT Summary",
    subtitle: period.rangeText,
    meta: [
      ...baseMeta(company, period),
      `Billing type: ${enabled ? `VAT (${rate}%)` : "PAN (no VAT)"}${
        taxId ? ` · ${enabled ? "VAT No." : "PAN No."} ${taxId}` : ""
      }`,
    ],
    blocks: [
      {
        kind: "note",
        text: enabled
          ? "Prices are before VAT. Output VAT is added on sales bills; input VAT is charged on purchases. Both post to account 2200 Duties & Taxes Payable (VAT/TDS)."
          : "Billing type is PAN. No VAT is charged on sales or purchases. Old VAT bills and purchase VAT, if any, still appear in this report.",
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
  const [company, sales, returns] = await Promise.all([
    companyName(db),
    db.sale.findMany({
      where: {
        adDate: { gte: period.from, lte: period.to },
        voucher: { status: { not: "REVERSED" } },
      },
      include: { items: true },
      orderBy: [{ adDate: "asc" }, { createdAt: "asc" }],
    }),
    db.salesReturn.findMany({
      where: {
        adDate: { gte: period.from, lte: period.to },
        voucher: { status: { not: "REVERSED" } },
      },
      include: {
        lines: {
          include: {
            saleItem: {
              select: { staffId: true, staffName: true, commissionRateBp: true },
            },
          },
        },
      },
      orderBy: [{ adDate: "asc" }, { createdAt: "asc" }],
    }),
  ]);

  const byStaff = new Map<
    string,
    { name: string; lines: number; netSales: number; commission: number }
  >();
  const staffEntry = (staffId: string, name: string | null) => {
    const entry = byStaff.get(staffId) ?? {
      name: name ?? "Unknown staff",
      lines: 0,
      netSales: 0,
      commission: 0,
    };
    byStaff.set(staffId, entry);
    return entry;
  };
  let totalNet = 0;
  let totalCommission = 0;
  let totalLines = 0;
  const detailed: Array<{ adDate: Date; createdAt: Date; row: string[] }> = [];

  // Sales: net sales after line discount and the allocated bill discount (VAT excluded).
  for (const s of sales) {
    const itemNets = s.items.map((item) => Math.max(0, item.lineTotalPaisa - item.discountPaisa));
    const netBeforeBillTotal = itemNets.reduce((sum, net) => sum + net, 0);
    const billShares: number[] = [];
    let allocatedBill = 0;
    for (let i = 0; i < s.items.length; i++) {
      const remaining = Math.max(0, s.discountPaisa - allocatedBill);
      const share =
        i === s.items.length - 1
          ? Math.min(itemNets[i], remaining)
          : Math.min(
              itemNets[i],
              remaining,
              netBeforeBillTotal > 0 && itemNets[i] > 0
                ? allocateProportional(s.discountPaisa, itemNets[i], netBeforeBillTotal)
                : 0,
            );
      billShares.push(share);
      allocatedBill += share;
    }
    // Spread any rounding remainder so the shares add up to the exact bill discount.
    let billLeftover = Math.max(0, s.discountPaisa - allocatedBill);
    for (let i = 0; billLeftover > 0 && i < s.items.length; i++) {
      const extra = Math.min(Math.max(0, itemNets[i] - billShares[i]), billLeftover);
      billShares[i] += extra;
      billLeftover -= extra;
    }
    for (let i = 0; i < s.items.length; i++) {
      const item = s.items[i];
      if (!item.staffId) continue;
      const entry = staffEntry(item.staffId, item.staffName);
      const lineNet = itemNets[i];
      const net = lineNet - (billShares[i] ?? 0);
      entry.lines += 1;
      entry.netSales += net;
      entry.commission += item.commissionPaisa;
      totalNet += net;
      totalCommission += item.commissionPaisa;
      totalLines += 1;
      detailed.push({
        adDate: s.adDate,
        createdAt: s.createdAt,
        row: [
          formatBsReadable(s.bsDate),
          s.invoiceNo,
          entry.name,
          item.itemName,
          `${formatQtyFromMilli(item.qtyMilli)} ${item.unit}`,
          fmt(net),
          `${(item.commissionRateBp / 100).toFixed(2)}%`,
          fmt(item.commissionPaisa),
        ],
      });
    }
  }

  // Sales returns: reverse the same net sales and stored commission for each staff line.
  for (const r of returns) {
    for (const line of r.lines) {
      const saleItem = line.saleItem;
      if (!saleItem.staffId) continue;
      const entry = staffEntry(saleItem.staffId, saleItem.staffName);
      const net = -line.netPaisa;
      const commission = -line.commissionPaisa;
      entry.lines += 1;
      entry.netSales += net;
      entry.commission += commission;
      totalNet += net;
      totalCommission += commission;
      totalLines += 1;
      detailed.push({
        adDate: r.adDate,
        createdAt: r.createdAt,
        row: [
          formatBsReadable(r.bsDate),
          r.returnNo,
          entry.name,
          line.itemName,
          `-${formatQtyFromMilli(line.qtyMilli)} ${line.unit}`,
          fmt(net),
          `${(saleItem.commissionRateBp / 100).toFixed(2)}%`,
          fmt(commission),
        ],
      });
    }
  }
  const rowsDetailed = detailed
    .sort(
      (a, b) =>
        a.adDate.getTime() - b.adDate.getTime() ||
        a.createdAt.getTime() - b.createdAt.getTime(),
    )
    .map((e) => e.row);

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
        emptyText: "No staff-linked sale or return lines in this period.",
      },
      { kind: "heading", text: "Sale and return lines" },
      {
        kind: "table",
        columns: [
          { label: "Date (BS)" },
          { label: "Invoice / return" },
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
        emptyText: "No staff-linked sale or return lines in this period.",
      },
      {
        kind: "note",
        text: "Commission is calculated on each staff-linked line after discounts, using the staff rate at the time of sale. Sales posts Dr 6000 Staff Salaries & Commissions / Cr 2150 Staff Commission Payable. Sales returns reverse the proportional commission with Dr 2150 / Cr 6000 and show as negative lines in this report. Pay earned commission from Staff → Payments, not a journal voucher.",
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

// ---------------------------------------------------------------------------
// Unbatched stock and expiry worklist
// ---------------------------------------------------------------------------

export async function buildExpiryWorklist(db: Tx, period: ReportPeriod): Promise<ReportDocument> {
  const today = nepalToday();
  const [company, items, batches] = await Promise.all([
    companyName(db),
    db.item.findMany({
      where: { kind: { in: ["RETAIL_PRODUCT", "SALON_CONSUMABLE"] } },
      orderBy: { name: "asc" },
    }),
    db.itemBatch.findMany({
      where: { remainingQtyMilli: { gt: 0 } },
      include: { item: { select: { name: true, sku: true, unit: true, kind: true, avgCostPaisa: true } } },
      orderBy: [{ createdAt: "asc" }],
    }),
  ]);
  const batchedByItem = new Map<string, number>();
  for (const b of batches) {
    batchedByItem.set(b.itemId, (batchedByItem.get(b.itemId) ?? 0) + b.remainingQtyMilli);
  }
  const unbatchedRows: string[][] = [];
  let unbatchedValueTotal = 0;
  let unbatchedQtyTotal = 0;
  for (const item of items) {
    if (item.stockQtyMilli <= 0) continue;
    const batched = batchedByItem.get(item.id) ?? 0;
    const unbatched = Math.max(0, item.stockQtyMilli - batched);
    if (unbatched <= 0) continue;
    let value = 0;
    try {
      value = qtyValuePaisa(unbatched, item.avgCostPaisa);
    } catch {
      value = 0;
    }
    unbatchedQtyTotal += unbatched;
    unbatchedValueTotal += value;
    unbatchedRows.push([
      item.name,
      item.sku ?? "—",
      item.kind === "RETAIL_PRODUCT" ? "Retail product" : "Salon consumable",
      `${formatQtyFromMilli(item.stockQtyMilli)} ${item.unit}`,
      `${formatQtyFromMilli(batched)} ${item.unit}`,
      `${formatQtyFromMilli(unbatched)} ${item.unit}`,
      fmt(value),
    ]);
  }

  type BatchRow = {
    batch: (typeof batches)[number];
    valuePaisa: number;
    daysLeft: number | null;
    expired: boolean;
    soon: boolean;
  };
  const batchRows: BatchRow[] = [];
  for (const b of batches) {
    let valuePaisa = 0;
    try {
      valuePaisa = qtyValuePaisa(b.remainingQtyMilli, b.item.avgCostPaisa);
    } catch {
      valuePaisa = 0;
    }
    const expired = isExpiredOn(b.expiryDate, today);
    const daysLeft = expiryDaysLeft(b.expiryDate, today);
    const soon = !expired && daysLeft !== null && daysLeft <= EXPIRY_SOON_DAYS;
    batchRows.push({ batch: b, valuePaisa, daysLeft, expired, soon });
  }
  batchRows.sort((a, b) => {
    if (a.expired !== b.expired) return a.expired ? -1 : 1;
    if (a.soon !== b.soon) return a.soon ? -1 : 1;
    return (a.daysLeft ?? 99999) - (b.daysLeft ?? 99999);
  });
  const expiredRows: string[][] = [];
  const soonRows: string[][] = [];
  let expiredValue = 0;
  let soonValue = 0;
  for (const r of batchRows) {
    if (!r.expired && !r.soon) continue;
    const row = [
      r.batch.item.name,
      r.batch.item.sku ?? "—",
      r.batch.batchNo || "—",
      r.batch.expiryDate ? `${formatAdDate(r.batch.expiryDate)}${r.batch.expiryBsDate ? ` / ${formatBsReadable(r.batch.expiryBsDate)} BS` : ""}` : "No expiry",
      r.daysLeft === null ? "—" : r.daysLeft < 0 ? `${Math.abs(r.daysLeft)} day(s) overdue` : `${r.daysLeft} day(s)`,
      `${formatQtyFromMilli(r.batch.remainingQtyMilli)} ${r.batch.item.unit}`,
      fmt(r.valuePaisa),
      r.expired ? "Expired" : "Near expiry",
    ];
    if (r.expired) {
      expiredRows.push(row);
      expiredValue += r.valuePaisa;
    } else {
      soonRows.push(row);
      soonValue += r.valuePaisa;
    }
  }
  const batchColumns = [
    { label: "Item" },
    { label: "SKU" },
    { label: "Batch" },
    { label: "Expiry" },
    { label: "Days" },
    { label: "Remaining", align: "right" as const },
    { label: "Value", align: "right" as const },
    { label: "Status" },
  ];
  const blocks: ReportBlock[] = [
    {
      kind: "lines",
      rows: [
        { label: "Items with unbatched stock", value: String(unbatchedRows.length), bold: true },
        { label: "Unbatched quantity (all units)", value: formatQtyFromMilli(unbatchedQtyTotal) },
        { label: "Unbatched stock value", value: fmt(unbatchedValueTotal), bold: true },
        { label: "Expired batches", value: `${expiredRows.length} · ${fmt(expiredValue)}`, bold: true },
        { label: `Batches expiring in ${EXPIRY_SOON_DAYS} days`, value: `${soonRows.length} · ${fmt(soonValue)}`, bold: true },
      ],
    },
    { kind: "heading", text: "Unbatched stock" },
    {
      kind: "table",
      columns: [
        { label: "Item" },
        { label: "SKU" },
        { label: "Kind" },
        { label: "Stock", align: "right" },
        { label: "Batched", align: "right" },
        { label: "Unbatched", align: "right" },
        { label: "Value", align: "right" },
      ],
      rows: unbatchedRows,
      footer: unbatchedRows.length ? [["Total", "", "", "", "", formatQtyFromMilli(unbatchedQtyTotal), fmt(unbatchedValueTotal)]] : undefined,
      emptyText: "Every item with stock is fully covered by batches.",
    },
    { kind: "heading", text: "Expired batches" },
    {
      kind: "table",
      columns: batchColumns,
      rows: expiredRows,
      footer: expiredRows.length ? [["Total", "", "", "", "", "", fmt(expiredValue), ""]] : undefined,
      emptyText: "No expired batches with remaining stock.",
    },
    { kind: "heading", text: `Near-expiry batches (within ${EXPIRY_SOON_DAYS} days)` },
    {
      kind: "table",
      columns: batchColumns,
      rows: soonRows,
      footer: soonRows.length ? [["Total", "", "", "", "", "", fmt(soonValue), ""]] : undefined,
      emptyText: "No batches are near expiry.",
    },
    {
      kind: "note",
      text: `Expiry status is a current snapshot as of ${formatBsReadable(adToBs(today))} BS. Unbatched value uses the item weighted average cost. Add a batch on Expiry & Batches to cover unbatched stock, and write off expired stock before sale.`,
    },
  ];
  return {
    title: "Unbatched Stock & Expiry Worklist",
    subtitle: `Current stock as of ${formatBsReadable(adToBs(today))} BS (${formatAdDate(today)} AD)`,
    meta: baseMeta(company, period),
    blocks,
  };
}

// ---------------------------------------------------------------------------
// Batch traceability and recall
// ---------------------------------------------------------------------------

export async function buildBatchTrace(db: Tx, period: ReportPeriod): Promise<ReportDocument> {
  const company = await companyName(db);
  const batches = await db.itemBatch.findMany({
    where: { stockBatchMovements: { some: { stockMovement: { adDate: { lte: period.to } } } } },
    include: {
      item: { select: { name: true, sku: true, unit: true, kind: true } },
      stockBatchMovements: {
        include: { stockMovement: { include: { voucher: { select: { voucherNo: true, type: true, status: true } } } } },
      },
    },
    orderBy: [{ createdAt: "asc" }],
  });
  const movements = batches.flatMap((b) => b.stockBatchMovements.map((bm) => bm.stockMovement));
  const idsBy = (type: string) => [
    ...new Set(
      movements.filter((m) => m.type === type && m.sourceId).map((m) => m.sourceId as string),
    ),
  ];
  const saleIds = idsBy("SALE");
  const purchaseIds = idsBy("PURCHASE");
  const salesReturnIds = idsBy("SALES_RETURN");
  const purchaseReturnIds = idsBy("PURCHASE_RETURN");
  const adjustmentIds = idsBy("STOCK_ADJUSTMENT");
  const stocktakeIds = idsBy("STOCKTAKE");
  const reversalIds = idsBy("REVERSAL");
  const [sales, purchases, salesReturns, purchaseReturns, adjustments, stocktakes, originalVouchers] =
    await Promise.all([
      saleIds.length ? db.sale.findMany({ where: { id: { in: saleIds } }, include: { customer: { select: { name: true, phone: true } } } }) : [],
      purchaseIds.length ? db.purchase.findMany({ where: { id: { in: purchaseIds } }, include: { vendor: { select: { name: true } } } }) : [],
      salesReturnIds.length
        ? db.salesReturn.findMany({
            where: { id: { in: salesReturnIds } },
            include: { sale: { select: { invoiceNo: true } }, customer: { select: { name: true } } },
          })
        : [],
      purchaseReturnIds.length
        ? db.purchaseReturn.findMany({
            where: { id: { in: purchaseReturnIds } },
            include: { vendor: { select: { name: true } }, purchase: { select: { purchaseNo: true } } },
          })
        : [],
      adjustmentIds.length ? db.stockAdjustment.findMany({ where: { id: { in: adjustmentIds } } }) : [],
      stocktakeIds.length ? db.stocktake.findMany({ where: { id: { in: stocktakeIds } } }) : [],
      reversalIds.length
        ? db.voucher.findMany({
            where: { id: { in: reversalIds } },
            select: { id: true, voucherNo: true, type: true, status: true },
          })
        : [],
    ]);
  const saleById = new Map(sales.map((s) => [s.id, s]));
  const purchaseById = new Map(purchases.map((p) => [p.id, p]));
  const salesReturnById = new Map(salesReturns.map((r) => [r.id, r]));
  const purchaseReturnById = new Map(purchaseReturns.map((r) => [r.id, r]));
  const adjustmentById = new Map(adjustments.map((a) => [a.id, a]));
  const stocktakeById = new Map(stocktakes.map((s) => [s.id, s]));
  const originalVoucherById = new Map(originalVouchers.map((v) => [v.id, v]));

  const describe = (m: (typeof movements)[number]) => {
    const type = m.type;
    if (type === "PURCHASE") {
      const p = m.sourceId ? purchaseById.get(m.sourceId) : undefined;
      return {
        stage: "Purchase",
        document: p?.purchaseNo ?? m.voucher?.voucherNo ?? "—",
        path: p
          ? `Vendor: ${p.vendor.name}${p.supplierBillNo ? ` · supplier bill ${p.supplierBillNo}` : ""}`
          : m.note ?? "",
      };
    }
    if (type === "SALE") {
      const s = m.sourceId ? saleById.get(m.sourceId) : undefined;
      return {
        stage: "Sale",
        document: s?.invoiceNo ?? m.voucher?.voucherNo ?? "—",
        path: s
          ? `Customer: ${s.customer?.name ?? "Walk-in"}${s.customer?.phone ? ` · ${s.customer.phone}` : ""}`
          : m.note ?? "",
      };
    }
    if (type === "SALES_RETURN") {
      const r = m.sourceId ? salesReturnById.get(m.sourceId) : undefined;
      return {
        stage: "Sales return",
        document: r?.returnNo ?? m.voucher?.voucherNo ?? "—",
        path: r
          ? `Bill ${r.sale.invoiceNo} · ${r.customer?.name ?? "Walk-in"} · condition ${r.condition}`
          : m.note ?? "",
      };
    }
    if (type === "PURCHASE_RETURN") {
      const r = m.sourceId ? purchaseReturnById.get(m.sourceId) : undefined;
      return {
        stage: "Purchase return",
        document: r?.returnNo ?? m.voucher?.voucherNo ?? "—",
        path: r
          ? `Vendor ${r.vendor.name} · purchase ${r.purchase.purchaseNo}${r.claimReason ? ` · claim: ${r.claimReason}` : ""}`
          : m.note ?? "",
      };
    }
    if (type === "STOCK_ADJUSTMENT") {
      const a = m.sourceId ? adjustmentById.get(m.sourceId) : undefined;
      return {
        stage: `Adjustment (${a?.type ?? "STOCK"})`,
        document: a?.adjustmentNo ?? m.voucher?.voucherNo ?? "—",
        path: m.note ?? a?.note ?? "",
      };
    }
    if (type === "STOCKTAKE") {
      const s = m.sourceId ? stocktakeById.get(m.sourceId) : undefined;
      return {
        stage: "Stocktake",
        document: s?.stocktakeNo ?? m.voucher?.voucherNo ?? "—",
        path: m.note ?? "",
      };
    }
    if (type === "REVERSAL") {
      const orig = m.sourceId ? originalVoucherById.get(m.sourceId) : undefined;
      return {
        stage: "Reversal",
        document: m.voucher?.voucherNo ?? "—",
        path: orig ? `Reversal of ${orig.voucherNo} (${voucherTypeLabel(orig.type)})` : m.note ?? "",
      };
    }
    if (type === "OPENING") {
      return {
        stage: "Opening",
        document: m.voucher?.voucherNo ?? "—",
        path: m.note ?? "Opening stock batch",
      };
    }
    return { stage: type, document: m.voucher?.voucherNo ?? "—", path: m.note ?? "" };
  };

  const rows: string[][] = [];
  for (const batch of batches) {
    const links = [...batch.stockBatchMovements]
      .filter((bm) => bm.stockMovement.adDate.getTime() <= period.to.getTime())
      .sort((a, b) => {
        const t = a.stockMovement.adDate.getTime() - b.stockMovement.adDate.getTime();
        return t !== 0 ? t : a.stockMovement.createdAt.getTime() - b.stockMovement.createdAt.getTime();
      });
    for (const bm of links) {
      const m = bm.stockMovement;
      const d = describe(m);
      const absM = Math.abs(m.qtyMilli) || 1;
      const linkedValue = Math.round((Math.abs(m.valuePaisa) * Math.abs(bm.qtyMilli)) / absM);
      const signedValue = m.qtyMilli >= 0 ? linkedValue : -linkedValue;
      rows.push([
        `${batch.item.name}${batch.batchNo ? ` / ${batch.batchNo}` : " / (no batch no.)"}`,
        batch.item.sku ?? "—",
        batch.expiryDate ? `${formatAdDate(batch.expiryDate)}${batch.expiryBsDate ? ` / ${formatBsReadable(batch.expiryBsDate)} BS` : ""}` : "No expiry",
        formatAdDate(m.adDate),
        d.stage,
        d.document,
        d.path,
        `${formatQtyFromMilli(bm.qtyMilli)} ${batch.item.unit}`,
        fmt(signedValue),
      ]);
    }
  }
  return {
    title: "Batch Traceability & Recall",
    subtitle: period.rangeText,
    meta: baseMeta(company, period),
    blocks: [
      {
        kind: "table",
        columns: [
          { label: "Item / batch" },
          { label: "SKU", nowrap: true },
          { label: "Expiry" },
          { label: "Date", nowrap: true },
          { label: "Stage", nowrap: true },
          { label: "Document", nowrap: true },
          { label: "Customer / vendor / path" },
          { label: "Batch qty", align: "right" },
          { label: "Value", align: "right" },
        ],
        rows,
        emptyText: "No batches have stock movements up to this period end.",
      },
      {
        kind: "note",
        text:
          "Trace path shows every linked batch movement: purchase and vendor, sale and customer, sales return and bill, purchase return and claim, adjustment, stocktake, opening and reversal. For a recall, filter the batch row and contact the customers shown on sale rows. Both a reversed document and its reversal are listed so the path stays complete.",
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Batch-level profit and expiry loss
// ---------------------------------------------------------------------------

export async function buildBatchProfit(db: Tx, period: ReportPeriod): Promise<ReportDocument> {
  const today = nepalToday();
  const [company, batches, batchMoves] = await Promise.all([
    companyName(db),
    db.itemBatch.findMany({
      include: { item: { select: { id: true, name: true, sku: true, unit: true, avgCostPaisa: true } } },
      orderBy: [{ createdAt: "asc" }],
    }),
    db.stockBatchMovement.findMany({
      where: { stockMovement: { adDate: { gte: period.from, lte: period.to } } },
      include: { stockMovement: true },
    }),
  ]);
  const movesByBatch = new Map<string, typeof batchMoves>();
  for (const bm of batchMoves) {
    const list = movesByBatch.get(bm.batchId) ?? [];
    list.push(bm);
    movesByBatch.set(bm.batchId, list);
  }
  const saleIds = [
    ...new Set(
      batchMoves
        .filter((bm) => bm.stockMovement.type === "SALE" && bm.stockMovement.sourceId)
        .map((bm) => bm.stockMovement.sourceId as string),
    ),
  ];
  const returnIds = [
    ...new Set(
      batchMoves
        .filter((bm) => bm.stockMovement.type === "SALES_RETURN" && bm.stockMovement.sourceId)
        .map((bm) => bm.stockMovement.sourceId as string),
    ),
  ];
  const [sales, salesReturns] = await Promise.all([
    saleIds.length
      ? db.sale.findMany({
          where: { id: { in: saleIds } },
          include: { items: true, voucher: { select: { status: true } } },
        })
      : [],
    returnIds.length
      ? db.salesReturn.findMany({
          where: { id: { in: returnIds } },
          include: { lines: true, voucher: { select: { status: true } } },
        })
      : [],
  ]);
  const saleById = new Map(sales.map((s) => [s.id, s]));
  const returnById = new Map(salesReturns.map((r) => [r.id, r]));

  type Stat = {
    soldQtyMilli: number;
    returnedQtyMilli: number;
    salesPaisa: number;
    cogsPaisa: number;
    writeOffQtyMilli: number;
    writeOffValuePaisa: number;
  };
  const stats = new Map<string, Stat>();
  const getStat = (batchId: string): Stat => {
    const cur = stats.get(batchId) ?? {
      soldQtyMilli: 0,
      returnedQtyMilli: 0,
      salesPaisa: 0,
      cogsPaisa: 0,
      writeOffQtyMilli: 0,
      writeOffValuePaisa: 0,
    };
    stats.set(batchId, cur);
    return cur;
  };

  // Sales revenue and COGS by batch: allocate each sale movement across its batch links.
  const saleMoves = batchMoves.filter(
    (bm) => bm.stockMovement.type === "SALE" && bm.stockMovement.qtyMilli < 0,
  );
  const saleMoveGroups = new Map<string, typeof saleMoves>();
  for (const bm of saleMoves) {
    const key = bm.stockMovement.id;
    const list = saleMoveGroups.get(key) ?? [];
    list.push(bm);
    saleMoveGroups.set(key, list);
  }
  for (const group of saleMoveGroups.values()) {
    const m = group[0].stockMovement;
    const sale = m.sourceId ? saleById.get(m.sourceId) : undefined;
    if (!sale || sale.voucher.status === "REVERSED") continue;
    const saleLineNet = sale.items.reduce((s, it) => s + it.lineTotalPaisa - it.discountPaisa, 0);
    const itemLines = sale.items.filter((it) => it.itemId === m.itemId && it.kind === "RETAIL_PRODUCT");
    const itemLineNet = itemLines.reduce((s, it) => s + it.lineTotalPaisa - it.discountPaisa, 0);
    const itemRevenue =
      itemLineNet - allocateProportional(sale.discountPaisa, itemLineNet, saleLineNet || 1);
    const totalQty = -m.qtyMilli;
    const totalCost = -m.valuePaisa;
    let leftRevenue = itemRevenue;
    let leftCost = totalCost;
    let leftQty = totalQty;
    group.sort((a, b) => b.qtyMilli - a.qtyMilli);
    group.forEach((bm, idx) => {
      const qty = Math.abs(bm.qtyMilli);
      const isLast = idx === group.length - 1;
      const rev = isLast ? leftRevenue : allocateProportional(leftRevenue, qty, leftQty || 1);
      const cost = isLast ? leftCost : allocateProportional(leftCost, qty, leftQty || 1);
      const st = getStat(bm.batchId);
      st.salesPaisa += rev;
      st.cogsPaisa += cost;
      leftRevenue -= rev;
      leftCost -= cost;
      leftQty -= qty;
    });
  }
  // Sold quantity by batch (active sales only).
  for (const bm of saleMoves) {
    const m = bm.stockMovement;
    const sale = m.sourceId ? saleById.get(m.sourceId) : undefined;
    if (!sale || sale.voucher.status === "REVERSED") continue;
    getStat(bm.batchId).soldQtyMilli += Math.abs(bm.qtyMilli);
  }
  // Sales returns reduce batch sales/COGS and increase returned qty.
  for (const bm of batchMoves.filter(
    (x) => x.stockMovement.type === "SALES_RETURN" && x.stockMovement.qtyMilli > 0,
  )) {
    const m = bm.stockMovement;
    const ret = m.sourceId ? returnById.get(m.sourceId) : undefined;
    if (!ret || ret.voucher.status === "REVERSED") continue;
    const lines = ret.lines.filter((l) => l.itemId === m.itemId && l.restockQtyMilli > 0);
    const totalQty = lines.reduce((s, l) => s + l.restockQtyMilli, 0);
    if (totalQty <= 0) continue;
    const totalNet = lines.reduce((s, l) => s + l.netPaisa, 0);
    const totalCost = lines.reduce((s, l) => s + l.restockCostPaisa, 0);
    const qty = Math.abs(bm.qtyMilli);
    const st = getStat(bm.batchId);
    st.returnedQtyMilli += qty;
    st.salesPaisa -= allocateProportional(totalNet, qty, totalQty);
    st.cogsPaisa -= allocateProportional(totalCost, qty, totalQty);
  }
  // Write-offs: damaged category movements (adjustments and stocktake shortages), net reversals.
  for (const bm of batchMoves) {
    const m = bm.stockMovement;
    if (m.category !== "DAMAGED") continue;
    const absM = Math.abs(m.qtyMilli) || 1;
    const value = Math.round((Math.abs(m.valuePaisa) * Math.abs(bm.qtyMilli)) / absM);
    if (bm.qtyMilli < 0 && m.type !== "REVERSAL") {
      const st = getStat(bm.batchId);
      st.writeOffQtyMilli += Math.abs(bm.qtyMilli);
      st.writeOffValuePaisa += value;
    } else if (bm.qtyMilli > 0 && m.type === "REVERSAL") {
      const st = getStat(bm.batchId);
      st.writeOffQtyMilli = Math.max(0, st.writeOffQtyMilli - Math.abs(bm.qtyMilli));
      st.writeOffValuePaisa = Math.max(0, st.writeOffValuePaisa - value);
    }
  }

  const rows: string[][] = [];
  const totals = {
    soldQtyMilli: 0,
    returnedQtyMilli: 0,
    salesPaisa: 0,
    cogsPaisa: 0,
    writeOffQtyMilli: 0,
    writeOffValuePaisa: 0,
    remainingQtyMilli: 0,
    remainingValuePaisa: 0,
  };
  for (const batch of batches) {
    const st = getStat(batch.id);
    const hasPeriodMoves = (movesByBatch.get(batch.id)?.length ?? 0) > 0;
    if (!hasPeriodMoves && batch.remainingQtyMilli <= 0) continue;
    let remainingValue = 0;
    try {
      remainingValue = qtyValuePaisa(batch.remainingQtyMilli, batch.item.avgCostPaisa);
    } catch {
      remainingValue = 0;
    }
    const margin = st.salesPaisa - st.cogsPaisa;
    const expired = isExpiredOn(batch.expiryDate, today);
    const daysLeft = expiryDaysLeft(batch.expiryDate, today);
    const status = expired
      ? "Expired"
      : daysLeft !== null && daysLeft <= EXPIRY_SOON_DAYS
        ? "Near expiry"
        : batch.expiryDate
          ? "OK"
          : "No expiry";
    totals.soldQtyMilli += st.soldQtyMilli;
    totals.returnedQtyMilli += st.returnedQtyMilli;
    totals.salesPaisa += st.salesPaisa;
    totals.cogsPaisa += st.cogsPaisa;
    totals.writeOffQtyMilli += st.writeOffQtyMilli;
    totals.writeOffValuePaisa += st.writeOffValuePaisa;
    totals.remainingQtyMilli += batch.remainingQtyMilli;
    totals.remainingValuePaisa += remainingValue;
    rows.push([
      batch.batchNo || "(no number)",
      `${batch.item.name}${batch.item.sku ? ` · ${batch.item.sku}` : ""}`,
      batch.expiryDate ? `${formatAdDate(batch.expiryDate)}${batch.expiryBsDate ? ` / ${formatBsReadable(batch.expiryBsDate)} BS` : ""}` : "No expiry",
      status,
      `${formatQtyFromMilli(st.soldQtyMilli)} ${batch.item.unit}`,
      fmt(st.salesPaisa),
      fmt(st.cogsPaisa),
      fmt(margin),
      `${formatQtyFromMilli(st.writeOffQtyMilli)} ${batch.item.unit}`,
      fmt(st.writeOffValuePaisa),
      `${formatQtyFromMilli(st.returnedQtyMilli)} ${batch.item.unit}`,
      `${formatQtyFromMilli(batch.remainingQtyMilli)} ${batch.item.unit}`,
      fmt(remainingValue),
    ]);
  }
  const grossMargin = totals.salesPaisa - totals.cogsPaisa;
  const footer = rows.length
    ? [
        [
          "Total",
          "",
          "",
          "",
          formatQtyFromMilli(totals.soldQtyMilli),
          fmt(totals.salesPaisa),
          fmt(totals.cogsPaisa),
          fmt(grossMargin),
          formatQtyFromMilli(totals.writeOffQtyMilli),
          fmt(totals.writeOffValuePaisa),
          formatQtyFromMilli(totals.returnedQtyMilli),
          formatQtyFromMilli(totals.remainingQtyMilli),
          fmt(totals.remainingValuePaisa),
        ],
      ]
    : undefined;
  return {
    title: "Batch Profit & Expiry Loss",
    subtitle: period.rangeText,
    meta: baseMeta(company, period),
    blocks: [
      {
        kind: "lines",
        rows: [
          { label: "Net batch sales", value: fmt(totals.salesPaisa), bold: true },
          { label: "Batch cost of goods sold", value: fmt(totals.cogsPaisa) },
          { label: "Gross margin", value: fmt(grossMargin), bold: true },
          { label: "Write-off value (expired, damaged, stocktake shortage)", value: fmt(totals.writeOffValuePaisa), bold: true },
          { label: "Remaining batch value", value: fmt(totals.remainingValuePaisa), bold: true },
        ],
      },
      {
        kind: "table",
        columns: [
          { label: "Batch", nowrap: true },
          { label: "Item" },
          { label: "Expiry" },
          { label: "Status", nowrap: true },
          { label: "Sold qty", align: "right" },
          { label: "Sales", align: "right" },
          { label: "COGS", align: "right" },
          { label: "Margin", align: "right" },
          { label: "Write-off qty", align: "right" },
          { label: "Write-off value", align: "right" },
          { label: "Returned qty", align: "right" },
          { label: "Remaining qty", align: "right" },
          { label: "Remaining value", align: "right" },
        ],
        rows,
        footer,
        emptyText: "No batches with activity in this period.",
      },
      {
        kind: "note",
        text:
          "Sales and COGS are allocated to batches from stock movements in the period and net of active sales returns. Write-off value includes expired, wastage, internal-use and other stock adjustments plus stocktake shortages, net of reversals. Remaining value uses the current item weighted average cost. Expiry status is shown as of today.",
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Discounts and approvals
// ---------------------------------------------------------------------------

export async function buildDiscountReport(db: Tx, period: ReportPeriod): Promise<ReportDocument> {
  const [company, sales] = await Promise.all([
    companyName(db),
    db.sale.findMany({
      where: {
        adDate: { gte: period.from, lte: period.to },
        voucher: { status: { not: "REVERSED" } },
      },
      orderBy: [{ adDate: "asc" }, { createdAt: "asc" }],
      include: {
        items: { select: { discountPaisa: true } },
        cashier: { select: { name: true, username: true, role: true } },
        discountApprovedBy: { select: { name: true, username: true, role: true } },
      },
    }),
  ]);

  const byCashier = new Map<
    string,
    { name: string; username: string; role: string; bills: number; line: number; bill: number; total: number }
  >();
  const byApprover = new Map<
    string,
    { label: string; role: string; bills: number; line: number; bill: number; total: number }
  >();
  const rows: string[][] = [];
  let totalLine = 0;
  let totalBill = 0;
  let totalDiscount = 0;
  let discountBills = 0;

  for (const s of sales) {
    const line = s.items.reduce((sumItems, item) => sumItems + item.discountPaisa, 0);
    const bill = s.discountPaisa;
    const total = line + bill;
    if (total <= 0) continue;
    discountBills += 1;
    totalLine += line;
    totalBill += bill;
    totalDiscount += total;

    const cashierKey = s.cashier.username;
    const cashierEntry = byCashier.get(cashierKey) ?? {
      name: s.cashier.name,
      username: s.cashier.username,
      role: roleLabel(s.cashier.role),
      bills: 0,
      line: 0,
      bill: 0,
      total: 0,
    };
    cashierEntry.bills += 1;
    cashierEntry.line += line;
    cashierEntry.bill += bill;
    cashierEntry.total += total;
    byCashier.set(cashierKey, cashierEntry);

    const approverKey = s.discountApprovedBy ? s.discountApprovedBy.username : "__none__";
    const approverLabel = s.discountApprovedBy
      ? `${s.discountApprovedBy.name} (@${s.discountApprovedBy.username})`
      : "No approval needed";
    const approverEntry = byApprover.get(approverKey) ?? {
      label: approverLabel,
      role: s.discountApprovedBy ? roleLabel(s.discountApprovedBy.role) : "—",
      bills: 0,
      line: 0,
      bill: 0,
      total: 0,
    };
    approverEntry.bills += 1;
    approverEntry.line += line;
    approverEntry.bill += bill;
    approverEntry.total += total;
    byApprover.set(approverKey, approverEntry);

    rows.push([
      formatBsReadable(s.bsDate),
      s.invoiceNo,
      `${s.cashier.name} (@${s.cashier.username})`,
      approverLabel,
      line > 0 ? fmt(line) : "—",
      bill > 0 ? fmt(bill) : "—",
      fmt(total),
    ]);
  }

  const cashierRows = [...byCashier.values()]
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
    .map((c) => [
      `${c.name} (@${c.username})`,
      c.role,
      String(c.bills),
      fmt(c.line),
      fmt(c.bill),
      fmt(c.total),
    ]);
  const approverRows = [...byApprover.values()]
    .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label))
    .map((a) => [a.label, a.role, String(a.bills), fmt(a.line), fmt(a.bill), fmt(a.total)]);

  return {
    title: "Discounts & Approvals",
    subtitle: period.rangeText,
    meta: baseMeta(company, period),
    blocks: [
      { kind: "heading", text: "Summary" },
      {
        kind: "lines",
        rows: [
          { label: "Bills with a discount", value: String(discountBills) },
          { label: "Line discounts", value: fmt(totalLine) },
          { label: "Bill discounts", value: fmt(totalBill) },
          { label: "Total discounts", value: fmt(totalDiscount), bold: true },
        ],
      },
      { kind: "heading", text: "Discounts by cashier" },
      {
        kind: "table",
        columns: [
          { label: "Cashier" },
          { label: "Role" },
          { label: "Bills", align: "right" },
          { label: "Line discount", align: "right" },
          { label: "Bill discount", align: "right" },
          { label: "Total discount", align: "right" },
        ],
        rows: cashierRows,
        footer: cashierRows.length
          ? [["Total", "", String(discountBills), fmt(totalLine), fmt(totalBill), fmt(totalDiscount)]]
          : undefined,
        emptyText: "No discounted bills in this period.",
      },
      { kind: "heading", text: "Discounts by approver" },
      {
        kind: "table",
        columns: [
          { label: "Approver" },
          { label: "Role" },
          { label: "Bills", align: "right" },
          { label: "Line discount", align: "right" },
          { label: "Bill discount", align: "right" },
          { label: "Total discount", align: "right" },
        ],
        rows: approverRows,
        footer: approverRows.length
          ? [["Total", "", String(discountBills), fmt(totalLine), fmt(totalBill), fmt(totalDiscount)]]
          : undefined,
        emptyText: "No discounted bills in this period.",
      },
      { kind: "heading", text: "Discounted bills" },
      {
        kind: "table",
        columns: [
          { label: "Date (BS)", nowrap: true },
          { label: "Bill", nowrap: true },
          { label: "Cashier" },
          { label: "Approver" },
          { label: "Line discount", align: "right" },
          { label: "Bill discount", align: "right" },
          { label: "Total discount", align: "right" },
        ],
        rows,
        footer: rows.length
          ? [["Total", "", "", "", fmt(totalLine), fmt(totalBill), fmt(totalDiscount)]]
          : undefined,
        emptyText: "No discounted bills in this period.",
      },
      {
        kind: "note",
        text: "Reversed bills are excluded. Line discounts come from sale lines and bill discounts come from the bill total. 'No approval needed' means the cashier had the Discount Approval permission, got it as a per-user grant, or the discount was within the shop threshold.",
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
    slug: "discounts",
    title: "Discounts & Approvals",
    description: "Discounts by cashier and approver, with bill-level discount detail.",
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
  {
    slug: "expiry-worklist",
    title: "Unbatched Stock & Expiry Worklist",
    description: "Unbatched stock by item, plus expired and near-expiry batches with value.",
  },
  {
    slug: "batch-trace",
    title: "Batch Traceability & Recall",
    description: "Full batch path from purchase to sale, customer, return, adjustment and reversal.",
  },
  {
    slug: "batch-profit",
    title: "Batch Profit & Expiry Loss",
    description: "Sales, margin, write-offs and remaining value for each batch.",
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

async function buildReportBody(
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
    case "discounts":
      return buildDiscountReport(db, period);
    case "vat":
      return buildVatSummary(db, period);
    case "staff-commission":
      return buildStaffCommission(db, period);
    case "payroll-register":
      return buildPayrollRegister(db, period);
    case "academy-fees":
      return buildAcademyFees(db, period);
    case "expiry-worklist":
      return buildExpiryWorklist(db, period);
    case "batch-trace":
      return buildBatchTrace(db, period);
    case "batch-profit":
      return buildBatchProfit(db, period);
    default:
      throw new Error("Unknown report.");
  }
}

export const REPORT_MAX_ROWS = 10_000;
export const REPORT_TOO_MANY_MESSAGE =
  "This report has more than 10,000 rows. Narrow the date range or filters and try again.";

/** Throw a clear error when a report result would use too much memory. */
export function assertReportRowLimit<T>(rows: T[]): T[] {
  if (rows.length > REPORT_MAX_ROWS) throw new Error(REPORT_TOO_MANY_MESSAGE);
  return rows;
}

/** Cap every unbounded findMany in report builders and fail clearly past the limit. */
function boundedReportDb(db: Tx): Tx {
  const wrapModel = (model: object) =>
    new Proxy(model, {
      get(target, prop) {
        const member = Reflect.get(target, prop, target);
        if (prop === "findMany" && typeof member === "function") {
          return async (args: { take?: number; [key: string]: unknown } = {}) => {
            const requestedTake = typeof args.take === "number" ? args.take : null;
            const take =
              requestedTake !== null && requestedTake <= REPORT_MAX_ROWS
                ? requestedTake
                : REPORT_MAX_ROWS + 1;
            const rows = (await member.call(target, { ...args, take })) as unknown[];
            if (rows.length > REPORT_MAX_ROWS) throw new Error(REPORT_TOO_MANY_MESSAGE);
            return rows;
          };
        }
        return typeof member === "function" ? member.bind(target) : member;
      },
    });

  return new Proxy(db, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value === "function") return value.bind(target);
      if (value && typeof value === "object" && typeof (value as { findMany?: unknown }).findMany === "function") {
        return wrapModel(value);
      }
      return value;
    },
  }) as Tx;
}

export async function buildReport(
  db: Tx,
  slug: string,
  period: ReportPeriod,
  opts: { accountId?: string | null } = {},
): Promise<ReportDocument> {
  const doc = await buildReportBody(boundedReportDb(db), slug, period, opts);
  return { ...doc, company: await loadReportCompany(db) };
}
