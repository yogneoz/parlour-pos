// Double-entry invariant helpers. The posting service in Phase 3 must call
// assertBalanced() inside the same Prisma transaction that writes the voucher.

export type VoucherLineInput = {
  accountId: string;
  debitPaisa: number;
  creditPaisa: number;
  partyType?: "CUSTOMER" | "VENDOR" | null;
  partyId?: string | null;
  narration?: string | null;
};

export type VoucherInput = {
  type: string;
  narration?: string | null;
  lines: VoucherLineInput[];
};

export function isNonNegativeInt(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

/** Validate a voucher before it is posted. Throws on any breach. */
export function assertBalanced(voucher: VoucherInput): { totalDebit: number; totalCredit: number } {
  if (!Array.isArray(voucher.lines) || voucher.lines.length < 2) {
    throw new Error("A voucher needs at least two lines.");
  }

  let totalDebit = 0;
  let totalCredit = 0;

  for (const [index, line] of voucher.lines.entries()) {
    if (!line.accountId) throw new Error(`Line ${index + 1}: account is required.`);
    if (!isNonNegativeInt(line.debitPaisa) || !isNonNegativeInt(line.creditPaisa)) {
      throw new Error(`Line ${index + 1}: amounts must be non-negative integer paisa.`);
    }
    if (line.debitPaisa > 0 && line.creditPaisa > 0) {
      throw new Error(`Line ${index + 1}: a line cannot have both debit and credit.`);
    }
    if (line.debitPaisa === 0 && line.creditPaisa === 0) {
      throw new Error(`Line ${index + 1}: a line needs a debit or a credit amount.`);
    }
    totalDebit += line.debitPaisa;
    totalCredit += line.creditPaisa;
  }

  if (totalDebit <= 0) {
    throw new Error("Voucher total must be greater than zero.");
  }
  if (totalDebit !== totalCredit) {
    throw new Error(
      `Voucher is not balanced: debit ${totalDebit} paisa, credit ${totalCredit} paisa.`,
    );
  }

  return { totalDebit, totalCredit };
}

/** A posting is immutable once saved. Only reversal is allowed. */
export function assertMutable(status: string): void {
  if (status !== "DRAFT") {
    throw new Error("Posted vouchers cannot be edited or deleted. Use a reversal voucher.");
  }
}
