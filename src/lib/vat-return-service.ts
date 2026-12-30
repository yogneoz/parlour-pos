// Monthly VAT return tracker. One row per BS month ("YYYY-MM", e.g. 2083-04).
// Figures come from posted sales, sales returns, purchases and purchase returns of
// that BS month (reversed vouchers are excluded), the same rule as the VAT Summary
// report. Excess input VAT or credit is carried forward to the next BS month's return
// (previous month only; an unsaved month does not look further back).

import { BS_MONTHS, bsFiscalYear, nepalToday, parseBsParts, requireDualDate } from "@/lib/dates";
import { MAX_PAISA } from "@/lib/money";
import { audit, type Tx } from "@/lib/accounting/post";
import { companyBillingType } from "@/lib/tax";

export type VatFigures = {
  periodKey: string;
  taxableSalesPaisa: number;
  outputVatPaisa: number;
  taxablePurchasesPaisa: number;
  inputVatPaisa: number;
  creditBroughtForwardPaisa: number;
  netPayablePaisa: number;
  creditCarriedForwardPaisa: number;
  previousMonthKey: string;
  previousMonthStatus: "NONE" | "DRAFT" | "FILED";
};

export function isBsMonthKey(value: string): boolean {
  const m = /^(\d{4})-(\d{2})$/.exec(value.trim());
  if (!m) return false;
  const month = Number(m[2]);
  const year = Number(m[1]);
  return year >= 2000 && year <= 2200 && month >= 1 && month <= 12;
}

/** "2083-04" -> "Shrawan 2083". */
export function bsMonthLabel(key: string): string {
  const [year, month] = key.split("-");
  const name = BS_MONTHS[Number(month) - 1] ?? "";
  return `${name} ${year}`.trim();
}

export function nextBsMonthKey(key: string): string {
  const [year, month] = key.split("-").map(Number);
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, "0")}`;
}

export function previousBsMonthKey(key: string): string {
  const [year, month] = key.split("-").map(Number);
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, "0")}`;
}

export function vatReturnFiscalYear(key: string): string {
  return bsFiscalYear(parseBsParts(`${key}-01`));
}

/** Pure position: net payable after brought-forward credit, or credit carried forward. */
export function vatPosition(input: {
  outputVat: number;
  inputVat: number;
  creditBroughtForward: number;
}): { netPayablePaisa: number; creditCarriedForwardPaisa: number } {
  const net = input.outputVat - input.inputVat - input.creditBroughtForward;
  if (net > 0) return { netPayablePaisa: net, creditCarriedForwardPaisa: 0 };
  return { netPayablePaisa: 0, creditCarriedForwardPaisa: -net };
}

type TaxRow = { totalPaisa: number; vatPaisa: number };

function sumRows(rows: TaxRow[]): { taxable: number; vat: number } {
  let taxable = 0;
  let vat = 0;
  for (const r of rows) {
    taxable += r.totalPaisa - r.vatPaisa;
    vat += r.vatPaisa;
  }
  return { taxable, vat };
}

function assertPaisa(value: number, label: string) {
  if (!Number.isInteger(value)) throw new Error(`${label} is not a valid amount.`);
  if (Math.abs(value) > MAX_PAISA) throw new Error(`${label} is too large.`);
}

