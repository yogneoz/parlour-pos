// Monthly payroll, staff payments, advances and advance repayments.
// Every function takes the caller's transaction and posts through the voucher engine.
//
// Accounting:
// - Payroll: Dr 6000 salary + allowance / Cr 2160 net salary payable, Cr 1300 advance recovered,
//   Cr 2200 TDS withheld. Commission is already accrued at sale (Dr 6000 / Cr 2150).
// - Salary / commission payment: Dr 2160 and/or Dr 2150 / Cr Cash or Bank.
// - Advance given: Dr 1300 / Cr Cash or Bank.
// - Advance repaid in cash or bank: Dr Cash or Bank / Cr 1300.

import { accountIdByCode, audit, postVoucher, type Tx } from "@/lib/accounting/post";
import {
  staffAdvanceBalancePaisa,
  staffCommissionPayablePaisa,
  staffSalaryPayablePaisa,
} from "@/lib/accounting/control-accounts";
import { CODES } from "@/lib/coa";
import { BS_MONTHS, adToBs, bsToAd, dualDate, nepalToday } from "@/lib/dates";
import type { VoucherLineInput } from "@/lib/accounting/voucher";
import { formatNPR, MAX_PAISA } from "@/lib/money";
import { assertRegularBankForDirectPayment } from "@/lib/bank-account-guards";

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export type BsMonthRange = {
  periodKey: string;
  periodLabel: string;
  startAd: Date;
  endAd: Date;
  startBs: string;
  endBs: string;
};

/** AD range for a BS month (year, month 1-12). Month 1 is Baisakh. */
export function bsMonthRange(year: number, month: number): BsMonthRange {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new Error("Choose a valid BS year.");
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error("Choose a valid BS month.");
  }
  let startAd: Date;
  try {
    startAd = bsToAd(`${year}-${pad2(month)}-01`);
  } catch {
    throw new Error("Choose a valid BS month.");
  }
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextStartAd = bsToAd(`${nextYear}-${pad2(nextMonth)}-01`);
  const endAd = new Date(nextStartAd.getTime() - 86_400_000);
  return {
    periodKey: `${year}-${pad2(month)}`,
    periodLabel: `${year} ${BS_MONTHS[month - 1]}`,
    startAd,
    endAd,
    startBs: `${year}-${pad2(month)}-01`,
    endBs: adToBs(endAd),
  };
}

/** Current BS month key for a date, e.g. "2083-09". */
export function bsMonthKey(adDate: Date): { year: number; month: number; key: string; label: string } {
  return bsMonthFromParts(adToBs(adDate));
}

export function bsMonthFromParts(bsDate: string): { year: number; month: number; key: string; label: string } {
  const year = Number(bsDate.slice(0, 4));
  const month = Number(bsDate.slice(5, 7));
  return { year, month, key: `${year}-${pad2(month)}`, label: `${year} ${BS_MONTHS[month - 1]}` };
}

/** Monthly salary in force for a BS month: latest revision effective on or before month end. */
export async function salaryForPeriodPaisa(
  tx: Tx,
  staff: {
    id: string;
    monthlySalaryPaisa: number;
    payType: string;
    joinAdDate: Date | null;
  },
  periodEndAd: Date,
): Promise<number> {
  if (staff.payType === "COMMISSION") return 0;
  const revisions = await tx.staffSalaryRevision.findMany({
    where: { staffId: staff.id },
    orderBy: { effectiveFromAd: "desc" },
    select: { monthlySalaryPaisa: true, effectiveFromAd: true },
  });
  const effective = revisions.find((r) => r.effectiveFromAd.getTime() <= periodEndAd.getTime());
  if (effective) return effective.monthlySalaryPaisa;
  if (revisions.length > 0) return 0;
  if (staff.joinAdDate && staff.joinAdDate.getTime() > periodEndAd.getTime()) return 0;
  return staff.monthlySalaryPaisa;
}

async function nextPayrollNo(tx: Tx, fiscalYear: string): Promise<string> {
  const head = `PRL-${fiscalYear.slice(0, 4)}-`;
  const rows = await tx.payrollRun.findMany({
    where: { payrollNo: { startsWith: head } },
    select: { payrollNo: true },
  });
  let max = 0;
  for (const row of rows) {
    const n = Number(row.payrollNo.slice(head.length));
    if (Number.isInteger(n) && n > max) max = n;
  }
  return `${head}${String(max + 1).padStart(4, "0")}`;
}

