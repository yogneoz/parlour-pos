// Shared parsing for the journal/expense and credit/debit note server actions.

import { parseAdDate } from "@/lib/dates";
import { requiredField, textField } from "@/lib/forms";
import type {
  ManualVoucherKind,
  ManualVoucherParty,
} from "@/lib/manual-voucher-service";

export type ManualVoucherFormInput = {
  kind: ManualVoucherKind;
  adDate: Date;
  narration: string;
  party: ManualVoucherParty | null;
  lines: Array<{ accountId: string; debitPaisa: number; creditPaisa: number }>;
};

export function parseManualVoucherForm(
  formData: FormData,
  allowedKinds: readonly ManualVoucherKind[],
): ManualVoucherFormInput {
  const kindRaw = requiredField(formData, "kind", "Voucher type");
  if (!allowedKinds.includes(kindRaw as ManualVoucherKind)) {
    throw new Error("Choose a valid voucher type.");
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

  return { kind, adDate, narration, party, lines };
}
