// Party sub-ledger balances from posted voucher lines.
// Customer due   = debit - credit on Accounts Receivable (1100) for that customer.
// Vendor payable = credit - debit on Accounts Payable (2000) for that vendor.

import type { Tx } from "@/lib/accounting/post";

export async function partyBalancePaisa(
  tx: Tx,
  opts: { accountCode: string; partyType: "CUSTOMER" | "VENDOR"; partyId: string },
): Promise<number> {
  const lines = await tx.voucherLine.findMany({
    where: {
      partyType: opts.partyType,
      partyId: opts.partyId,
      account: { code: opts.accountCode },
    },
    select: { debitPaisa: true, creditPaisa: true },
  });
  let debit = 0;
  let credit = 0;
  for (const l of lines) {
    debit += l.debitPaisa;
    credit += l.creditPaisa;
  }
  return opts.partyType === "CUSTOMER" ? debit - credit : credit - debit;
}
