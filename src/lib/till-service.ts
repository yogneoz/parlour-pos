// Till business logic. Every function runs inside the caller's Prisma transaction.
//
// The till books match the cash drawer:
// - openTill posts the opening float from a chosen source account:
//     Dr Cash in Till / Cr source account  (CONTRA if cash/bank, otherwise RECEIPT).
// - closeTill posts any cash over/short (TILL_CLOSE) first, then hands the counted cash over
//   to a chosen destination account:
//     Dr destination / Cr Cash in Till      (CONTRA if cash/bank, otherwise PAYMENT).
//   After a normal close the Cash in Till ledger is zero until the next opening float.

import { CODES } from "@/lib/coa";
import { dualDate, nepalToday } from "@/lib/dates";
import { MAX_PAISA } from "@/lib/money";
import { accountIdByCode, audit, postVoucher, type Tx } from "@/lib/accounting/post";
import { expectedCashPaisa } from "@/lib/till";
import { assertRegularBankForDirectPayment } from "@/lib/bank-account-guards";

type TillCounterpart = { id: string; name: string; isCash: boolean; isBank: boolean };

function isCashLike(account: { isCash: boolean; isBank: boolean }): boolean {
  return account.isCash || account.isBank;
}

/** Load and validate the other side of a till transfer (not a group, inactive or till account). */
async function loadTillCounterpart(
  tx: Tx,
  accountId: string,
  purpose: string,
): Promise<TillCounterpart> {
  const counterpart = await tx.account.findUnique({
    where: { id: accountId },
    include: { bankAccount: { select: { type: true } } },
  });
  if (!counterpart || !counterpart.active || counterpart.isGroup) {
    throw new Error(`Choose a valid ledger account for the ${purpose}.`);
  }
  if (counterpart.code === CODES.CASH_TILL || counterpart.isTill) {
    throw new Error("Choose an account other than Cash in Till.");
  }
  if (counterpart.bankAccount) assertRegularBankForDirectPayment(counterpart.bankAccount);
  return counterpart;
}

export async function openTill(
  tx: Tx,
  input: {
    openingFloatPaisa: number;
    openingDenomsJson: string | null;
    sourceAccountId?: string | null;
    userId: string;
    now?: Date;
  },
) {
  const { openingFloatPaisa, openingDenomsJson, sourceAccountId, userId, now = new Date() } = input;
  if (!Number.isInteger(openingFloatPaisa) || openingFloatPaisa < 0) {
    throw new Error("Opening cash float must be zero or more.");
  }
  if (openingFloatPaisa > MAX_PAISA) throw new Error("Opening cash float is too large.");

  const open = await tx.tillSession.findFirst({ where: { status: "OPEN" } });
  if (open) {
    throw new Error(`Till ${open.sessionNo} is still open. Close it before opening a new till.`);
  }

  // Validate the source account before anything is written when a float is placed in the drawer.
  let source: TillCounterpart | null = null;
  if (openingFloatPaisa > 0) {
    if (!sourceAccountId) throw new Error("Choose the account the opening float comes from.");
    source = await loadTillCounterpart(tx, sourceAccountId, "opening float source");
  }

  const { adDate, bsDate, bsFiscalYear } = dualDate(nepalToday(now));
  const head = `TILL-${bsFiscalYear.slice(0, 4)}-`;
  const sessions = await tx.tillSession.findMany({
    where: { bsFiscalYear },
    select: { sessionNo: true },
  });
  let max = 0;
  for (const s of sessions) {
    if (!s.sessionNo.startsWith(head)) continue;
    const n = Number(s.sessionNo.slice(head.length));
    if (Number.isInteger(n) && n > max) max = n;
  }
  const sessionNo = `${head}${String(max + 1).padStart(4, "0")}`;

  let session = await tx.tillSession.create({
    data: {
      sessionNo,
      status: "OPEN",
      adDate,
      bsDate,
      bsFiscalYear,
      openingFloatPaisa,
      openingDenomsJson,
      openedById: userId,
      openingAccountId: source?.id ?? null,
    },
  });

  let openingVoucher: { id: string; voucherNo: string } | null = null;
  if (source) {
    const tillAccountId = await accountIdByCode(tx, CODES.CASH_TILL);
    openingVoucher = await postVoucher(tx, {
      type: isCashLike(source) ? "CONTRA" : "RECEIPT",
      adDate,
      narration: `Till ${sessionNo} opening float from ${source.name}`,
      createdById: userId,
      lines: [
        { accountId: tillAccountId, debitPaisa: openingFloatPaisa, creditPaisa: 0 },
        { accountId: source.id, debitPaisa: 0, creditPaisa: openingFloatPaisa },
      ],
    });
    session = await tx.tillSession.update({
      where: { id: session.id },
      data: { openingVoucherId: openingVoucher.id },
    });
  }

  await audit(tx, {
    userId,
    action: "TILL_OPEN",
    entity: "TillSession",
    entityId: session.id,
    details: `${sessionNo}: opening float ${openingFloatPaisa} paisa${
      source && openingVoucher
        ? ` from ${source.name} (${openingVoucher.voucherNo})`
        : ""
    }`,
  });
  return session;
}

