// Customer and vendor statements from the party sub-ledger.
// Customer entries are Accounts Receivable (1100) lines tagged to the customer.
// Vendor entries are Accounts Payable (2000) lines tagged to the vendor.
// Opening balance = tagged lines before the period; closing = opening + period movements.

import { CODES } from "@/lib/coa";
import {
  adToBs,
  formatBsReadable,
  nepalToday,
} from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import type { Tx } from "@/lib/accounting/post";
import type { ReportPeriod } from "@/lib/reports/period";
import { loadReportCompany } from "@/lib/reports/company-header";
import {
  voucherTypeLabel,
  type ReportDocument,
} from "@/lib/reports/types";

export type PartyStatementKind = "CUSTOMER" | "VENDOR";

const fmt = formatNPR;

function basisLine(period: ReportPeriod): string {
  return period.isAllTime
    ? "Basis: all posted vouchers to date"
    : period.custom
      ? "Basis: posted vouchers in the custom period"
      : `Basis: posted vouchers, fiscal year ${period.fiscalYear}`;
}

function tableColumns() {
  return [
    { label: "Date (BS)" },
    { label: "Voucher" },
    { label: "Type" },
    { label: "Particulars" },
    { label: "Debit", align: "right" as const },
    { label: "Credit", align: "right" as const },
    { label: "Balance", align: "right" as const },
  ];
}

async function buildPartyStatement(
  db: Tx,
  period: ReportPeriod,
  info: {
    kind: PartyStatementKind;
    partyId: string;
    partyName: string;
    partyDetail: string;
    active: boolean;
  },
): Promise<ReportDocument> {
  const isCustomer = info.kind === "CUSTOMER";
  const accountCode = isCustomer ? CODES.RECEIVABLE : CODES.PAYABLE;
  const account = await db.account.findUnique({
    where: { code: accountCode },
    select: { id: true },
  });
  if (!account) throw new Error(`Ledger account ${accountCode} is missing. Run the seed.`);

  const where = {
    accountId: account.id,
    partyType: info.kind,
    partyId: info.partyId,
  };

  const [company, openingAgg, lines] = await Promise.all([
    loadReportCompany(db),
    db.voucherLine.aggregate({
      where: { ...where, voucher: { adDate: { lt: period.from } } },
      _sum: { debitPaisa: true, creditPaisa: true },
    }),
    db.voucherLine.findMany({
      where: { ...where, voucher: { adDate: { gte: period.from, lte: period.to } } },
      orderBy: [
        { voucher: { adDate: "asc" } },
        { voucher: { voucherNo: "asc" } },
        { createdAt: "asc" },
        { id: "asc" },
      ],
      include: {
        voucher: {
          select: { voucherNo: true, type: true, status: true, narration: true, bsDate: true },
        },
      },
    }),
  ]);

  const prevDebit = openingAgg._sum.debitPaisa ?? 0;
  const prevCredit = openingAgg._sum.creditPaisa ?? 0;
  const opening = isCustomer ? prevDebit - prevCredit : prevCredit - prevDebit;

  let running = opening;
  let totalDebit = 0;
  let totalCredit = 0;
  const rows: string[][] = [["", "", "", "Opening balance", "", "", fmt(opening)]];

  for (const line of lines) {
    const delta = isCustomer
      ? line.debitPaisa - line.creditPaisa
      : line.creditPaisa - line.debitPaisa;
    running += delta;
    totalDebit += line.debitPaisa;
    totalCredit += line.creditPaisa;
    const typeLabel = voucherTypeLabel(line.voucher.type);
    rows.push([
      formatBsReadable(line.voucher.bsDate),
      line.voucher.voucherNo,
      line.voucher.status === "REVERSED" ? `${typeLabel} (reversed)` : typeLabel,
      line.narration || line.voucher.narration || "—",
      line.debitPaisa > 0 ? fmt(line.debitPaisa) : "",
      line.creditPaisa > 0 ? fmt(line.creditPaisa) : "",
      fmt(running),
    ]);
  }

  const closing = running;
  const partyWord = isCustomer ? "customer" : "vendor";
  const ledgerLabel = isCustomer
    ? "Accounts Receivable (1100)"
    : "Accounts Payable (2000)";
  const sideText = isCustomer
    ? "Debit increases the amount the customer owes and credit reduces it."
    : "Credit increases the amount payable to the vendor and debit reduces it.";
  const noteText =
    (lines.length === 0
      ? `No entries in this period. Opening and closing balances are ${fmt(opening)}. `
      : `${lines.length} ledger line(s) in this period from the ${partyWord} sub-ledger (${ledgerLabel} lines tagged to ${info.partyName}). `) +
    `Opening balance is the sub-ledger balance before the period. ${sideText} ` +
    "A negative balance is an advance or overpayment on the other side. " +
    "Reversed vouchers and their reversal vouchers are both listed and net to zero.";

  return {
    title: isCustomer ? "Customer Statement" : "Vendor Statement",
    subtitle: `${info.partyName}${info.partyDetail ? ` · ${info.partyDetail}` : ""}${
      info.active ? "" : " · Inactive"
    } · ${period.rangeText}`,
    meta: [
      company.name,
      basisLine(period),
      `Sub-ledger: ${ledgerLabel}`,
      `Generated ${formatBsReadable(adToBs(nepalToday()))} BS`,
    ],
    company,
    blocks: [
      { kind: "heading", text: "Summary" },
      {
        kind: "lines",
        rows: [
          { label: "Opening balance", value: fmt(opening) },
          { label: "Total debit", value: fmt(totalDebit) },
          { label: "Total credit", value: fmt(totalCredit) },
          { label: "Closing balance", value: fmt(closing), bold: true },
        ],
      },
      { kind: "heading", text: "Statement entries" },
      {
        kind: "table",
        columns: tableColumns(),
        rows,
        footer: [
          ["", "", "", "Closing balance", fmt(totalDebit), fmt(totalCredit), fmt(closing)],
        ],
      },
      { kind: "note", text: noteText },
    ],
  };
}

