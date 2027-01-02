// Shared report document model. HTML pages, CSV export and PDF export all render
// the same ReportDocument, so every output shows the same figures.

export type ColumnAlign = "left" | "right";

export type ReportColumn = { label: string; align?: ColumnAlign; nowrap?: boolean };

export type ReportLineRow = {
  label: string;
  value: string;
  bold?: boolean;
  indent?: boolean;
};

export type ReportBlock =
  | { kind: "heading"; text: string }
  | { kind: "note"; text: string }
  | { kind: "lines"; rows: ReportLineRow[] }
  | {
      kind: "table";
      columns: ReportColumn[];
      rows: string[][];
      footer?: string[][];
      emptyText?: string;
    };

export type ReportCompany = {
  name: string;
  tagline: string;
  address: string;
  city: string;
  phone: string;
  email: string;
  website: string;
  taxLabel: string;
  taxId: string;
  registrationNo: string;
  logoDataUrl: string;
};

export type ReportDocument = {
  title: string;
  subtitle: string;
  meta: string[];
  blocks: ReportBlock[];
  /** Company letterhead. Older hand-built documents may omit it. */
  company?: ReportCompany;
};

export const VOUCHER_TYPE_LABELS: Record<string, string> = {
  SALES: "Sales",
  RECEIPT: "Receipt",
  PAYMENT: "Payment",
  PURCHASE: "Purchase",
  CONTRA: "Contra",
  JOURNAL: "Journal",
  REVERSAL: "Reversal",
  CREDIT_NOTE: "Credit Note",
  DEBIT_NOTE: "Debit Note",
  STOCK_ADJUSTMENT: "Stock Adjustment",
  TILL_CLOSE: "Till Close",
  SALES_RETURN: "Sales Return",
  PURCHASE_RETURN: "Purchase Return",
  CLOSING: "Year-end Closing",
  OPENING: "Opening Balance",
};

export function voucherTypeLabel(type: string): string {
  return VOUCHER_TYPE_LABELS[type] ?? type;
}

/**
 * Ratio as a percentage text with 2 decimals, e.g. "46.67%". Display only —
 * uses BigInt so no floating point is involved. Returns "—" when the base is zero.
 */
export function percentText(partPaisa: number, basePaisa: number): string {
  if (basePaisa === 0) return "—";
  const negative = partPaisa < 0 !== basePaisa < 0;
  const numerator = BigInt(Math.abs(Math.trunc(partPaisa))) * BigInt(10000);
  const denominator = BigInt(Math.abs(Math.trunc(basePaisa)));
  // basis points of a percent, rounded half up: part/base * 100% * 100
  const hundredths = (numerator * BigInt(2) + denominator) / (denominator * BigInt(2));
  const whole = hundredths / BigInt(100);
  const frac = (hundredths % BigInt(100)).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${whole}.${frac}%`;
}
