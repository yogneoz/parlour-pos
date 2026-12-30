// Item price history writer. Saves the AD change time and its BS date snapshot together.

import { requireDualDate } from "@/lib/dates";
import type { Tx } from "@/lib/accounting/post";

export async function recordItemPriceChange(
  tx: Tx,
  input: {
    itemId: string;
    field: "COST" | "SALE";
    oldPaisa: number;
    newPaisa: number;
    changedById: string;
    now?: Date;
  },
): Promise<void> {
  const changedAt = input.now ?? new Date();
  const dual = requireDualDate(changedAt, "Price change date");
  await tx.itemPriceHistory.create({
    data: {
      itemId: input.itemId,
      field: input.field,
      oldPaisa: input.oldPaisa,
      newPaisa: input.newPaisa,
      changedById: input.changedById,
      changedAt,
      changedBsDate: dual.bsDate,
    },
  });
}