export async function buildCustomerStatement(
  db: Tx,
  period: ReportPeriod,
  opts: { customerId?: string | null },
): Promise<ReportDocument> {
  if (!opts.customerId) throw new Error("Choose a customer.");
  const customer = await db.customer.findUnique({
    where: { id: opts.customerId },
    select: { id: true, name: true, phone: true, address: true, active: true },
  });
  if (!customer) throw new Error("Choose a customer.");
  const detail = [customer.phone, customer.address].filter(Boolean).join(" · ");
  return buildPartyStatement(db, period, {
    kind: "CUSTOMER",
    partyId: customer.id,
    partyName: customer.name,
    partyDetail: detail,
    active: customer.active,
  });
}

export async function buildVendorStatement(
  db: Tx,
  period: ReportPeriod,
  opts: { vendorId?: string | null },
): Promise<ReportDocument> {
  if (!opts.vendorId) throw new Error("Choose a vendor.");
  const vendor = await db.vendor.findUnique({
    where: { id: opts.vendorId },
    select: { id: true, name: true, contactPerson: true, phone: true, address: true, active: true },
  });
  if (!vendor) throw new Error("Choose a vendor.");
  const detail = [vendor.contactPerson, vendor.phone, vendor.address].filter(Boolean).join(" · ");
  return buildPartyStatement(db, period, {
    kind: "VENDOR",
    partyId: vendor.id,
    partyName: vendor.name,
    partyDetail: detail,
    active: vendor.active,
  });
}

/** First party (by name) with sub-ledger lines, else the first party, else null. */
export async function defaultStatementPartyId(
  db: Tx,
  kind: PartyStatementKind,
): Promise<string | null> {
  if (kind === "CUSTOMER") {
    const parts = await db.customer.findMany({
      orderBy: { name: "asc" },
      select: { id: true },
    });
    if (parts.length === 0) return null;
    const used = await db.voucherLine.findMany({
      where: {
        partyType: "CUSTOMER",
        partyId: { not: null },
        account: { code: CODES.RECEIVABLE },
      },
      select: { partyId: true },
      distinct: ["partyId"],
    });
    const usedIds = new Set(used.map((u) => u.partyId));
    return (parts.find((p) => usedIds.has(p.id)) ?? parts[0]).id;
  }

  const parts = await db.vendor.findMany({
    orderBy: { name: "asc" },
    select: { id: true },
  });
  if (parts.length === 0) return null;
  const used = await db.voucherLine.findMany({
    where: {
      partyType: "VENDOR",
      partyId: { not: null },
      account: { code: CODES.PAYABLE },
    },
    select: { partyId: true },
    distinct: ["partyId"],
  });
  const usedIds = new Set(used.map((u) => u.partyId));
  return (parts.find((p) => usedIds.has(p.id)) ?? parts[0]).id;
}
