// Verification for the feature pack: credit due dates and overdue bills, item categories in
// MIS, QR provider fees and settlements, the monthly VAT return tracker, password hashing and
// passkey (WebAuthn) verification with a generated P-256 key.
// Business checks run inside one transaction that is rolled back.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { createHash, generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { prisma, ensureWal } from "../src/lib/db";
import { CODES } from "../src/lib/coa";
import { adToBs, adToFiscalYear, nepalToday } from "../src/lib/dates";
import { creditDueDate, normalizeCreditDays, overdueDays } from "../src/lib/credit";
import {
  isValidPassword,
  hashPassword,
  verifyPassword,
  PASSWORD_MIN_LENGTH,
} from "../src/lib/auth/password";
import {
  PASSKEY_CHALLENGE_TTL_MS,
  decodeCbor,
  fromB64url,
  isPasskeyRpId,
  newChallenge,
  openChallenge,
  passkeyContext,
  sealChallenge,
  toB64url,
  verifyAssertion,
  verifyRegistration,
} from "../src/lib/auth/webauthn";
import { createPurchase } from "../src/lib/purchases-service";
import { createSale } from "../src/lib/sales-service";
import { openTill } from "../src/lib/till-service";
import { loadOpenBills } from "../src/lib/due-bills";
import { collectCustomerDue } from "../src/lib/dues-service";
import {
  listPendingQrCollections,
  pendingGroupKey,
  recordSettlement,
} from "../src/lib/settlement-service";
import {
  computeVatReturn,
  nextBsMonthKey,
  previousBsMonthKey,
  saveVatReturn,
  vatPosition,
} from "../src/lib/vat-return-service";
import { buildAging, buildMis } from "../src/lib/reports/builders";
import { resolvePeriod } from "../src/lib/reports/period";
import type { ReportDocument } from "../src/lib/reports/types";
import { formatNPR } from "../src/lib/money";

let passed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

async function rejects(fn: () => Promise<unknown>, contains?: string): Promise<boolean> {
  try {
    await fn();
    return false;
  } catch (err) {
    if (!contains) return true;
    return err instanceof Error && err.message.toLowerCase().includes(contains.toLowerCase());
  }
}

function findTableAfter(doc: ReportDocument, heading: string): string[][] | null {
  for (let i = 0; i < doc.blocks.length - 1; i += 1) {
    const current = doc.blocks[i];
    const next = doc.blocks[i + 1];
    if (current.kind === "heading" && current.text === heading && next.kind === "table") {
      return next.rows;
    }
  }
  return null;
}

// ---- Tiny CBOR writer for the passkey test authenticator ----

function cborHead(major: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 256) return Buffer.from([(major << 5) | 24, n]);
  if (n < 65536) {
    const b = Buffer.alloc(3);
    b[0] = (major << 5) | 25;
    b.writeUInt16BE(n, 1);
    return b;
  }
  const b = Buffer.alloc(5);
  b[0] = (major << 5) | 26;
  b.writeUInt32BE(n, 1);
  return b;
}

function cborInt(n: number): Buffer {
  return n >= 0 ? cborHead(0, n) : cborHead(1, -1 - n);
}

function cborBytes(b: Buffer): Buffer {
  return Buffer.concat([cborHead(2, b.length), b]);
}

function cborText(s: string): Buffer {
  const b = Buffer.from(s, "utf8");
  return Buffer.concat([cborHead(3, b.length), b]);
}

function cborMap(entries: Array<[Buffer, Buffer]>): Buffer {
  const parts: Buffer[] = [cborHead(5, entries.length)];
  for (const [k, v] of entries) parts.push(k, v);
  return Buffer.concat(parts);
}

const DAY = 86_400_000;

class Rollback extends Error {}

