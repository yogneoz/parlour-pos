import { bsMonthRange, bsToAd, isValidBsDate } from "@/lib/dates";
import { audit, type Tx } from "@/lib/accounting/post";

export type CreateFiscalYearInput = {
  name: string;
  startBsDate: string;
  endBsDate: string;
  userId: string;
};

export type UpdateFiscalYearInput = CreateFiscalYearInput & { id: string };

export function normalizeFiscalYearName(value: string): string | null {
  const raw = value.trim();
  const m = /^(\d{4})\/(\d{2}|\d{4})$/.exec(raw);
  if (!m) return null;
  const start = Number(m[1]);
  const end = m[2].length === 4 ? Number(m[2]) : 2000 + Number(m[2]);
  if (end !== start + 1) return null;
  return `${start}/${String(end % 100).padStart(2, "0")}`;
}

/** Standard BS fiscal year dates for a name like 2084/85: Shrawan 1 to Asar end. */
export function standardFiscalYearDates(name: string): { startBsDate: string; endBsDate: string } | null {
  const normalized = normalizeFiscalYearName(name);
  if (!normalized) return null;
  const startYear = Number(normalized.slice(0, 4));
  const endRange = bsMonthRange(`${startYear + 1}-03`);
  if (!endRange) return null;
  return { startBsDate: `${startYear}-04-01`, endBsDate: endRange.endBs };
}

type FiscalYearRowKey = {
  id: string;
  name: string;
  startAdDate: Date;
  endAdDate: Date;
};

/** Vouchers and year-end closes that belong to a fiscal year row (including legacy unlinked rows). */
export async function countFiscalYearRecords(tx: Tx, row: FiscalYearRowKey) {
  const [vouchers, closes] = await Promise.all([
    tx.voucher.count({
      where: {
        OR: [
          { fiscalYearId: row.id },
          {
            fiscalYearId: null,
            bsFiscalYear: row.name,
            adDate: { gte: row.startAdDate, lte: row.endAdDate },
          },
        ],
      },
    }),
    tx.fiscalYearClose.count({
      where: { OR: [{ fiscalYearId: row.id }, { fiscalYear: row.name }] },
    }),
  ]);
  return { vouchers, closes };
}

async function assertNoRecords(tx: Tx, row: FiscalYearRowKey) {
  const usage = await countFiscalYearRecords(tx, row);
  if (usage.vouchers > 0 || usage.closes > 0) {
    const parts: string[] = [];
    if (usage.vouchers > 0) {
      parts.push(`${usage.vouchers} voucher${usage.vouchers === 1 ? "" : "s"}`);
    }
    if (usage.closes > 0) {
      parts.push(`${usage.closes} year-end close${usage.closes === 1 ? "" : "s"}`);
    }
    throw new Error(
      `Fiscal year ${row.name} has records (${parts.join(", ")}). You can edit or delete it only when it has no records.`,
    );
  }
}

async function validateFiscalYearInput(
  tx: Tx,
  input: CreateFiscalYearInput,
  excludeId?: string,
) {
  const name = normalizeFiscalYearName(input.name);
  if (!name) {
    throw new Error("Enter a fiscal year name like 2084/85. The second year must be the next year.");
  }
  const startBsDate = input.startBsDate.trim();
  const endBsDate = input.endBsDate.trim();
  if (!isValidBsDate(startBsDate) || !isValidBsDate(endBsDate)) {
    throw new Error("Enter valid BS start and end dates (YYYY-MM-DD).");
  }
  const standard = standardFiscalYearDates(name);
  if (!standard) {
    throw new Error(`The BS calendar has no full Asar end for fiscal year ${name} yet. Add the BS year in Settings → BS Calendar first.`);
  }
  if (startBsDate !== standard.startBsDate || endBsDate !== standard.endBsDate) {
    throw new Error(
      `Fiscal year ${name} must run from Shrawan 1 (${standard.startBsDate}) to the last day of Asar (${standard.endBsDate} BS). Month and quarter filters use this standard 12-month year.`,
    );
  }
  const startAdDate = bsToAd(startBsDate);
  const endAdDate = bsToAd(endBsDate);

  const duplicate = await tx.fiscalYear.findUnique({ where: { name }, select: { id: true } });
  if (duplicate && duplicate.id !== excludeId) {
    throw new Error(`Fiscal year ${name} already exists.`);
  }

  const overlap = await tx.fiscalYear.findFirst({
    where: {
      ...(excludeId ? { id: { not: excludeId } } : {}),
      startAdDate: { lte: endAdDate },
      endAdDate: { gte: startAdDate },
    },
    select: { name: true, startBsDate: true, endBsDate: true },
  });
  if (overlap) {
    throw new Error(
      `These dates overlap fiscal year ${overlap.name} (${overlap.startBsDate} to ${overlap.endBsDate} BS). Choose dates after the last fiscal year.`,
    );
  }

  return { name, startBsDate, endBsDate, startAdDate, endAdDate };
}