type MoneyMode = "CASH" | "BANK";

async function resolveMoneyAccount(
  tx: Tx,
  mode: string,
  bankAccountId: string | null | undefined,
): Promise<{ mode: MoneyMode; accountId: string; tillId: string | null; sessionId: string | null; bankAccountId: string | null }> {
  const tillId = await accountIdByCode(tx, CODES.CASH_TILL);
  if (mode === "CASH") {
    const session = await tx.tillSession.findFirst({ where: { status: "OPEN" } });
    if (!session) throw new Error("Open the till for a cash entry.");
    return { mode: "CASH", accountId: tillId, tillId, sessionId: session.id, bankAccountId: null };
  }
  if (mode === "BANK") {
    if (!bankAccountId) throw new Error("Choose a bank account.");
    const bank = await tx.bankAccount.findUnique({
      where: { id: bankAccountId },
      include: { account: { select: { active: true } } },
    });
    if (!bank || !bank.active || !bank.account.active) {
      throw new Error("Choose an active bank account.");
    }
    assertRegularBankForDirectPayment(bank);
    return { mode: "BANK", accountId: bank.accountId, tillId: null, sessionId: null, bankAccountId };
  }
  throw new Error("Choose Cash or Bank.");
}

function assertPaisa(value: number, label: string, opts: { allowZero?: boolean } = {}): void {
  if (!Number.isInteger(value) || value < 0 || value > MAX_PAISA) {
    throw new Error(`${label} is not a valid amount.`);
  }
  if (!opts.allowZero && value <= 0) throw new Error(`${label} must be greater than zero.`);
}

export type PayrollLineDraft = {
  staffId: string;
  basicSalaryPaisa: number;
  allowancePaisa: number;
  advanceRecoveryPaisa: number;
  tdsPaisa: number;
};

export type CreatePayrollRunInput = {
  periodYear: number;
  periodMonth: number;
  adDate?: Date;
  lines: PayrollLineDraft[];
  note?: string | null;
  userId: string;
};

