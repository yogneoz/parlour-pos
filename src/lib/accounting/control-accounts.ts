// Control-account balances tracked per staff or student through voucher line tags.
// All functions take the caller's transaction and include reversed vouchers and reversals,
// which net to zero.

import type { Tx } from "@/lib/accounting/post";
import { CODES } from "@/lib/coa";

async function netDebitPaisa(
  tx: Tx,
  accountCode: string,
  partyType: "STAFF" | "STUDENT",
  partyId: string,
): Promise<number> {
  const lines = await tx.voucherLine.findMany({
    where: { partyType, partyId, account: { code: accountCode } },
    select: { debitPaisa: true, creditPaisa: true },
  });
  let debit = 0;
  let credit = 0;
  for (const l of lines) {
    debit += l.debitPaisa;
    credit += l.creditPaisa;
  }
  return debit - credit;
}

/** Salary advances paid to a staff member and not yet recovered (debit positive). */
export async function staffAdvanceBalancePaisa(tx: Tx, staffId: string): Promise<number> {
  return netDebitPaisa(tx, CODES.STAFF_ADVANCES, "STAFF", staffId);
}

/** Net salary accrued but not yet paid (credit positive). */
export async function staffSalaryPayablePaisa(tx: Tx, staffId: string): Promise<number> {
  return -(await netDebitPaisa(tx, CODES.SALARY_PAYABLE, "STAFF", staffId));
}

/** Commission earned but not yet paid (credit positive). */
export async function staffCommissionPayablePaisa(tx: Tx, staffId: string): Promise<number> {
  return -(await netDebitPaisa(tx, CODES.COMMISSION_PAYABLE, "STAFF", staffId));
}

/** Student fee dues (debit positive). */
export async function studentReceivablePaisa(tx: Tx, studentId: string): Promise<number> {
  return netDebitPaisa(tx, CODES.STUDENT_RECEIVABLE, "STUDENT", studentId);
}

/** Academy fees received before admission and not yet applied (credit positive). */
export async function studentAdvanceBalancePaisa(tx: Tx, studentId: string): Promise<number> {
  return -(await netDebitPaisa(tx, CODES.STUDENT_ADVANCES, "STUDENT", studentId));
}
