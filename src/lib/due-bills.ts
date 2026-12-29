// Open bills (invoices with money still unpaid) from the AR / AP party sub-ledger.
// Receipts and payments settle the oldest bill first (FIFO), the same rule the aging
// report uses. Each open bill carries the due date saved on the sale or purchase.

import { CODES } from "@/lib/coa";
import { nepalToday } from "@/lib/dates";
import { overdueDays } from "@/lib/credit";
import type { Tx } from "@/lib/accounting/post";

export type OpenBill = {
  partyId: string;
  voucherId: string;
  docNo: string;
  docDate: Date;
  dueDate: Date | null;
  dueBsDate: string | null;
  openPaisa: number;
  overdueDays: number;
};

type Entry = {
  voucherId: string;
  docNo: string;
  docDate: Date;
  dueDate: Date | null;
  dueBsDate: string | null;
  open: number;
};

export async function loadOpenBills(
  db: Tx,
  opts: { partyType: "CUSTOMER" | "VENDOR"; asOf?: Date; today?: Date },
): Promise<OpenBill[]> {
  const isCustomer = opts.partyType === "CUSTOMER";
  const today = opts.today ?? nepalToday();
  // Stored dates are 12:00 UTC of the Nepal day, so "now" would drop today's bills
  // until 17:45 NPT. Default the cutoff to today's stored date instead.
  const asOf = opts.asOf ?? today;

  const lines = await db.voucherLine.findMany({
    where: {
      partyType: opts.partyType,
      account: { code: isCustomer ? CODES.RECEIVABLE : CODES.PAYABLE },
      voucher: { adDate: { lte: asOf } },
    },
    orderBy: [{ voucher: { adDate: "asc" } }, { voucher: { voucherNo: "asc" } }, { id: "asc" }],
    select: {
      partyId: true,
      debitPaisa: true,
      creditPaisa: true,
      voucher: {
        select: {
          id: true,
          voucherNo: true,
          adDate: true,
          sale: { select: { invoiceNo: true, dueDate: true, dueBsDate: true } },
          purchase: { select: { purchaseNo: true, dueDate: true, dueBsDate: true } },
        },
      },
    },
  });

  const byParty = new Map<string, Entry[]>();
  for (const line of lines) {
    if (!line.partyId) continue;
    const list = byParty.get(line.partyId) ?? [];
    byParty.set(line.partyId, list);
    const billAmount = isCustomer ? line.debitPaisa : line.creditPaisa;
    const settleAmount = isCustomer ? line.creditPaisa : line.debitPaisa;
    if (billAmount > 0) {
      const sale = line.voucher.sale;
      const purchase = line.voucher.purchase;
      list.push({
        voucherId: line.voucher.id,
        docNo: sale?.invoiceNo ?? purchase?.purchaseNo ?? line.voucher.voucherNo,
        docDate: line.voucher.adDate,
        dueDate: sale?.dueDate ?? purchase?.dueDate ?? null,
        dueBsDate: sale?.dueBsDate ?? purchase?.dueBsDate ?? null,
        open: billAmount,
      });
    }
    if (settleAmount > 0) {
      let remaining = settleAmount;
      for (const bill of list) {
        if (remaining <= 0) break;
        const take = Math.min(bill.open, remaining);
        bill.open -= take;
        remaining -= take;
      }
    }
  }

  const result: OpenBill[] = [];
  for (const [partyId, bills] of byParty) {
    for (const bill of bills) {
      if (bill.open <= 0) continue;
      result.push({
        partyId,
        voucherId: bill.voucherId,
        docNo: bill.docNo,
        docDate: bill.docDate,
        dueDate: bill.dueDate,
        dueBsDate: bill.dueBsDate,
        openPaisa: bill.open,
        overdueDays: bill.dueDate ? overdueDays(bill.dueDate, today) : 0,
      });
    }
  }
  return result.sort((a, b) => b.overdueDays - a.overdueDays || b.openPaisa - a.openPaisa);
}