export async function createPayrollRun(tx: Tx, input: CreatePayrollRunInput) {
  const period = bsMonthRange(input.periodYear, input.periodMonth);
  const dual = dualDate(input.adDate ?? nepalToday());
  const note = input.note?.trim() || null;
  if (note && note.length > 200) throw new Error("Note must be at most 200 characters.");

  const existing = await tx.payrollRun.findFirst({
    where: { periodKey: period.periodKey, voucher: { status: "POSTED" } },
    select: { payrollNo: true },
  });
  if (existing) {
    throw new Error(`Payroll for ${period.periodLabel} is already posted (${existing.payrollNo}). Reverse it first to post a new run.`);
  }

  const drafts = (input.lines ?? []).filter(
    (l) =>
      l.basicSalaryPaisa !== 0 ||
      l.allowancePaisa !== 0 ||
      l.advanceRecoveryPaisa !== 0 ||
      l.tdsPaisa !== 0,
  );
  if (drafts.length === 0) throw new Error("Add at least one salary line.");

  const seen = new Set<string>();
  for (const line of drafts) {
    if (!line.staffId) throw new Error("A payroll line has no staff member.");
    if (seen.has(line.staffId)) throw new Error("A staff member appears twice in the payroll.");
    seen.add(line.staffId);
  }
  const staffRows = await tx.staff.findMany({ where: { id: { in: [...seen] } } });
  const staffById = new Map(staffRows.map((s) => [s.id, s]));
  if (staffRows.length !== seen.size) throw new Error("A staff member on the payroll no longer exists.");

  const cleaned: Array<{
    staff: (typeof staffRows)[number];
    basic: number;
    allowance: number;
    recovery: number;
    tds: number;
    net: number;
    commissionBalance: number;
  }> = [];
  let basicTotal = 0;
  let allowanceTotal = 0;
  let recoveryTotal = 0;
  let tdsTotal = 0;
  let netTotal = 0;

  for (const line of drafts) {
    const staff = staffById.get(line.staffId)!;
    if (staff.payType === "COMMISSION") {
      throw new Error(`${staff.name} is on commission only and cannot get a fixed salary line.`);
    }
    const basic = line.basicSalaryPaisa;
    const allowance = line.allowancePaisa;
    const recovery = line.advanceRecoveryPaisa;
    const tds = line.tdsPaisa;
    assertPaisa(basic, `${staff.name} basic salary`, { allowZero: true });
    assertPaisa(allowance, `${staff.name} allowance`, { allowZero: true });
    assertPaisa(recovery, `${staff.name} advance recovery`, { allowZero: true });
    assertPaisa(tds, `${staff.name} TDS`, { allowZero: true });
    const gross = basic + allowance;
    if (gross <= 0) throw new Error(`${staff.name} has no salary or allowance amount.`);
    if (gross > MAX_PAISA) throw new Error(`${staff.name} salary is too large.`);
    if (tds > gross) throw new Error(`${staff.name} TDS cannot be more than salary plus allowance.`);
    if (recovery > 0) {
      const advance = await staffAdvanceBalancePaisa(tx, staff.id);
      if (recovery > advance) {
        throw new Error(
          `${staff.name} has only ${formatNPR(Math.max(advance, 0))} advance to recover.`,
        );
      }
    }
    const net = gross - recovery - tds;
    if (net < 0) throw new Error(`${staff.name} net salary cannot be negative.`);
    const commissionBalance = Math.max(0, await staffCommissionPayablePaisa(tx, staff.id));
    basicTotal += basic;
    allowanceTotal += allowance;
    recoveryTotal += recovery;
    tdsTotal += tds;
    netTotal += net;
    if (
      basicTotal > MAX_PAISA ||
      allowanceTotal > MAX_PAISA ||
      recoveryTotal > MAX_PAISA ||
      tdsTotal > MAX_PAISA ||
      netTotal > MAX_PAISA
    ) {
      throw new Error("Payroll total is too large.");
    }
    cleaned.push({ staff, basic, allowance, recovery, tds, net, commissionBalance });
  }

  const salariesId = await accountIdByCode(tx, CODES.SALARIES);
  const salaryPayableId = await accountIdByCode(tx, CODES.SALARY_PAYABLE);
  const staffAdvancesId = await accountIdByCode(tx, CODES.STAFF_ADVANCES);
  const taxPayableId = tdsTotal > 0 ? await accountIdByCode(tx, CODES.TAX_PAYABLE) : null;

  const voucherLines: VoucherLineInput[] = [];
  voucherLines.push({
    accountId: salariesId,
    debitPaisa: basicTotal + allowanceTotal,
    creditPaisa: 0,
  });
  for (const c of cleaned) {
    if (c.net > 0) {
      voucherLines.push({
        accountId: salaryPayableId,
        debitPaisa: 0,
        creditPaisa: c.net,
        partyType: "STAFF" as const,
        partyId: c.staff.id,
      });
    }
    if (c.recovery > 0) {
      voucherLines.push({
        accountId: staffAdvancesId,
        debitPaisa: 0,
        creditPaisa: c.recovery,
        partyType: "STAFF" as const,
        partyId: c.staff.id,
      });
    }
  }
  if (tdsTotal > 0 && taxPayableId) {
    voucherLines.push({ accountId: taxPayableId, debitPaisa: 0, creditPaisa: tdsTotal });
  }

  const voucher = await postVoucher(tx, {
    type: "JOURNAL",
    adDate: dual.adDate,
    narration: `Payroll ${period.periodLabel}${note ? ` - ${note}` : ""}`,
    createdById: input.userId,
    lines: voucherLines,
  });

  const payrollNo = await nextPayrollNo(tx, dual.bsFiscalYear);
  const run = await tx.payrollRun.create({
    data: {
      payrollNo,
      periodKey: period.periodKey,
      periodLabel: period.periodLabel,
      periodStartAd: period.startAd,
      periodEndAd: period.endAd,
      adDate: dual.adDate,
      bsDate: dual.bsDate,
      bsFiscalYear: dual.bsFiscalYear,
      basicTotalPaisa: basicTotal,
      allowanceTotalPaisa: allowanceTotal,
      advanceRecoveryTotalPaisa: recoveryTotal,
      tdsTotalPaisa: tdsTotal,
      netTotalPaisa: netTotal,
      voucherId: voucher.id,
      note,
      createdById: input.userId,
      lines: {
        create: cleaned.map((c) => ({
          staff: { connect: { id: c.staff.id } },
          staffName: c.staff.name,
          staffCode: c.staff.staffCode,
          basicSalaryPaisa: c.basic,
          allowancePaisa: c.allowance,
          advanceRecoveryPaisa: c.recovery,
          tdsPaisa: c.tds,
          netSalaryPaisa: c.net,
          commissionBalancePaisa: c.commissionBalance,
        })),
      },
    },
    include: { lines: true },
  });

  await audit(tx, {
    userId: input.userId,
    action: "PAYROLL_POST",
    entity: "PayrollRun",
    entityId: run.id,
    details:
      `${payrollNo} ${period.periodLabel}: ${cleaned.length} staff, ` +
      `gross ${formatNPR(basicTotal + allowanceTotal)}, net payable ${formatNPR(netTotal)} ` +
      `(voucher ${voucher.voucherNo})`,
  });

  return { run, voucher };
}