export async function addTillMovement(
  tx: Tx,
  input: {
    sessionId?: string | null;
    type: string;
    amountPaisa: number;
    accountId: string;
    note?: string | null;
    userId: string;
  },
) {
  const { sessionId, type, amountPaisa, accountId, note, userId } = input;

  const session = sessionId
    ? await tx.tillSession.findUnique({ where: { id: sessionId } })
    : await tx.tillSession.findFirst({ where: { status: "OPEN" } });
  if (!session) throw new Error("Open a till first.");
  if (session.status !== "OPEN") throw new Error("This till is closed. Movements are locked.");

  if (type !== "CASH_IN" && type !== "CASH_OUT") {
    throw new Error("Movement type must be Cash in or Cash out.");
  }
  if (!Number.isInteger(amountPaisa) || amountPaisa <= 0) {
    throw new Error("Enter an amount greater than zero.");
  }
  if (amountPaisa > MAX_PAISA) throw new Error("Amount is too large.");

  const counterpart = await tx.account.findUnique({
    where: { id: accountId },
    include: { bankAccount: { select: { type: true } } },
  });
  if (!counterpart || !counterpart.active || counterpart.isGroup) {
    throw new Error("Choose a valid ledger account.");
  }
  if (counterpart.code === CODES.CASH_TILL) {
    throw new Error("Choose an account other than Cash in Till.");
  }
  if (counterpart.isTill) {
    throw new Error("Choose an account other than the till account.");
  }
  if (counterpart.bankAccount) assertRegularBankForDirectPayment(counterpart.bankAccount);

  const tillAccountId = await accountIdByCode(tx, CODES.CASH_TILL);
  const cashLike = counterpart.isCash || counterpart.isBank;
  const voucherType = cashLike ? "CONTRA" : type === "CASH_OUT" ? "PAYMENT" : "RECEIPT";

  const lines =
    type === "CASH_IN"
      ? [
          { accountId: tillAccountId, debitPaisa: amountPaisa, creditPaisa: 0 },
          { accountId: counterpart.id, debitPaisa: 0, creditPaisa: amountPaisa },
        ]
      : [
          { accountId: counterpart.id, debitPaisa: amountPaisa, creditPaisa: 0 },
          { accountId: tillAccountId, debitPaisa: 0, creditPaisa: amountPaisa },
        ];

  const label = type === "CASH_IN" ? "Cash in" : "Cash out";
  const voucher = await postVoucher(tx, {
    type: voucherType,
    adDate: session.adDate,
    narration: note ? `${label}: ${note}` : `${label} - ${counterpart.name}`,
    createdById: userId,
    lines,
  });

  const movement = await tx.tillMovement.create({
    data: {
      tillSessionId: session.id,
      type,
      amountPaisa,
      accountId: counterpart.id,
      voucherId: voucher.id,
      note: note || null,
      adDate: session.adDate,
      bsDate: session.bsDate,
      bsFiscalYear: session.bsFiscalYear,
      createdById: userId,
    },
  });
  await audit(tx, {
    userId,
    action: `TILL_${type}`,
    entity: "TillMovement",
    entityId: movement.id,
    details: `${session.sessionNo}: ${label} ${amountPaisa} paisa against ${counterpart.name} (${voucher.voucherNo})`,
  });
  return { movement, voucher, session };
}