async function main() {
  await ensureWal();

  section("Credit terms helpers");
  check("normalizeCreditDays 0 -> 0", normalizeCreditDays(0) === 0);
  check("normalizeCreditDays 15 -> 15", normalizeCreditDays(15) === 15);
  check("normalizeCreditDays rejects negative", throwsSync(() => normalizeCreditDays(-1)));
  check("normalizeCreditDays rejects 1.5", throwsSync(() => normalizeCreditDays(1.5)));
  check("normalizeCreditDays rejects 3651", throwsSync(() => normalizeCreditDays(3651)));
  const today = nepalToday();
  const due0 = creditDueDate(today, 0);
  const due7 = creditDueDate(today, 7);
  check("creditDueDate 0 days = same day", due0.dueDate.getTime() === due7.dueDate.getTime() - 7 * DAY);
  check("creditDueDate returns BS date string", /^\d{4}-\d{2}-\d{2}$/.test(due7.dueBsDate));
  check("overdueDays 0 before due date", overdueDays(due7.dueDate, today) === 0);
  check("overdueDays 3 three days late", overdueDays(due7.dueDate, new Date(today.getTime() + 10 * DAY)) === 3);

  section("Password hashing (bcrypt)");
  check("minimum password length is 8", PASSWORD_MIN_LENGTH === 8);
  check("short password rejected", !isValidPassword("short"));
  check("8 character password accepted", isValidPassword("abcd1234"));
  check("72 byte password accepted", isValidPassword("a".repeat(72)));
  check("73 byte password rejected", !isValidPassword("a".repeat(73)));
  const passwordHash = await hashPassword("Salon#Pass1");
  check("hash is not the plain password", passwordHash !== "Salon#Pass1" && passwordHash.length > 30);
  check("correct password verifies", await verifyPassword("Salon#Pass1", passwordHash));
  check("wrong password rejected", !(await verifyPassword("Salon#Pass2", passwordHash)));
  const hashAgain = await hashPassword("Salon#Pass1");
  check("same password gets a fresh salt", hashAgain !== passwordHash);

  section("Passkey (WebAuthn) registration, assertion and challenge cookie");
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" }) as { x?: string; y?: string };
  const coseKey = cborMap([
    [cborInt(1), cborInt(2)],
    [cborInt(3), cborInt(-7)],
    [cborInt(-1), cborInt(1)],
    [cborInt(-2), cborBytes(fromB64url(jwk.x ?? ""))],
    [cborInt(-3), cborBytes(fromB64url(jwk.y ?? ""))],
  ]);
  const rpId = "localhost";
  const origin = "http://localhost:3001";
  const rpIdHash = createHash("sha256").update(rpId).digest();
  const credentialIdRaw = Buffer.from("verify-passkey-0001");
  const counter4 = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n);
    return b;
  };
  const makeAuthData = (flags: number, count: number, attested: boolean): Buffer => {
    const parts: Buffer[] = [rpIdHash, Buffer.from([flags]), counter4(count)];
    if (attested) {
      const len = Buffer.alloc(2);
      len.writeUInt16BE(credentialIdRaw.length);
      parts.push(Buffer.alloc(16), len, credentialIdRaw, coseKey);
    }
    return Buffer.concat(parts);
  };

  const regChallenge = newChallenge();
  const regAuthData = makeAuthData(0x45, 0, true);
  const attestation = cborMap([
    [cborText("fmt"), cborText("none")],
    [cborText("attStmt"), cborMap([])],
    [cborText("authData"), cborBytes(regAuthData)],
  ]);
  const regClientData = toB64url(
    Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: regChallenge, origin })),
  );
  const decodedAtt = decodeCbor(attestation);
  check("CBOR decoder reads the attestation map", decodedAtt instanceof Map && decodedAtt.has("authData"));
  check(
    "CBOR decoder rejects tags and floats",
    throwsSync(() => decodeCbor(Buffer.from([0xd4, 0x00]))) &&
      throwsSync(() => decodeCbor(Buffer.from([0xf9, 0x3c, 0x00]))),
  );
  const registration = verifyRegistration({
    attestationObject: toB64url(attestation),
    clientDataJSON: regClientData,
    transports: "internal,usb,unknown",
    expectedChallenge: regChallenge,
    expectedOrigin: origin,
    expectedRpId: rpId,
  });
  check("registration returns credential id", registration.credentialId === toB64url(credentialIdRaw));
  check("registration stores only allowed transports", registration.transports === "internal,usb");
  check("registration stores the COSE public key", registration.publicKey.length > 40);
  check(
    "registration rejects wrong challenge",
    throwsSync(() =>
      verifyRegistration({
        attestationObject: toB64url(attestation),
        clientDataJSON: regClientData,
        expectedChallenge: "other-challenge",
        expectedOrigin: origin,
        expectedRpId: rpId,
      }),
    ),
  );
  check(
    "registration rejects wrong origin",
    throwsSync(() =>
      verifyRegistration({
        attestationObject: toB64url(attestation),
        clientDataJSON: regClientData,
        expectedChallenge: regChallenge,
        expectedOrigin: "http://evil.example",
        expectedRpId: rpId,
      }),
    ),
  );

  const loginChallenge = newChallenge();
  const getAuthData = makeAuthData(0x05, 7, false);
  const getClientData = toB64url(
    Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: loginChallenge, origin })),
  );
  const signedPayload = Buffer.concat([
    getAuthData,
    createHash("sha256").update(fromB64url(getClientData)).digest(),
  ]);
  const signature = cryptoSign("sha256", signedPayload, { key: privateKey, dsaEncoding: "der" });
  const assertion = verifyAssertion({
    authenticatorData: toB64url(getAuthData),
    clientDataJSON: getClientData,
    signature: toB64url(signature),
    publicKey: registration.publicKey,
    storedCounter: 3,
    expectedChallenge: loginChallenge,
    expectedOrigin: origin,
    expectedRpId: rpId,
  });
  check("assertion verifies a real ES256 signature and counter 7", assertion.counter === 7);
  check(
    "assertion rejects a bad signature",
    throwsSync(() =>
      verifyAssertion({
        authenticatorData: toB64url(getAuthData),
        clientDataJSON: getClientData,
        signature: toB64url(Buffer.from("deadbeef", "hex")),
        publicKey: registration.publicKey,
        storedCounter: 3,
        expectedChallenge: loginChallenge,
        expectedOrigin: origin,
        expectedRpId: rpId,
      }),
    ),
  );
  check(
    "assertion rejects a non-increasing sign counter",
    throwsSync(() =>
      verifyAssertion({
        authenticatorData: toB64url(getAuthData),
        clientDataJSON: getClientData,
        signature: toB64url(signature),
        publicKey: registration.publicKey,
        storedCounter: 7,
        expectedChallenge: loginChallenge,
        expectedOrigin: origin,
        expectedRpId: rpId,
      }),
    ),
  );
  const sealed = sealChallenge({
    kind: "auth",
    challenge: loginChallenge,
    userId: "u1",
    exp: Date.now() + PASSKEY_CHALLENGE_TTL_MS,
  });
  check("sealed challenge opens with the same data", openChallenge(sealed)?.challenge === loginChallenge);
  check("tampered challenge cookie returns null", openChallenge(`${sealed.slice(0, -2)}xx`) === null);
  check(
    "expired challenge cookie returns null",
    openChallenge(
      sealChallenge({ kind: "reg", challenge: "c", userId: "u1", exp: Date.now() - 1000 }),
    ) === null,
  );
  check("passkey RP ID accepts localhost", isPasskeyRpId("localhost"));
  check("passkey RP ID accepts an HTTPS shop name", isPasskeyRpId("parlour.local"));
  check(
    "passkey RP ID rejects IPv4 addresses",
    !isPasskeyRpId("10.10.2.50") && !isPasskeyRpId("127.0.0.1"),
  );
  check("passkey RP ID rejects IPv6 addresses", !isPasskeyRpId("[::1]") && !isPasskeyRpId("::1"));
  const proxied = passkeyContext(
    new Request("http://127.0.0.1:3000/api/auth/passkey/login/options", {
      headers: { "x-forwarded-host": "parlour.local:3443", "x-forwarded-proto": "https" },
    }),
  );
  check(
    "passkey context uses the forwarded HTTPS shop name",
    proxied.rpId === "parlour.local" && proxied.origin === "https://parlour.local:3443",
  );

  // ---------------------------------------------------------------------------
  // Business checks in one rolled-back transaction
  // ---------------------------------------------------------------------------
  const admin = await prisma.user.findUniqueOrThrow({ where: { username: "admin" } });
  const before = {
    categories: await prisma.category.count(),
    priceHistory: await prisma.itemPriceHistory.count(),
    settlements: await prisma.paymentSettlement.count(),
    vatReturns: await prisma.vatReturn.count(),
    sales: await prisma.sale.count(),
    purchases: await prisma.purchase.count(),
    items: await prisma.item.count(),
    customers: await prisma.customer.count(),
    vendors: await prisma.vendor.count(),
    vouchers: await prisma.voucher.count(),
    voucherLines: await prisma.voucherLine.count(),
    tillSessions: await prisma.tillSession.count(),
    tillMovements: await prisma.tillMovement.count(),
    audits: await prisma.auditLog.count(),
  };

  let rollbackOk = false;
  let rollbackError: unknown = null;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.companyProfile.update({
        where: { id: 1 },
        data: { billingType: "VAT", vatEnabled: true, vatRatePercent: 13 },
      });
      const existingTill = await tx.tillSession.findFirst({ where: { status: "OPEN" } });
      if (!existingTill) {
        await openTill(tx, {
          openingFloatPaisa: 0,
          openingDenomsJson: null,
          sourceAccountId: null,
          userId: admin.id,
        });
      }

      const voucherBalanced = async (voucherId: string) => {
        const lines = await tx.voucherLine.findMany({ where: { voucherId } });
        const debit = lines.reduce((s, l) => s + l.debitPaisa, 0);
        const credit = lines.reduce((s, l) => s + l.creditPaisa, 0);
        return { balanced: debit === credit && lines.length >= 2, debit, credit };
      };
      // ---- Bank account ----
      let bank = await tx.bankAccount.findFirst({
        where: {
          active: true,
          account: { active: true },
          type: { in: ["CURRENT", "SAVINGS"] },
        },
        include: { account: { select: { id: true } } },
      });
      if (!bank) {
        const bankGroup = await tx.account.findFirstOrThrow({
          where: { code: "1020", isGroup: true },
        });
        const ledger = await tx.account.create({
          data: {
            code: "1020-VERIFY",
            name: "Verify QR Bank",
            type: "ASSET",
            classification: "CURRENT_ASSET",
            normalBalance: "DEBIT",
            parentId: bankGroup.id,
            isBank: true,
          },
        });
        bank = await tx.bankAccount.create({
          data: {
            name: "Verify QR Bank",
            bankName: "Verify Bank",
            accountNumber: "000111",
            type: "CURRENT",
            accountId: ledger.id,
          },
          include: { account: { select: { id: true } } },
        });
      }
      const bankAccountId = bank.id;
      const bankLedgerId = bank.account.id;
      const bankGroup = await tx.account.findFirstOrThrow({
        where: { code: "1020", isGroup: true },
      });
      const qrLedger = await tx.account.create({
        data: {
          code: "1020-VERIFY-QR",
          name: "Verify QR Clearing",
          type: "ASSET",
          classification: "CURRENT_ASSET",
          normalBalance: "DEBIT",
          parentId: bankGroup.id,
          isBank: true,
        },
      });
      const qrBank = await tx.bankAccount.create({
        data: {
          name: "Verify QR Clearing",
          bankName: "Verify Provider",
          accountNumber: "QR-001",
          type: "QR_SETTLEMENT",
          accountId: qrLedger.id,
        },
      });
      const qrBankAccountId = qrBank.id;
      const qrLedgerId = qrLedger.id;

      // ------------------------------------------------------------------
      section("Credit days on purchases and sales, due dates, open bills");
      // ------------------------------------------------------------------
      const hair = await tx.category.create({ data: { name: "Verify Hair" } });
      const skin = await tx.category.create({ data: { name: "Verify Skin" } });
      check("categories created and queryable", hair.id.length > 0 && skin.id.length > 0);

      const vendor = await tx.vendor.create({
        data: { name: "Verify Credit Vendor", creditDays: 10 },
      });
      const customer = await tx.customer.create({
        data: { name: "Verify Credit Customer", phone: "9800000011", creditDays: 10 },
      });
      const customer0 = await tx.customer.create({
        data: { name: "Verify Due Today Customer", phone: "9800000012", creditDays: 0 },
      });
      const wax = await tx.item.create({
        data: {
          kind: "RETAIL_PRODUCT",
          name: "Verify Wax",
          unit: "pcs",
          salePricePaisa: 200000,
          purchasePricePaisa: 100000,
          categoryId: skin.id,
        },
      });
      const cut = await tx.item.create({
        data: {
          kind: "SERVICE",
          name: "Verify Cut",
          unit: "service",
          salePricePaisa: 100000,
          categoryId: hair.id,
        },
      });

      const purchaseDate = new Date(today.getTime() - 20 * DAY);
      const purchaseRes = await createPurchase(tx, {
        vendorId: vendor.id,
        adDate: purchaseDate,
        paymentMode: "CREDIT",
        userId: admin.id,
        lines: [{ itemId: wax.id, qtyMilli: 10000, unitCostPaisa: 100000 }],
      });
      const purchase = purchaseRes.purchase;
      const expectedPurchaseDue = creditDueDate(purchaseDate, 10);
      check(
        "credit purchase stores due date = bill date + vendor credit days",
        purchase.dueDate !== null &&
          purchase.dueBsDate === expectedPurchaseDue.dueBsDate &&
          overdueDays(purchase.dueDate, today) === 10,
        `${purchase.dueBsDate} overdue ${purchase.dueDate ? overdueDays(purchase.dueDate, today) : "?"}`,
      );
      check("purchase VAT 13% = 130000", purchase.vatPaisa === 130000 && purchase.totalPaisa === 1130000);
      await tx.vendor.update({ where: { id: vendor.id }, data: { creditDays: 30 } });
      const purchaseAgain = await tx.purchase.findUniqueOrThrow({ where: { id: purchase.id } });
      check(
        "changing vendor credit days later does not rewrite the posted due date",
        purchaseAgain.dueBsDate === expectedPurchaseDue.dueBsDate,
      );

      const sale1 = await createSale(tx, {
        cashierId: admin.id,
        customerId: customer.id,
        items: [
          { itemId: cut.id, qtyMilli: 1000 },
          { itemId: wax.id, qtyMilli: 1000 },
        ],
        discountPaisa: 0,
        payments: [
          {
            mode: "BANK",
            amountPaisa: 150000,
            bankAccountId,
            provider: "ESEWA",
            providerTxnId: "TXN-VERIFY-1",
            feePaisa: 500,
          },
          { mode: "CREDIT", amountPaisa: 189000 },
        ],
      });
      check(
        "sale with VAT totals 300000 + 39000 = 339000",
        sale1.subtotalPaisa === 300000 && sale1.vatPaisa === 39000 && sale1.totalPaisa === 339000,
        `${sale1.subtotalPaisa}/${sale1.vatPaisa}/${sale1.totalPaisa}`,
      );
      check(
        "credit sale stores due date = bill date + customer credit days",
        sale1.dueDate !== null && sale1.dueBsDate === creditDueDate(today, 10).dueBsDate,
        String(sale1.dueBsDate),
      );

      const sale1Voucher = await voucherBalanced(sale1.voucherId);
      // Total 339000 plus inventory cost 100000 (COGS / Inventory) = 439000 on each side.
      check(
        "sale voucher balanced (bank net + fee + credit + COGS = 439000)",
        sale1Voucher.balanced && sale1Voucher.debit === 439000 && sale1Voucher.credit === 439000,
        JSON.stringify(sale1Voucher),
      );
      const bankPayment = sale1.payments.find((p) => p.mode === "BANK");
      const creditPayment = sale1.payments.find((p) => p.mode === "CREDIT");
      check(
        "bank payment stores provider, transaction id and fee",
        bankPayment?.provider === "ESEWA" &&
          bankPayment.providerTxnId === "TXN-VERIFY-1" &&
          bankPayment.feePaisa === 500 &&
          bankPayment.amountPaisa === 150000,
        JSON.stringify(bankPayment),
      );
      check("credit payment stored for 189000", creditPayment?.amountPaisa === 189000);
      const bankLines = await tx.voucherLine.findMany({
        where: { voucherId: sale1.voucherId, accountId: bankLedgerId },
      });
      const feeLines = await tx.voucherLine.findMany({
        where: { voucherId: sale1.voucherId, account: { code: CODES.BANK_CHARGES } },
      });
      check(
        "bank ledger debited net 149500 and bank charges debited 500",
        bankLines.reduce((s, l) => s + l.debitPaisa - l.creditPaisa, 0) === 149500 &&
          feeLines.reduce((s, l) => s + l.debitPaisa - l.creditPaisa, 0) === 500 &&
          bankLines.length === 1 &&
          feeLines.length === 1,
      );
      check(
        "customer receivable debited 189000",
        (await tx.voucherLine.findMany({
          where: { voucherId: sale1.voucherId, account: { code: CODES.RECEIVABLE } },
        })).reduce((s, l) => s + l.debitPaisa - l.creditPaisa, 0) === 189000,
      );
      check(
        "fee equal to the payment amount is rejected",
        await rejects(
          () =>
            createSale(tx, {
              cashierId: admin.id,
              items: [{ itemId: cut.id, qtyMilli: 1000 }],
              discountPaisa: 0,
              payments: [
                {
                  mode: "BANK",
                  amountPaisa: 113000,
                  bankAccountId,
                  provider: "ESEWA",
                  feePaisa: 113000,
                },
              ],
            }),
          "fee",
        ),
      );

      const fiveDaysAgo = new Date(today.getTime() - 5 * DAY);
      const sale2 = await createSale(tx, {
        cashierId: admin.id,
        customerId: customer0.id,
        adDate: fiveDaysAgo,
        items: [{ itemId: cut.id, qtyMilli: 1000 }],
        discountPaisa: 0,
        payments: [{ mode: "CREDIT", amountPaisa: 113000 }],
      });
      check(
        "bill with 0 day terms is due in the past when billed 5 days ago",
        sale2.dueDate !== null && overdueDays(sale2.dueDate, today) === 5,
        `${sale2.dueBsDate} overdue ${sale2.dueDate ? overdueDays(sale2.dueDate, today) : "?"}`,
      );
      check(
        "0 day terms save due date on the bill date",
        sale2.dueBsDate === creditDueDate(fiveDaysAgo, 0).dueBsDate,
      );

      const customerBills = await loadOpenBills(tx, { partyType: "CUSTOMER" });
      const bill1 = customerBills.find((b) => b.voucherId === sale1.voucherId && b.partyId === customer.id);
      const bill2 = customerBills.find((b) => b.voucherId === sale2.voucherId && b.partyId === customer0.id);
      check(
        "open bills show both credit sales with due dates",
        bill1?.openPaisa === 189000 && bill1.overdueDays === 0 && bill1.dueBsDate === sale1.dueBsDate,
        JSON.stringify(bill1),
      );
      check(
        "older unpaid bill is overdue by 5 days",
        bill2?.openPaisa === 113000 && bill2.overdueDays === 5 && bill2.dueBsDate === sale2.dueBsDate,
        JSON.stringify(bill2),
      );
      const vendorBills = await loadOpenBills(tx, { partyType: "VENDOR" });
      const vendorBill = vendorBills.find((b) => b.voucherId === purchase.voucherId && b.partyId === vendor.id);
      check(
        "vendor open bill is overdue by 10 days for 1130000",
        vendorBill?.openPaisa === 1130000 && vendorBill.overdueDays === 10,
        JSON.stringify(vendorBill),
      );

      // ------------------------------------------------------------------
      section("QR / wallet settlement records");
      // ------------------------------------------------------------------
      const todayBs = adToBs(today);

      // QR sale payment into a QR_SETTLEMENT account (fee posted at sale).
      const qrSale = await createSale(tx, {
        cashierId: admin.id,
        customerId: customer0.id,
        items: [{ itemId: cut.id, qtyMilli: 1000 }],
        discountPaisa: 0,
        payments: [
          {
            mode: "BANK",
            amountPaisa: 113000,
            bankAccountId: qrBankAccountId,
            provider: "ESEWA",
            providerTxnId: "TXN-VERIFY-QR",
            feePaisa: 500,
          },
        ],
      });
      // Separate credit bill paid by a due receipt into the same QR_SETTLEMENT account.
      // Keep the older customer0 bill open so the aging check below still sees it.
      const qrCustomer = await tx.customer.create({
        data: { name: "Verify QR Due Customer", phone: "9800000013", creditDays: 0 },
      });
      await createSale(tx, {
        cashierId: admin.id,
        customerId: qrCustomer.id,
        items: [{ itemId: cut.id, qtyMilli: 1000 }],
        discountPaisa: 0,
        payments: [{ mode: "CREDIT", amountPaisa: 113000 }],
      });
      const dueCollection = await collectCustomerDue(tx, {
        customerId: qrCustomer.id,
        amountPaisa: 113000,
        mode: "BANK",
        bankAccountId: qrBankAccountId,
        note: "verify QR due receipt",
        userId: admin.id,
      });
      const vouchersBeforeSettlement = await tx.voucher.count();

      const qrSaleGroupKey = pendingGroupKey(qrBankAccountId, todayBs, "ESEWA");
      const qrReceiptGroupKey = pendingGroupKey(qrBankAccountId, todayBs, null);
      const pendingBefore = await listPendingQrCollections(tx);
      const saleGroup = pendingBefore.find((g) => g.key === qrSaleGroupKey);
      const receiptGroup = pendingBefore.find((g) => g.key === qrReceiptGroupKey);
      check(
        "pending QR collections include sale payment into QR settlement account",
        saleGroup?.salesCount === 1 &&
          saleGroup.receiptsCount === 0 &&
          saleGroup.grossPaisa === 113000 &&
          saleGroup.postedFeePaisa === 500 &&
          saleGroup.netPaisa === 112500,
        JSON.stringify(saleGroup),
      );
      check(
        "pending QR collections include due receipt into QR settlement account",
        receiptGroup?.receiptsCount === 1 &&
          receiptGroup.salesCount === 0 &&
          receiptGroup.grossPaisa === 113000 &&
          receiptGroup.postedFeePaisa === 0 &&
          receiptGroup.netPaisa === 113000,
        JSON.stringify(receiptGroup),
      );
      check(
        "pending QR collections do not include payments into an actual bank account",
        !pendingBefore.some((g) => g.sourceBankAccountId === bankAccountId),
      );
      check(
        "QR sale payment and due receipt start unsettled",
        qrSale.payments.every((p) => p.settlementId === null) &&
          dueCollection.receipt.settlementId === null,
      );

      const baseInput = {
        provider: "ESEWA",
        adDate: today,
        sourceBankAccountId: qrBankAccountId,
        collectionBsDate: todayBs,
        collectionProvider: "ESEWA",
        bankAccountId,
        grossPaisa: 113000,
        feePaisa: 500,
        userId: admin.id,
      };
      check(
        "settlement rejects unknown provider",
        await rejects(() => recordSettlement(tx, { ...baseInput, provider: "PAYPAL" }), "valid"),
      );
      check(
        "settlement rejects destination that is not an actual bank account",
        await rejects(
          () => recordSettlement(tx, { ...baseInput, bankAccountId: qrBankAccountId }),
          "actual bank",
        ),
      );
      check(
        "settlement rejects provider that does not match the pending sale group",
        await rejects(() => recordSettlement(tx, { ...baseInput, provider: "FONEPAY" }), "match"),
      );
      check(
        "settlement rejects gross that does not match pending collections",
        await rejects(() => recordSettlement(tx, { ...baseInput, grossPaisa: 100000 }), "match"),
      );
      check(
        "settlement rejects fee below fee already posted at sale",
        await rejects(() => recordSettlement(tx, { ...baseInput, feePaisa: 400 }), "at least"),
      );
      check(
        "settlement rejects fee >= gross",
        await rejects(
          () => recordSettlement(tx, { ...baseInput, feePaisa: 113000 }),
          "less than",
        ),
      );

      // Settle the sale group with no extra fee beyond the 500 already posted at sale.
      const settlement = await recordSettlement(tx, baseInput);
      check(
        "settlement number format SET-YYYY-NNNN",
        /^SET-\d{4}-\d{4}$/.test(settlement.settlementNo),
        settlement.settlementNo,
      );
      check(
        "sale settlement stores gross, fee, net, QR source and destination bank",
        settlement.grossPaisa === 113000 &&
          settlement.feePaisa === 500 &&
          settlement.netPaisa === 112500 &&
          settlement.provider === "ESEWA" &&
          settlement.sourceBankAccountId === qrBankAccountId &&
          settlement.bankAccountId === bankAccountId &&
          settlement.bsDate === todayBs &&
          settlement.voucherId !== null,
        JSON.stringify(settlement),
      );
      check(
        "sale settlement posts a balanced JOURNAL voucher moving QR money to actual bank",
        settlement.voucher?.type === "JOURNAL" &&
          /^JV-/.test(settlement.voucher.voucherNo) &&
          (await tx.voucher.count()) === vouchersBeforeSettlement + 1,
        JSON.stringify(settlement.voucher),
      );
      const saleSettlementLines = await tx.voucherLine.findMany({
        where: { voucherId: settlement.voucherId! },
        include: { account: { select: { code: true } } },
      });
      const saleSettlementDebit = saleSettlementLines.reduce((s, l) => s + l.debitPaisa, 0);
      const saleSettlementCredit = saleSettlementLines.reduce((s, l) => s + l.creditPaisa, 0);
      check(
        "sale settlement voucher lines: Dr bank 112500, Cr QR 112500, no new fee line",
        saleSettlementDebit === 112500 &&
          saleSettlementCredit === 112500 &&
          saleSettlementLines.length === 2 &&
          saleSettlementLines.some((l) => l.accountId === bankLedgerId && l.debitPaisa === 112500) &&
          saleSettlementLines.some((l) => l.accountId === qrLedgerId && l.creditPaisa === 112500) &&
          !saleSettlementLines.some((l) => l.account.code === CODES.BANK_CHARGES),
        JSON.stringify(saleSettlementLines),
      );
      check(
        "sale settlement audit row written",
        (await tx.auditLog.count({
          where: { action: "SETTLEMENT_RECORD", entityId: settlement.id },
        })) === 1,
      );
      const qrSalePayment = qrSale.payments.find((p) => p.mode === "BANK");
      const linkedSalePayment = qrSalePayment
        ? await tx.salePayment.findUniqueOrThrow({ where: { id: qrSalePayment.id } })
        : null;
      check(
        "sale payment is linked to the settlement and its pending group clears",
        linkedSalePayment?.settlementId === settlement.id &&
          !(await listPendingQrCollections(tx)).some((g) => g.key === qrSaleGroupKey),
      );

      // Settle the due receipt group with a 300 provider fee recorded at settlement.
      const receiptSettlement = await recordSettlement(tx, {
        provider: "FONEPAY",
        adDate: today,
        sourceBankAccountId: qrBankAccountId,
        collectionBsDate: todayBs,
        collectionProvider: null,
        bankAccountId,
        grossPaisa: 113000,
        feePaisa: 300,
        reference: "STMT-VERIFY-2",
        note: "verify receipt",
        userId: admin.id,
      });
      check(
        "next settlement gets the next number",
        Number(receiptSettlement.settlementNo.slice(-4)) ===
          Number(settlement.settlementNo.slice(-4)) + 1,
        `${settlement.settlementNo} -> ${receiptSettlement.settlementNo}`,
      );
      check(
        "receipt settlement stores gross 113000, fee 300, net 112700",
        receiptSettlement.provider === "FONEPAY" &&
          receiptSettlement.grossPaisa === 113000 &&
          receiptSettlement.feePaisa === 300 &&
          receiptSettlement.netPaisa === 112700 &&
          receiptSettlement.sourceBankAccountId === qrBankAccountId &&
          receiptSettlement.bankAccountId === bankAccountId &&
          receiptSettlement.voucher?.type === "JOURNAL" &&
          /^JV-/.test(receiptSettlement.voucher.voucherNo),
        JSON.stringify(receiptSettlement),
      );
      const receiptSettlementLines = await tx.voucherLine.findMany({
        where: { voucherId: receiptSettlement.voucherId! },
        include: { account: { select: { code: true } } },
      });
      const receiptSettlementDebit = receiptSettlementLines.reduce((s, l) => s + l.debitPaisa, 0);
      const receiptSettlementCredit = receiptSettlementLines.reduce((s, l) => s + l.creditPaisa, 0);
      check(
        "receipt settlement voucher: Dr bank 112700, Dr Bank Charges 300, Cr QR 113000",
        receiptSettlementDebit === 113000 &&
          receiptSettlementCredit === 113000 &&
          receiptSettlementLines.length === 3 &&
          receiptSettlementLines.some(
            (l) => l.accountId === bankLedgerId && l.debitPaisa === 112700,
          ) &&
          receiptSettlementLines.some(
            (l) =>
              l.account.code === CODES.BANK_CHARGES && l.debitPaisa === 300 && l.creditPaisa === 0,
          ) &&
          receiptSettlementLines.some(
            (l) => l.accountId === qrLedgerId && l.creditPaisa === 113000,
          ),
        JSON.stringify(receiptSettlementLines),
      );
      check(
        "receipt settlement audit row written",
        (await tx.auditLog.count({
          where: { action: "SETTLEMENT_RECORD", entityId: receiptSettlement.id },
        })) === 1,
      );
      const linkedReceipt = await tx.dueReceipt.findUniqueOrThrow({
        where: { id: dueCollection.receipt.id },
      });
      check("due receipt is linked to the settlement", linkedReceipt.settlementId === receiptSettlement.id);
      const qrLedgerLines = await tx.voucherLine.findMany({
        where: {
          accountId: qrLedgerId,
          voucherId: {
            in: [
              qrSale.voucherId,
              settlement.voucherId!,
              dueCollection.voucher.id,
              receiptSettlement.voucherId!,
            ],
          },
        },
      });
      check(
        "QR settlement ledger nets to zero after both payouts",
        qrLedgerLines.reduce((s, l) => s + l.debitPaisa - l.creditPaisa, 0) === 0 &&
          qrLedgerLines.length === 4,
      );
      const bankSettlementLines = await tx.voucherLine.findMany({
        where: {
          accountId: bankLedgerId,
          voucherId: { in: [settlement.voucherId!, receiptSettlement.voucherId!] },
        },
      });
      check(
        "actual bank receives both settlement nets (112500 + 112700)",
        bankSettlementLines.reduce((s, l) => s + l.debitPaisa - l.creditPaisa, 0) === 225200 &&
          (await tx.voucher.count()) === vouchersBeforeSettlement + 2,
      );
      check(
        "all test QR collections clear from pending after settlement",
        !(await listPendingQrCollections(tx)).some(
          (g) => g.sourceBankAccountId === qrBankAccountId,
        ),
      );
      check(
        "same pending group cannot be settled twice",
        await rejects(() => recordSettlement(tx, baseInput), "no pending"),
      );

      // ------------------------------------------------------------------
      section("MIS sales by category and aging overdue bills");
      // ------------------------------------------------------------------
      const period = resolvePeriod({ fy: adToFiscalYear(today) });
      const mis = await buildMis(tx, period);
      const categoryRows = findTableAfter(mis, "Sales by category");
      const hairRow = categoryRows?.find((r) => r[0] === "Verify Hair");
      const skinRow = categoryRows?.find((r) => r[0] === "Verify Skin");
      check(
        "MIS sales by category has a row per item category",
        hairRow?.[1] === formatNPR(400000) && skinRow?.[1] === formatNPR(200000),
        JSON.stringify(categoryRows),
      );
      const aging = await buildAging(tx, period);
      const arOverdue = findTableAfter(aging, "Overdue customer bills (past due date)");
      const overdueRow = arOverdue?.find((r) => r[1] === sale2.invoiceNo);
      check(
        "aging report shows the overdue customer bill with 5 days overdue",
        Boolean(overdueRow) && overdueRow?.[4] === "5" && overdueRow?.[5] === formatNPR(113000),
        JSON.stringify(overdueRow),
      );
      const apOverdue = findTableAfter(aging, "Overdue vendor bills (past due date)");
      const vendorOverdueRow = apOverdue?.find((r) => r[1] === purchase.purchaseNo);
      check(
        "aging report shows the overdue vendor bill with 10 days overdue",
        Boolean(vendorOverdueRow) && vendorOverdueRow?.[4] === "10",
        JSON.stringify(vendorOverdueRow),
      );

      // ------------------------------------------------------------------
      section("Monthly VAT return tracker");
      // ------------------------------------------------------------------
      const monthKey = adToBs(today).slice(0, 7);
      const nextKey = nextBsMonthKey(monthKey);
      const prevKey = previousBsMonthKey(monthKey);
      await tx.vatReturn.deleteMany({ where: { periodKey: { in: [monthKey, nextKey] } } });
      const monthWhere = {
        bsDate: { startsWith: `${monthKey}-` },
        voucher: { status: { not: "REVERSED" } },
      };
      const [mSales, mSalesReturns, mPurchases, mPurchaseReturns, prevReturn] = await Promise.all([
        tx.sale.findMany({ where: monthWhere, select: { totalPaisa: true, vatPaisa: true } }),
        tx.salesReturn.findMany({ where: monthWhere, select: { totalPaisa: true, vatPaisa: true } }),
        tx.purchase.findMany({ where: monthWhere, select: { totalPaisa: true, vatPaisa: true } }),
        tx.purchaseReturn.findMany({ where: monthWhere, select: { totalPaisa: true, vatPaisa: true } }),
        tx.vatReturn.findUnique({
          where: { periodKey: prevKey },
          select: { creditCarriedForwardPaisa: true, status: true },
        }),
      ]);
      const sumTax = (rows: Array<{ totalPaisa: number; vatPaisa: number }>) => ({
        taxable: rows.reduce((s, r) => s + r.totalPaisa - r.vatPaisa, 0),
        vat: rows.reduce((s, r) => s + r.vatPaisa, 0),
      });
      const s = sumTax(mSales);
      const sr = sumTax(mSalesReturns);
      const p = sumTax(mPurchases);
      const pr = sumTax(mPurchaseReturns);
      const expectedOutput = s.vat - sr.vat;
      const expectedInput = p.vat - pr.vat;
      const expectedBf = prevReturn?.creditCarriedForwardPaisa ?? 0;
      const expectedPos = vatPosition({
        outputVat: expectedOutput,
        inputVat: expectedInput,
        creditBroughtForward: expectedBf,
      });
      const figures = await computeVatReturn(tx, monthKey);
      check(
        "VAT figures match posted sales, returns, purchases and credit b/f",
        figures.taxableSalesPaisa === s.taxable - sr.taxable &&
          figures.outputVatPaisa === expectedOutput &&
          figures.inputVatPaisa === expectedInput &&
          figures.creditBroughtForwardPaisa === expectedBf,
        `${figures.outputVatPaisa}/${expectedOutput} in ${figures.inputVatPaisa}/${expectedInput}`,
      );
      check(
        "VAT position: net payable or credit carried forward",
        figures.netPayablePaisa === expectedPos.netPayablePaisa &&
          figures.creditCarriedForwardPaisa === expectedPos.creditCarriedForwardPaisa,
        `${figures.netPayablePaisa}/${figures.creditCarriedForwardPaisa}`,
      );
      check("this month has output VAT from the test sales", expectedOutput >= 52000);
      check(
        "VAT figures report the previous month's saved status",
        figures.previousMonthKey === prevKey &&
          figures.previousMonthStatus ===
            (prevReturn ? (prevReturn.status === "FILED" ? "FILED" : "DRAFT") : "NONE"),
        `${figures.previousMonthKey}/${figures.previousMonthStatus}`,
      );
      const draft = await saveVatReturn(tx, {
        periodKey: monthKey,
        markFiled: false,
        note: "verify draft",
        userId: admin.id,
      });
      check("draft saved with status DRAFT", draft.status === "DRAFT" && draft.netPayablePaisa === figures.netPayablePaisa);
      check(
        "draft save audit row written",
        (await tx.auditLog.count({ where: { action: "VAT_RETURN_SAVE", entityId: draft.id } })) >= 1,
      );
      check(
        "filing without an acknowledgement number is rejected",
        await rejects(
          () => saveVatReturn(tx, { periodKey: monthKey, markFiled: true, userId: admin.id }),
          "acknowledgement",
        ),
      );
      const filed = await saveVatReturn(tx, {
        periodKey: monthKey,
        markFiled: true,
        filedOnAd: today,
        acknowledgementNo: "ACK-VERIFY-1",
        note: "verify filed",
        userId: admin.id,
      });
      check(
        "filed return stores status FILED and acknowledgement number",
        filed.status === "FILED" && filed.acknowledgementNo === "ACK-VERIFY-1" && filed.filedOnAd !== null,
      );
      check(
        "filed save audit row written",
        (await tx.auditLog.count({ where: { action: "VAT_RETURN_FILE", entityId: filed.id } })) >= 1,
      );
      check(
        "filed month is locked against changes",
        await rejects(
          () =>
            saveVatReturn(tx, {
              periodKey: monthKey,
              markFiled: false,
              userId: admin.id,
            }),
          "already filed",
        ),
      );
      const nextFigures = await computeVatReturn(tx, nextKey);
      check(
        "credit carried forward becomes next month's credit brought forward",
        nextFigures.creditBroughtForwardPaisa === filed.creditCarriedForwardPaisa &&
          nextFigures.previousMonthStatus === "FILED",
        `${nextFigures.creditBroughtForwardPaisa}/${filed.creditCarriedForwardPaisa}`,
      );
      // nextKey is not saved, so the month after it must not pull credit from monthKey.
      const skippedFigures = await computeVatReturn(tx, nextBsMonthKey(nextKey));
      check(
        "credit does not skip an unsaved month",
        skippedFigures.previousMonthStatus === "NONE" && skippedFigures.creditBroughtForwardPaisa === 0,
        `${skippedFigures.previousMonthStatus}/${skippedFigures.creditBroughtForwardPaisa}`,
      );

      throw new Rollback();
    });
  } catch (err) {
    if (err instanceof Rollback) rollbackOk = true;
    else rollbackError = err;
  }

  section("Rollback and cleanliness");
  check("all business checks ran inside one rolled-back transaction", rollbackOk, rollbackError instanceof Error ? rollbackError.message : undefined);
  const after = {
    categories: await prisma.category.count(),
    priceHistory: await prisma.itemPriceHistory.count(),
    settlements: await prisma.paymentSettlement.count(),
    vatReturns: await prisma.vatReturn.count(),
    sales: await prisma.sale.count(),
    purchases: await prisma.purchase.count(),
    items: await prisma.item.count(),
    customers: await prisma.customer.count(),
    vendors: await prisma.vendor.count(),
    vouchers: await prisma.voucher.count(),
    voucherLines: await prisma.voucherLine.count(),
    tillSessions: await prisma.tillSession.count(),
    tillMovements: await prisma.tillMovement.count(),
    audits: await prisma.auditLog.count(),
  };
  const changed = Object.keys(before).filter(
    (key) => before[key as keyof typeof before] !== after[key as keyof typeof after],
  );
  check("row counts unchanged after rollback", changed.length === 0, changed.join(", "));

  console.log(`\n${passed} checks passed, ${failures.length} failed.`);
  if (failures.length > 0) {
    for (const f of failures) console.error(`- ${f}`);
    process.exitCode = 1;
  }
}

function throwsSync(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