export type PayStaffInput = {
  staffId: string;
  salaryPaisa: number;
  commissionPaisa: number;
  mode: string;
  bankAccountId?: string | null;
  adDate?: Date;
  note?: string | null;
  userId: string;
};

/** Pay salary payable and/or unpaid commission to a staff member. */
export async function payStaff(tx: Tx, input: PayStaffInput) {
  assertPaisa(input.salaryPaisa, "Salary amount", { allowZero: true });
  assertPaisa(input.commissionPaisa, "Commission amount", { allowZero: true });
  const total = input.salaryPaisa + input.commissionPaisa;
  if (total <= 0) throw new Error("Enter a salary or commission amount greater than zero.");
  if (total > MAX_PAISA) throw new Error("Payment total is too large.");
  const note = input.note?.trim() || null;
  if (note && note.length > 200) throw new Error("Note must be at most 200 characters.");

  const staff = await tx.staff.findUnique({ where: { id: input.staffId } });
  if (!staff) throw new Error("Staff member not found.");

  if (input.salaryPaisa > 0) {
    const payable = await staffSalaryPayablePaisa(tx, staff.id);
    if (input.salaryPaisa > payable) {
      throw new Error(
        `${staff.name} salary payable is ${formatNPR(Math.max(payable, 0))}.`,
      );
    }
  }
  if (input.commissionPaisa > 0) {
    const payable = await staffCommissionPayablePaisa(tx, staff.id);
    if (input.commissionPaisa > payable) {
      throw new Error(
        `${staff.name} commission payable is ${formatNPR(Math.max(payable, 0))}. Post the sale or check the amount.`,
      );
    }
  }

  const money = await resolveMoneyAccount(tx, input.mode, input.bankAccountId);
  const salaryPayableId = await accountIdByCode(tx, CODES.SALARY_PAYABLE);
  const commissionPayableId = await accountIdByCode(tx, CODES.COMMISSION_PAYABLE);

  const lines: VoucherLineInput[] = [];
  if (input.salaryPaisa > 0) {
    lines.push({
      accountId: salaryPayableId,
      debitPaisa: input.salaryPaisa,
      creditPaisa: 0,
      partyType: "STAFF" as const,
      partyId: staff.id,
    });
  }
  if (input.commissionPaisa > 0) {
    lines.push({
      accountId: commissionPayableId,
      debitPaisa: input.commissionPaisa,
      creditPaisa: 0,
      partyType: "STAFF" as const,
      partyId: staff.id,
    });
  }
  lines.push({ accountId: money.accountId, debitPaisa: 0, creditPaisa: total });

  const dual = dualDate(input.adDate ?? nepalToday());
  const parts = [
    input.salaryPaisa > 0 ? `salary ${formatNPR(input.salaryPaisa)}` : "",
    input.commissionPaisa > 0 ? `commission ${formatNPR(input.commissionPaisa)}` : "",
  ].filter(Boolean);
  const voucher = await postVoucher(tx, {
    type: "PAYMENT",
    adDate: dual.adDate,
    narration: `Staff payment - ${staff.name} (${parts.join(", ")})${note ? ` - ${note}` : ""}`,
    createdById: input.userId,
    lines,
  });

  const payment = await tx.staffPayment.create({
    data: {
      paymentNo: voucher.voucherNo,
      staffId: staff.id,
      salaryPaisa: input.salaryPaisa,
      commissionPaisa: input.commissionPaisa,
      amountPaisa: total,
      mode: money.mode,
      bankAccountId: money.bankAccountId,
      adDate: dual.adDate,
      bsDate: dual.bsDate,
      bsFiscalYear: dual.bsFiscalYear,
      voucherId: voucher.id,
      note,
      createdById: input.userId,
    },
  });

  if (money.mode === "CASH" && money.tillId && money.sessionId) {
    await tx.tillMovement.create({
      data: {
        tillSessionId: money.sessionId,
        type: "CASH_OUT",
        amountPaisa: total,
        accountId: money.tillId,
        voucherId: voucher.id,
        note: `Staff payment - ${staff.name} (${voucher.voucherNo})`,
        adDate: dual.adDate,
        bsDate: dual.bsDate,
        bsFiscalYear: dual.bsFiscalYear,
        createdById: input.userId,
      },
    });
  }

  await audit(tx, {
    userId: input.userId,
    action: "STAFF_PAYMENT",
    entity: "StaffPayment",
    entityId: payment.id,
    details: `${voucher.voucherNo}: ${staff.name} paid ${formatNPR(total)} (${parts.join(", ")}) by ${money.mode}`,
  });

  return { payment, voucher };
}