export async function computeVatReturn(tx: Tx, periodKeyRaw: string): Promise<VatFigures> {
  const periodKey = periodKeyRaw.trim();
  if (!isBsMonthKey(periodKey)) throw new Error("Choose a valid BS month.");
  const monthWhere = {
    bsDate: { startsWith: `${periodKey}-` },
    voucher: { status: { not: "REVERSED" } },
  };
  const previousKey = previousBsMonthKey(periodKey);
  const [sales, salesReturns, purchases, purchaseReturns, previous] = await Promise.all([
    tx.sale.findMany({ where: monthWhere, select: { totalPaisa: true, vatPaisa: true } }),
    tx.salesReturn.findMany({ where: monthWhere, select: { totalPaisa: true, vatPaisa: true } }),
    tx.purchase.findMany({ where: monthWhere, select: { totalPaisa: true, vatPaisa: true } }),
    tx.purchaseReturn.findMany({ where: monthWhere, select: { totalPaisa: true, vatPaisa: true } }),
    tx.vatReturn.findUnique({
      where: { periodKey: previousKey },
      select: { creditCarriedForwardPaisa: true, status: true },
    }),
  ]);

  const s = sumRows(sales);
  const sr = sumRows(salesReturns);
  const p = sumRows(purchases);
  const pr = sumRows(purchaseReturns);

  const taxableSalesPaisa = s.taxable - sr.taxable;
  const outputVatPaisa = s.vat - sr.vat;
  const taxablePurchasesPaisa = p.taxable - pr.taxable;
  const inputVatPaisa = p.vat - pr.vat;
  const creditBroughtForwardPaisa = previous?.creditCarriedForwardPaisa ?? 0;

  assertPaisa(taxableSalesPaisa, "Taxable sales");
  assertPaisa(outputVatPaisa, "Output VAT");
  assertPaisa(taxablePurchasesPaisa, "Taxable purchases");
  assertPaisa(inputVatPaisa, "Input VAT");
  assertPaisa(creditBroughtForwardPaisa, "Credit brought forward");

  const pos = vatPosition({ outputVat: outputVatPaisa, inputVat: inputVatPaisa, creditBroughtForward: creditBroughtForwardPaisa });
  assertPaisa(pos.netPayablePaisa, "Net VAT payable");
  assertPaisa(pos.creditCarriedForwardPaisa, "Credit carried forward");

  return {
    periodKey,
    taxableSalesPaisa,
    outputVatPaisa,
    taxablePurchasesPaisa,
    inputVatPaisa,
    creditBroughtForwardPaisa,
    netPayablePaisa: pos.netPayablePaisa,
    creditCarriedForwardPaisa: pos.creditCarriedForwardPaisa,
    previousMonthKey: previousKey,
    previousMonthStatus: previous ? (previous.status === "FILED" ? "FILED" : "DRAFT") : "NONE",
  };
}

export type SaveVatReturnInput = {
  periodKey: string;
  markFiled: boolean;
  filedOnAd?: Date | null;
  acknowledgementNo?: string | null;
  note?: string | null;
  userId: string;
};

export async function saveVatReturn(tx: Tx, input: SaveVatReturnInput) {
  const company = await tx.companyProfile.findUnique({
    where: { id: 1 },
    select: { billingType: true, vatEnabled: true },
  });
  if (companyBillingType(company) !== "VAT") {
    throw new Error("VAT Returns is available only when the company billing type is VAT.");
  }
  const figures = await computeVatReturn(tx, input.periodKey);
  const label = bsMonthLabel(figures.periodKey);
  const existing = await tx.vatReturn.findUnique({ where: { periodKey: figures.periodKey } });
  if (existing?.status === "FILED") {
    throw new Error(`The VAT return for ${label} is already filed and locked.`);
  }

  const ack = (input.acknowledgementNo ?? "").trim();
  if (ack.length > 60) throw new Error("Acknowledgement number must be at most 60 characters.");
  const note = (input.note ?? "").trim();
  if (note.length > 300) throw new Error("Note must be at most 300 characters.");

  let status = "DRAFT";
  let filedOnAd: Date | null = null;
  let filedOnBsDate: string | null = null;
  if (input.markFiled) {
    if (!ack) throw new Error("Enter the IRD acknowledgement number to mark this return as filed.");
    const filed = requireDualDate(input.filedOnAd ?? nepalToday(), "Filed date");
    status = "FILED";
    filedOnAd = filed.adDate;
    filedOnBsDate = filed.bsDate;
  }

  const common = {
    bsFiscalYear: vatReturnFiscalYear(figures.periodKey),
    taxableSalesPaisa: figures.taxableSalesPaisa,
    outputVatPaisa: figures.outputVatPaisa,
    taxablePurchasesPaisa: figures.taxablePurchasesPaisa,
    inputVatPaisa: figures.inputVatPaisa,
    creditBroughtForwardPaisa: figures.creditBroughtForwardPaisa,
    netPayablePaisa: figures.netPayablePaisa,
    creditCarriedForwardPaisa: figures.creditCarriedForwardPaisa,
    status,
    filedOnAd,
    filedOnBsDate,
    acknowledgementNo: input.markFiled ? ack : null,
    note: note || null,
  };

  const saved = existing
    ? await tx.vatReturn.update({ where: { id: existing.id }, data: common })
    : await tx.vatReturn.create({
        data: { periodKey: figures.periodKey, createdById: input.userId, ...common },
      });

  await audit(tx, {
    userId: input.userId,
    action: input.markFiled ? "VAT_RETURN_FILE" : "VAT_RETURN_SAVE",
    entity: "VatReturn",
    entityId: saved.id,
    details: `${label}: output VAT ${figures.outputVatPaisa}, input VAT ${figures.inputVatPaisa}, credit b/f ${figures.creditBroughtForwardPaisa}, net payable ${figures.netPayablePaisa}, credit c/f ${figures.creditCarriedForwardPaisa}${input.markFiled ? `, ack ${ack}` : " (draft)"}`,
  });

  return saved;
}
