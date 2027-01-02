"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth/current-user";
import { friendlyError } from "@/lib/errors";
import { type ActionState } from "@/lib/forms";
import { parseManualVoucherForm } from "@/lib/manual-voucher-input";
import { postManualVoucher } from "@/lib/manual-voucher-service";

export async function createManualVoucherAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("finance.journals");
  let voucherId = "";
  let voucherNo = "";
  try {
    const input = parseManualVoucherForm(formData, ["JOURNAL", "EXPENSE"]);
    const voucher = await prisma.$transaction((tx) =>
      postManualVoucher(tx, { ...input, userId: user.id }),
    );
    voucherId = voucher.id;
    voucherNo = voucher.voucherNo;
  } catch (err) {
    return { error: friendlyError(err) };
  }

  revalidatePath("/", "layout");
  revalidatePath("/journals");
  revalidatePath("/reversals");
  redirect(`/journals?posted=${encodeURIComponent(voucherNo)}&id=${encodeURIComponent(voucherId)}`);
}
