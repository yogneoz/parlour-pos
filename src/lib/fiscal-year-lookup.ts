import type { Prisma } from "@prisma/client";

/** Find the user-created fiscal year whose dates cover one AD date. */
export async function findFiscalYearForDate(
  tx: Prisma.TransactionClient,
  adDate: Date,
) {
  return tx.fiscalYear.findFirst({
    where: {
      startAdDate: { lte: adDate },
      endAdDate: { gte: adDate },
    },
    orderBy: { startAdDate: "asc" },
  });
}

export async function assertOpenFiscalYearForDate(
  tx: Prisma.TransactionClient,
  adDate: Date,
) {
  const fy = await findFiscalYearForDate(tx, adDate);
  if (!fy) {
    throw new Error(
      "No fiscal year covers this date. Ask an admin to create the fiscal year in Settings → Fiscal years first.",
    );
  }
  if (fy.status === "CLOSED") {
    throw new Error(
      `Fiscal year ${fy.name} is closed. Post this entry in the current open fiscal year instead.`,
    );
  }
  const close = await tx.fiscalYearClose.findUnique({
    where: { fiscalYear: fy.name },
    select: { fiscalYear: true },
  });
  if (close) {
    throw new Error(
      `Fiscal year ${close.fiscalYear} is closed. Post this entry in the current open fiscal year instead.`,
    );
  }
  return fy;
}