/**
 * Create a user-defined fiscal year. The admin enters the standard BS dates
 * (Shrawan 1 to the last day of Asar) for the named year; nothing is auto-created.
 * Existing vouchers/closes with the same fiscal year label are linked to the new row.
 */
export async function createFiscalYear(tx: Tx, input: CreateFiscalYearInput) {
  const { name, startBsDate, endBsDate, startAdDate, endAdDate } =
    await validateFiscalYearInput(tx, input);

  const row = await tx.fiscalYear.create({
    data: {
      name,
      startBsDate,
      endBsDate,
      startAdDate,
      endAdDate,
      status: "OPEN",
      createdById: input.userId,
    },
  });

  // Link legacy records saved before the FiscalYear table existed.
  await tx.voucher.updateMany({
    where: {
      fiscalYearId: null,
      bsFiscalYear: name,
      adDate: { gte: startAdDate, lte: endAdDate },
    },
    data: { fiscalYearId: row.id },
  });
  await tx.fiscalYearClose.updateMany({
    where: { fiscalYearId: null, fiscalYear: name },
    data: { fiscalYearId: row.id },
  });

  await audit(tx, {
    userId: input.userId,
    action: "FISCAL_YEAR_CREATE",
    entity: "FiscalYear",
    entityId: row.id,
    details: `${name}: ${startBsDate} to ${endBsDate} BS`,
  });

  return row;
}

/**
 * Edit a fiscal year row. Allowed only when the row has no vouchers and no
 * year-end close. Name and dates must still follow the standard BS year.
 */
export async function updateFiscalYear(tx: Tx, input: UpdateFiscalYearInput) {
  const existing = await tx.fiscalYear.findUnique({ where: { id: input.id } });
  if (!existing) throw new Error("Fiscal year not found.");
  await assertNoRecords(tx, existing);

  const { name, startBsDate, endBsDate, startAdDate, endAdDate } =
    await validateFiscalYearInput(tx, input, existing.id);

  const row = await tx.fiscalYear.update({
    where: { id: existing.id },
    data: { name, startBsDate, endBsDate, startAdDate, endAdDate },
  });

  // Link legacy records with the new label, same as create.
  await tx.voucher.updateMany({
    where: {
      fiscalYearId: null,
      bsFiscalYear: name,
      adDate: { gte: startAdDate, lte: endAdDate },
    },
    data: { fiscalYearId: row.id },
  });
  await tx.fiscalYearClose.updateMany({
    where: { fiscalYearId: null, fiscalYear: name },
    data: { fiscalYearId: row.id },
  });

  await audit(tx, {
    userId: input.userId,
    action: "FISCAL_YEAR_UPDATE",
    entity: "FiscalYear",
    entityId: row.id,
    details: `${existing.name} (${existing.startBsDate} to ${existing.endBsDate} BS) changed to ${name} (${startBsDate} to ${endBsDate} BS)`,
  });

  return row;
}

/** Delete a fiscal year row. Allowed only when the row has no records. */
export async function deleteFiscalYear(tx: Tx, input: { id: string; userId: string }) {
  const existing = await tx.fiscalYear.findUnique({ where: { id: input.id } });
  if (!existing) throw new Error("Fiscal year not found.");
  await assertNoRecords(tx, existing);

  await tx.fiscalYear.delete({ where: { id: existing.id } });

  await audit(tx, {
    userId: input.userId,
    action: "FISCAL_YEAR_DELETE",
    entity: "FiscalYear",
    entityId: existing.id,
    details: `${existing.name}: ${existing.startBsDate} to ${existing.endBsDate} BS`,
  });

  return existing;
}
