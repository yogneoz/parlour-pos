"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requireAdmin } from "@/lib/auth/current-user";
import { parseAdDate } from "@/lib/dates";
import { friendlyError } from "@/lib/errors";
import { requiredField, textField, type ActionState } from "@/lib/forms";
import {
  postManualVoucher,
  type ManualVoucherKind,
  type ManualVoucherParty,
} from "@/lib/manual-voucher-service";

export async function createManualVoucherAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requireAdmin();
  let voucherId = "";
  let voucherNo = "";
  try {
    const kindRaw = requiredField(formData, "kind", "Voucher type");
    if (kindRaw !== "JOURNAL" && kindRaw !== "EXPENSE") {
      throw new Error("Choose Journal or Expense voucher.");
    }
    const kind = kindRaw as ManualVoucherKind;

    const narration = requiredField(formData, "narration", "Narration", 300);

    const dateRaw = requiredField(formData, "date", "Voucher date");
    let adDate: Date;
    try {
      adDate = parseAdDate(dateRaw);
    } catch {
      throw new Error("Voucher date must be a valid date like 2026-12-27.");
    }

    const partyRaw = textField(formData, "party");
    let party: ManualVoucherParty | null = null;
    if (partyRaw) {
      const sep = partyRaw.indexOf(":");
      const type = partyRaw.slice(0, sep);
      const id = partyRaw.slice(sep + 1);
      if ((type !== "CUSTOMER" && type !== "VENDOR") || !id) {
        throw new Error("Choose a valid party, or leave it empty.");
      }
      party = { type, id };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(textField(formData, "lines"));
    } catch {
      throw new Error("Could not read the voucher lines. Refresh the page and try again.");
    }
    if (!Array.isArray(parsed)) throw new Error("Add at least two voucher lines.");
    const lines = parsed.map((raw) => {
      const l = raw as { accountId?: unknown; debitPaisa?: unknown; creditPaisa?: unknown };
      return {
        accountId: String(l.accountId ?? ""),
        debitPaisa: Number(l.debitPaisa ?? 0),
        creditPaisa: Number(l.creditPaisa ?? 0),
      };
    });

    const voucher = await prisma.$transaction((tx) =>
      postManualVoucher(tx, { kind, adDate, narration, party, lines, userId: user.id }),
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