export type StaffAdvanceInput = {
  staffId: string;
  amountPaisa: number;
  mode: string;
  bankAccountId?: string | null;
  adDate?: Date;
  note?: string | null;
  userId: string;
};

/** Pay a salary advance to an active staff member. Dr 1300 / Cr Cash or Bank. */
export async function giveStaffAdvance(tx: Tx, input: StaffAdvanceInput) {
  assertPaisa(input.amountPaisa, "Advance amount");
  const note = input.note?.trim() || null;
  if (note && note.length > 200) throw new Error("Note must be at most 200 characters.");
  const staff = await tx.staff.findUnique({ where: { id: input.staffId } });
  if (!staff) throw new Error("Staff member not found.");
  if (!staff.active) throw new Error(`${staff.name} is inactive.`);

  const money = await resolveMoneyAccount(tx, input.mode, input.bankAccountId);
  const advancesId = await accountIdByCode(tx, CODES.STAFF_ADVANCES);
  const dual = dualDate(input.adDate ?? nepalToday());
  const voucher = await postVoucher(tx, {
    type: "PAYMENT",
    adDate: dual.adDate,
    narration: `Salary advance - ${staff.name}${note ? ` - ${note}` : ""}`,
    createdById: input.userId,
    lines: [
      {
        accountId: advancesId,
        debitPaisa: input.amountPaisa,
        creditPaisa: 0,
        partyType: "STAFF",
        partyId: staff.id,
      },
      { accountId: money.accountId, debitPaisa: 0, creditPaisa: input.amountPaisa },
    ],
  });

  const advance = await tx.staffAdvance.create({
    data: {
      advanceNo: voucher.voucherNo,
      staffId: staff.id,
      amountPaisa: input.amountPaisa,
      mode: money.mode,
      bankAccountId: money.bankAccountId,
      adDate: dual.adDate,
      bsDate: dual.bsDate,
      bsFiscalYear: dual.bsFiscalYear,
      voucherId: voucher.id,
      note,
      createdById: input.userId,
    },
  });

  if (money.mode === "CASH" && money.tillId && money.sessionId) {
    await tx.tillMovement.create({
      data: {
        tillSessionId: money.sessionId,
        type: "CASH_OUT",
        amountPaisa: input.amountPaisa,
        accountId: money.tillId,
        voucherId: voucher.id,
        note: `Salary advance - ${staff.name} (${voucher.voucherNo})`,
        adDate: dual.adDate,
        bsDate: dual.bsDate,
        bsFiscalYear: dual.bsFiscalYear,
        createdById: input.userId,
      },
    });
  }

  await audit(tx, {
    userId: input.userId,
    action: "STAFF_ADVANCE",
    entity: "StaffAdvance",
    entityId: advance.id,
    details: `${voucher.voucherNo}: advance ${formatNPR(input.amountPaisa)} to ${staff.name} by ${money.mode}`,
  });

  return { advance, voucher };
}