export async function closeTill(
  tx: Tx,
  input: {
    sessionId: string;
    actualCashPaisa: number;
    closingDenomsJson: string | null;
    destinationAccountId?: string | null;
    closeNote?: string | null;
    userId: string;
  },
) {
  const { sessionId, actualCashPaisa, closingDenomsJson, destinationAccountId, closeNote, userId } =
    input;

  const session = await tx.tillSession.findUnique({
    where: { id: sessionId },
    include: { movements: true },
  });
  if (!session) throw new Error("Till session not found.");
  if (session.status !== "OPEN") throw new Error("This till is already closed.");
  if (!Number.isInteger(actualCashPaisa) || actualCashPaisa < 0) {
    throw new Error("Actual physical cash must be zero or more.");
  }
  if (actualCashPaisa > MAX_PAISA) throw new Error("Actual physical cash is too large.");

  // Sessions opened before float posting have no opening voucher. Post the float at close
  // against the handover account, so Cash in Till and the drawer still clear to zero.
  const needsLegacyOpening = session.openingVoucherId === null && session.openingFloatPaisa > 0;
  let destination: TillCounterpart | null = null;
  if (actualCashPaisa > 0 || needsLegacyOpening) {
    if (!destinationAccountId) {
      throw new Error("Choose the account the closing cash is handed over to.");
    }
    destination = await loadTillCounterpart(tx, destinationAccountId, "closing cash handover");
  }

  const expected = expectedCashPaisa(session.openingFloatPaisa, session.movements);
  const difference = actualCashPaisa - expected;
  const tillAccountId = await accountIdByCode(tx, CODES.CASH_TILL);

  let legacyOpeningVoucher: { id: string } | null = null;
  if (needsLegacyOpening && destination) {
    legacyOpeningVoucher = await postVoucher(tx, {
      type: isCashLike(destination) ? "CONTRA" : "RECEIPT",
      adDate: session.adDate,
      narration: `Till ${session.sessionNo} opening float from ${destination.name} (posted at close)`,
      createdById: userId,
      lines: [
        { accountId: tillAccountId, debitPaisa: session.openingFloatPaisa, creditPaisa: 0 },
        { accountId: destination.id, debitPaisa: 0, creditPaisa: session.openingFloatPaisa },
      ],
    });
  }

  let closeVoucherId: string | null = null;
  let closeVoucherNo: string | null = null;
  if (difference !== 0) {
    const overShortId = await accountIdByCode(tx, CODES.CASH_OVER_SHORT);
    const amount = Math.abs(difference);
    // Over: Dr Cash in Till, Cr Cash Over/Short. Short: Dr Cash Over/Short, Cr Cash in Till.
    const lines =
      difference > 0
        ? [
            { accountId: tillAccountId, debitPaisa: amount, creditPaisa: 0 },
            { accountId: overShortId, debitPaisa: 0, creditPaisa: amount },
          ]
        : [
            { accountId: overShortId, debitPaisa: amount, creditPaisa: 0 },
            { accountId: tillAccountId, debitPaisa: 0, creditPaisa: amount },
          ];
    const voucher = await postVoucher(tx, {
      type: "TILL_CLOSE",
      adDate: session.adDate,
      narration: `Till ${session.sessionNo} cash ${difference > 0 ? "over" : "short"}`,
      createdById: userId,
      lines,
    });
    closeVoucherId = voucher.id;
    closeVoucherNo = voucher.voucherNo;
  }

  let handoverVoucher: { id: string; voucherNo: string } | null = null;
  if (destination && actualCashPaisa > 0) {
    handoverVoucher = await postVoucher(tx, {
      type: isCashLike(destination) ? "CONTRA" : "PAYMENT",
      adDate: session.adDate,
      narration: `Till ${session.sessionNo} closing cash handed over to ${destination.name}`,
      createdById: userId,
      lines: [
        { accountId: destination.id, debitPaisa: actualCashPaisa, creditPaisa: 0 },
        { accountId: tillAccountId, debitPaisa: 0, creditPaisa: actualCashPaisa },
      ],
    });
  }

  const closed = await tx.tillSession.update({
    where: { id: session.id },
    data: {
      status: "CLOSED",
      closedById: userId,
      closedAt: new Date(),
      expectedCashPaisa: expected,
      actualCashPaisa,
      differencePaisa: difference,
      closingDenomsJson,
      closeNote: closeNote || null,
      closeVoucherId,
      closingAccountId: destination?.id ?? null,
      handoverVoucherId: handoverVoucher?.id ?? null,
      ...(legacyOpeningVoucher && destination
        ? { openingAccountId: destination.id, openingVoucherId: legacyOpeningVoucher.id }
        : {}),
    },
  });
  const detailParts = [
    `${session.sessionNo}: expected ${expected}, actual ${actualCashPaisa}, difference ${difference} paisa`,
    closeVoucherNo ? `over/short voucher ${closeVoucherNo}` : null,
    handoverVoucher && destination
      ? `cash handed over to ${destination.name} (${handoverVoucher.voucherNo})`
      : null,
  ].filter((part): part is string => Boolean(part));
  await audit(tx, {
    userId,
    action: "TILL_CLOSE",
    entity: "TillSession",
    entityId: session.id,
    details: detailParts.join("; "),
  });
  return {
    session: closed,
    expectedCashPaisa: expected,
    actualCashPaisa,
    differencePaisa: difference,
    closeVoucherId,
    handoverVoucherId: handoverVoucher?.id ?? null,
    handoverVoucher,
  };
}
