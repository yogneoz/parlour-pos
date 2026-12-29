// Staff master: commission rate, pay basis and salary history.
// Commission rates are stored in basis points (1000 bp = 10.00%). Every function runs inside
// the caller's transaction.

import { audit, type Tx } from "@/lib/accounting/post";
import { dualDate, nepalToday } from "@/lib/dates";
import { MAX_PAISA } from "@/lib/money";

export type StaffPayType = "COMMISSION" | "SALARY" | "SALARY_COMMISSION";

export const STAFF_PAY_TYPE_LABELS: Record<StaffPayType, string> = {
  COMMISSION: "Commission only",
  SALARY: "Monthly salary",
  SALARY_COMMISSION: "Salary + commission",
};

export type StaffInput = {
  name: string;
  phone?: string | null;
  commissionRateBp: number;
  payType?: StaffPayType;
  monthlySalaryPaisa?: number;
  payDay?: number;
  joinAdDate?: Date | null;
  salaryEffectiveFrom?: Date | null;
  active?: boolean;
  userId: string;
};

function normalisePayType(value: string | undefined): StaffPayType {
  if (value === undefined || value === "") return "COMMISSION";
  if (value === "COMMISSION" || value === "SALARY" || value === "SALARY_COMMISSION") return value;
  throw new Error("Choose a valid pay type.");
}

function validateStaff(input: StaffInput) {
  const name = input.name.trim();
  if (!name) throw new Error("Staff name is required.");
  if (name.length > 80) throw new Error("Staff name must be at most 80 characters.");
  const phone = (input.phone ?? "").trim();
  if (phone.length > 30) throw new Error("Phone must be at most 30 characters.");
  const bp = input.commissionRateBp;
  if (!Number.isInteger(bp) || bp < 0 || bp > 10000) {
    throw new Error("Commission must be between 0 and 100% with up to 2 decimals.");
  }
  const payType = normalisePayType(input.payType);
  const salary = input.monthlySalaryPaisa ?? 0;
  if (!Number.isInteger(salary) || salary < 0 || salary > MAX_PAISA) {
    throw new Error("Monthly salary must be a valid amount.");
  }
  if (payType !== "COMMISSION" && salary <= 0) {
    throw new Error("Enter a monthly salary greater than zero for salary staff.");
  }
  const payDay = input.payDay ?? 1;
  if (!Number.isInteger(payDay) || payDay < 1 || payDay > 31) {
    throw new Error("Pay day must be a whole number from 1 to 31.");
  }
  return {
    name,
    phone,
    commissionRateBp: bp,
    payType,
    monthlySalaryPaisa: payType === "COMMISSION" ? 0 : salary,
    payDay,
  };
}

async function nextStaffCode(tx: Tx): Promise<string> {
  const rows = await tx.staff.findMany({ select: { staffCode: true } });
  let max = 0;
  for (const row of rows) {
    const m = /^STF-(\d+)$/.exec(row.staffCode ?? "");
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `STF-${String(max + 1).padStart(4, "0")}`;
}

async function addSalaryRevision(
  tx: Tx,
  input: { staffId: string; monthlySalaryPaisa: number; effectiveFrom: Date; userId: string },
) {
  const dual = dualDate(input.effectiveFrom);
  await tx.staffSalaryRevision.create({
    data: {
      staffId: input.staffId,
      monthlySalaryPaisa: input.monthlySalaryPaisa,
      effectiveFromAd: dual.adDate,
      effectiveFromBs: dual.bsDate,
      createdById: input.userId,
    },
  });
  return dual;
}

export async function createStaff(tx: Tx, input: StaffInput) {
  const data = validateStaff(input);
  const joinDual = dualDate(input.joinAdDate ?? nepalToday());
  const staff = await tx.staff.create({
    data: {
      ...data,
      staffCode: await nextStaffCode(tx),
      joinAdDate: joinDual.adDate,
      joinBsDate: joinDual.bsDate,
      active: input.active ?? true,
    },
  });
  if (data.payType !== "COMMISSION" && data.monthlySalaryPaisa > 0) {
    await addSalaryRevision(tx, {
      staffId: staff.id,
      monthlySalaryPaisa: data.monthlySalaryPaisa,
      effectiveFrom: input.salaryEffectiveFrom ?? joinDual.adDate,
      userId: input.userId,
    });
  }
  await audit(tx, {
    userId: input.userId,
    action: "STAFF_CREATE",
    entity: "Staff",
    entityId: staff.id,
    details:
      `${staff.name} (${staff.staffCode}), ${STAFF_PAY_TYPE_LABELS[data.payType]}, ` +
      `commission ${(staff.commissionRateBp / 100).toFixed(2)}%` +
      (data.payType !== "COMMISSION" ? `, salary ${data.monthlySalaryPaisa} paisa` : ""),
  });
  return staff;
}

export async function updateStaff(
  tx: Tx,
  input: StaffInput & { id: string },
) {
  const existing = await tx.staff.findUnique({ where: { id: input.id } });
  if (!existing) throw new Error("Staff member not found.");
  const data = validateStaff(input);
  const joinDual = input.joinAdDate ? dualDate(input.joinAdDate) : null;
  const staff = await tx.staff.update({
    where: { id: input.id },
    data: {
      ...data,
      staffCode: existing.staffCode ?? (await nextStaffCode(tx)),
      joinAdDate: joinDual ? joinDual.adDate : existing.joinAdDate,
      joinBsDate: joinDual ? joinDual.bsDate : existing.joinBsDate,
      active: input.active ?? existing.active,
    },
  });
  const salaryChanged = data.monthlySalaryPaisa !== existing.monthlySalaryPaisa;
  const revisionCount =
    data.payType !== "COMMISSION" && data.monthlySalaryPaisa > 0
      ? await tx.staffSalaryRevision.count({ where: { staffId: staff.id } })
      : 0;
  if (data.payType !== "COMMISSION" && data.monthlySalaryPaisa > 0 && (salaryChanged || revisionCount === 0)) {
    await addSalaryRevision(tx, {
      staffId: staff.id,
      monthlySalaryPaisa: data.monthlySalaryPaisa,
      effectiveFrom: input.salaryEffectiveFrom ?? nepalToday(),
      userId: input.userId,
    });
  }
  await audit(tx, {
    userId: input.userId,
    action: "STAFF_UPDATE",
    entity: "Staff",
    entityId: staff.id,
    details:
      `${staff.name} (${staff.staffCode}), ${STAFF_PAY_TYPE_LABELS[data.payType]}, ` +
      `commission ${(staff.commissionRateBp / 100).toFixed(2)}%, ${staff.active ? "active" : "inactive"}` +
      (data.payType !== "COMMISSION" ? `, salary ${data.monthlySalaryPaisa} paisa` : "") +
      (salaryChanged ? " (salary revised)" : ""),
  });
  return staff;
}