export type StaffAdvanceRepayInput = {
  staffId: string;
  amountPaisa: number;
  mode: string;
  bankAccountId?: string | null;
  adDate?: Date;
  note?: string | null;
  userId: string;
};

/** Record an advance repayment by cash or bank. Dr Cash or Bank / Cr 1300. */
export async function repayStaffAdvance(tx: Tx, input: StaffAdvanceRepayInput) {
  assertPaisa(input.amountPaisa, "Repayment amount");
  const note = input.note?.trim() || null;
  if (note && note.length > 200) throw new Error("Note must be at most 200 characters.");
  const staff = await tx.staff.findUnique({ where: { id: input.staffId } });
  if (!staff) throw new Error("Staff member not found.");
  const balance = await staffAdvanceBalancePaisa(tx, staff.id);
  if (balance <= 0) throw new Error(`${staff.name} has no outstanding advance.`);
  if (input.amountPaisa > balance) {
    throw new Error(`Amount is more than ${staff.name}'s advance balance (${formatNPR(balance)}).`);
  }

  const money = await resolveMoneyAccount(tx, input.mode, input.bankAccountId);
  const advancesId = await accountIdByCode(tx, CODES.STAFF_ADVANCES);
  const dual = dualDate(input.adDate ?? nepalToday());
  const voucher = await postVoucher(tx, {
    type: "RECEIPT",
    adDate: dual.adDate,
    narration: `Salary advance repayment - ${staff.name}${note ? ` - ${note}` : ""}`,
    createdById: input.userId,
    lines: [
      { accountId: money.accountId, debitPaisa: input.amountPaisa, creditPaisa: 0 },
      {
        accountId: advancesId,
        debitPaisa: 0,
        creditPaisa: input.amountPaisa,
        partyType: "STAFF",
        partyId: staff.id,
      },
    ],
  });

  const repayment = await tx.staffAdvanceRepayment.create({
    data: {
      receiptNo: voucher.voucherNo,
      staffId: staff.id,
      amountPaisa: input.amountPaisa,
      mode: money.mode,
      bankAccountId: money.bankAccountId,
      adDate: dual.adDate,
      bsDate: dual.bsDate,
      bsFiscalYear: dual.bsFiscalYear,
      voucherId: voucher.id,
      note,
      createdById: input.userId,
    },
  });

  if (money.mode === "CASH" && money.tillId && money.sessionId) {
    await tx.tillMovement.create({
      data: {
        tillSessionId: money.sessionId,
        type: "CASH_IN",
        amountPaisa: input.amountPaisa,
        accountId: money.tillId,
        voucherId: voucher.id,
        note: `Advance repayment - ${staff.name} (${voucher.voucherNo})`,
        adDate: dual.adDate,
        bsDate: dual.bsDate,
        bsFiscalYear: dual.bsFiscalYear,
        createdById: input.userId,
      },
    });
  }

  await audit(tx, {
    userId: input.userId,
    action: "STAFF_ADVANCE_REPAY",
    entity: "StaffAdvanceRepayment",
    entityId: repayment.id,
    details: `${voucher.voucherNo}: ${staff.name} repaid ${formatNPR(input.amountPaisa)} advance by ${money.mode}`,
  });

  return { repayment, voucher };
}

/** Data for the printable payslip and payment status of a payroll line. */
export async function payrollLineStatement(tx: Tx, payrollLineId: string) {
  const line = await tx.payrollLine.findUnique({
    where: { id: payrollLineId },
    include: {
      payrollRun: { include: { voucher: { select: { voucherNo: true, status: true } } } },
      staff: { select: { id: true, name: true, staffCode: true, phone: true } },
    },
  });
  if (!line) return null;
  const payable = await staffSalaryPayablePaisa(tx, line.staffId);
  const commission = await staffCommissionPayablePaisa(tx, line.staffId);
  return { line, payablePaisa: payable, commissionPaisa: commission };
}

