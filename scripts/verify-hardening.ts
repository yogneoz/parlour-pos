// Regression checks for the audit hardening follow-ups (D1-D9):
// restore maintenance lock, query indexes/voucher numbers, report row bound,
// session idle/version controls, HTTPS-aware cookies, QR bank guards, passkey
// throttle on options, note length limits/error boundary and daily backup single-flight.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { prisma, ensureWal } from "../src/lib/db";
import {
  SESSION_IDLE_SECONDS,
  SESSION_TTL_SECONDS,
  createSessionToken,
  refreshSessionToken,
  verifySessionToken,
} from "../src/lib/auth/session";
import { isHttpsHeaders, isHttpsRequest } from "../src/lib/auth/secure-request";
import {
  MaintenanceError,
  isMaintenanceActive,
  runUnderMaintenance,
  trackDatabaseOperation,
} from "../src/lib/maintenance";
import { nextVoucherNo } from "../src/lib/accounting/post";
import { bankChangeBlockReason } from "../src/lib/bank-account-guards";
import { changeOwnPin, resetUserPin, setUserActive } from "../src/lib/security-service";
import { APPOINTMENT_NOTES_MAX, createAppointment } from "../src/lib/appointments-service";
import {
  CLAIM_REASON_MAX,
  RETURN_NOTE_MAX,
  createPurchaseReturn,
  createSalesReturn,
} from "../src/lib/returns-service";
import {
  REPORT_MAX_ROWS,
  REPORT_TOO_MANY_MESSAGE,
  assertReportRowLimit,
} from "../src/lib/reports/builders";
import { ensureDailyBackup, getBackupConfig } from "../src/lib/backup-service";
import { POST as passkeyLoginOptions } from "../src/app/api/auth/passkey/login/options/route";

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

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const readSource = (relative: string) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

class Rollback extends Error {}

async function main() {
  await ensureWal();

  section("D4: session idle timeout, sliding refresh and version");
  const t0 = Date.UTC(2026, 0, 1, 0, 0, 0);
  const token = await createSessionToken(
    { id: "u1", username: "admin", name: "Administrator", role: "ADMIN", sessionVersion: 3 },
    t0,
  );
  const payload = await verifySessionToken(token, t0 + 5 * 60_000);
  check(
    "token carries sessionVersion and seen",
    payload?.sv === 3 && payload?.seen === Math.floor(t0 / 1000),
  );
  check(
    "session expires after 15 minutes idle before its 12 hour expiry",
    SESSION_IDLE_SECONDS === 15 * 60 &&
      (await verifySessionToken(token, t0 + (SESSION_IDLE_SECONDS + 1) * 1000)) === null,
  );
  check(
    "token is valid before the idle limit",
    (await verifySessionToken(token, t0 + 10 * 60_000)) !== null,
  );
  const refreshed = payload ? await refreshSessionToken(payload, t0 + 10 * 60_000) : "";
  const refreshedPayload = await verifySessionToken(refreshed, t0 + 20 * 60_000);
  check(
    "sliding refresh resets idle time and keeps expiry and version",
    Boolean(refreshedPayload) &&
      refreshedPayload?.exp === payload?.exp &&
      refreshedPayload?.sv === 3 &&
      refreshedPayload?.seen === Math.floor((t0 + 10 * 60_000) / 1000),
  );
  check(
    "old token idle-expires after refresh",
    (await verifySessionToken(token, t0 + 16 * 60_000)) === null && SESSION_TTL_SECONDS === 43200,
  );

  const currentUserSource = readSource("../src/lib/auth/current-user.ts");
  check(
    "current-user rejects a stale sessionVersion",
    currentUserSource.includes("(payload.sv ?? 0) !== user.sessionVersion"),
  );

  const admin = await prisma.user.findUniqueOrThrow({ where: { username: "admin" } });
  const adminVersionBefore = admin.sessionVersion;
  let resetVersion = -1;
  let disableVersion = -1;
  let ownPinVersion = -1;
  const adminPin = process.env.SEED_ADMIN_PIN ?? "1234";
  const newAdminPin = adminPin === "24680" ? "13579" : "24680";
  try {
    await prisma.$transaction(async (tx) => {
      const cashier = await tx.user.findUniqueOrThrow({ where: { username: "cashier" } });
      const before = cashier.sessionVersion;
      await resetUserPin(tx, {
        userId: cashier.id,
        pin: "4321",
        confirmPin: "4321",
        actorId: admin.id,
      });
      resetVersion = (
        await tx.user.findUniqueOrThrow({ where: { id: cashier.id }, select: { sessionVersion: true } })
      ).sessionVersion;
      await setUserActive(tx, { userId: cashier.id, active: false, actorId: admin.id });
      disableVersion = (
        await tx.user.findUniqueOrThrow({ where: { id: cashier.id }, select: { sessionVersion: true } })
      ).sessionVersion;
      await changeOwnPin(tx, {
        userId: admin.id,
        currentPin: adminPin,
        newPin: newAdminPin,
        confirmPin: newAdminPin,
      });
      ownPinVersion = (
        await tx.user.findUniqueOrThrow({ where: { id: admin.id }, select: { sessionVersion: true } })
      ).sessionVersion;
      check("reset PIN increments sessionVersion", resetVersion === before + 1);
      check("disabling a user increments sessionVersion", disableVersion === before + 2);
      check("own PIN change increments sessionVersion", ownPinVersion === adminVersionBefore + 1);
      throw new Rollback();
    });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }
  const adminAfterRollback = await prisma.user.findUniqueOrThrow({ where: { id: admin.id } });
  check("sessionVersion test rolled back cleanly", adminAfterRollback.sessionVersion === adminVersionBefore);

  section("D5: HTTPS-aware cookies and local-only scripts");
  check(
    "X-Forwarded-Proto https sets Secure",
    isHttpsHeaders(new Headers({ "x-forwarded-proto": "https" })) &&
      isHttpsHeaders(new Headers({ "x-forwarded-proto": "https, http" })),
  );
  check(
    "plain HTTP keeps non-Secure cookies",
    !isHttpsHeaders(new Headers({ "x-forwarded-proto": "http" })) &&
      !isHttpsHeaders(new Headers()),
  );
  check(
    "direct HTTPS URL is detected",
    isHttpsRequest({ headers: new Headers(), nextUrl: { protocol: "https:" } }) &&
      !isHttpsRequest({ headers: new Headers(), nextUrl: { protocol: "http:" } }),
  );
  const pkg = JSON.parse(readSource("../package.json")) as { scripts?: Record<string, string> };
  check(
    "localhost-only start and dev scripts exist",
    pkg.scripts?.["dev:local"] === "next dev -H 127.0.0.1" &&
      pkg.scripts?.["start:local"] === "next start -H 127.0.0.1",
  );
  const cookieFiles = [
    "../src/app/login/actions.ts",
    "../src/app/api/auth/passkey/login/options/route.ts",
    "../src/app/api/auth/passkey/login/verify/route.ts",
    "../src/app/api/auth/passkey/register/options/route.ts",
    "../src/app/api/auth/passkey/register/verify/route.ts",
    "../src/lib/auth/webauthn.ts",
    "../src/lib/auth/actions.ts",
  ];
  check(
    "auth cookie paths use protocol-aware Secure",
    cookieFiles.every((file) => !readSource(file).includes("secure: false")) &&
      readSource("../src/lib/auth/session-server.ts").includes("isHttpsHeaders") &&
      readSource("../src/lib/auth/actions.ts").includes("sessionCookieOptions"),
  );
  check(
    "LAN_HTTPS.md documents local scripts and forwarded HTTPS",
    readSource("../LAN_HTTPS.md").includes("dev:local") &&
      readSource("../LAN_HTTPS.md").includes("X-Forwarded-Proto"),
  );

  section("D1: restore maintenance lock and drain");
  check("no maintenance lock before test", !isMaintenanceActive());
  let unblock = () => {};
  let activeOp: Promise<string> | null = null;
  let runPromise: Promise<number> | null = null;
  try {
    let markStarted = () => {};
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    activeOp = trackDatabaseOperation(async () => {
      markStarted();
      await gate;
      return "op";
    });
    await started;

    let restored = false;
    runPromise = runUnderMaintenance(async () => {
      const count = await prisma.user.count();
      restored = true;
      return count;
    });
    await sleep(40);
    check("maintenance lock is active while draining", isMaintenanceActive());
    let blocked = false;
    try {
      await trackDatabaseOperation(async () => 1);
    } catch (err) {
      blocked = err instanceof MaintenanceError;
    }
    check("new database operations are blocked during maintenance", blocked);

    let settled = false;
    void runPromise.then(() => {
      settled = true;
    });
    await sleep(30);
    check("restore waits for in-flight operations", !settled);

    unblock();
    const opResult = await activeOp;
    const userCount = await runPromise;
    check(
      "restore runs after drain and can query inside the bypass",
      restored && userCount > 0 && opResult === "op",
    );
  } finally {
    unblock();
    if (activeOp) await activeOp.catch(() => {});
    if (runPromise) await runPromise.catch(() => {});
  }
  check("maintenance lock is released after restore", !isMaintenanceActive());

  section("D2: query indexes and voucher number lookup");
  const auditIndexes = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
    "PRAGMA index_list('AuditLog')",
  );
  const voucherIndexes = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
    "PRAGMA index_list('Voucher')",
  );
  const auditNames = new Set(auditIndexes.map((i) => i.name));
  const voucherNames = new Set(voucherIndexes.map((i) => i.name));
  check(
    "AuditLog has user/action/time and entity lookup indexes",
    auditNames.has("AuditLog_userId_action_createdAt_idx") &&
      auditNames.has("AuditLog_createdAt_idx") &&
      auditNames.has("AuditLog_action_entityId_createdAt_idx"),
  );
  check(
    "Voucher has type/fiscal-year/number index",
    voucherNames.has("Voucher_type_bsFiscalYear_voucherNo_idx"),
  );
  const allIndexRows = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
    "SELECT name FROM sqlite_master WHERE type = 'index'",
  );
  const allIndexNames = new Set(allIndexRows.map((row) => row.name));
  const expectedIndexes = [
    "Voucher_adDate_createdAt_idx",
    "Voucher_bsFiscalYear_adDate_idx",
    "Sale_adDate_createdAt_idx",
    "DueReceipt_adDate_createdAt_idx",
    "Purchase_adDate_createdAt_idx",
    "VendorPayment_adDate_createdAt_idx",
    "SalesReturn_adDate_createdAt_idx",
    "PurchaseReturn_adDate_createdAt_idx",
    "WalletTransaction_adDate_createdAt_idx",
    "StockAdjustment_adDate_createdAt_idx",
    "Stocktake_adDate_createdAt_idx",
    "PayrollRun_adDate_createdAt_idx",
    "StaffAdvance_adDate_createdAt_idx",
    "StaffAdvanceRepayment_adDate_createdAt_idx",
    "StaffPayment_adDate_createdAt_idx",
    "StudentFeeReceipt_adDate_createdAt_idx",
    "FeeAdjustment_adDate_createdAt_idx",
    "PaymentSettlement_adDate_idx",
    "PaymentSettlement_bankAccountId_idx",
    "SalePayment_bankAccountId_settlementId_idx",
    "DueReceipt_bankAccountId_settlementId_idx",
  ];
  const missingIndexes = expectedIndexes.filter((name) => !allIndexNames.has(name));
  check(
    "new register and bank lookup indexes exist",
    missingIndexes.length === 0,
    missingIndexes.join(", "),
  );
  check(
    "redundant single-column indexes are removed",
    !allIndexNames.has("Voucher_type_idx") &&
      !allIndexNames.has("BsDayRecord_bsFiscalYear_idx") &&
      !allIndexNames.has("BsMonth_bsFiscalYear_idx"),
  );
  let nextNo = "";
  try {
    await prisma.$transaction(async (tx) => {
      const data = {
        type: "JOURNAL",
        adDate: new Date(),
        bsDate: "2099-01-01",
        bsFiscalYear: "2099/00",
        totalPaisa: 0,
        createdById: admin.id,
      };
      await tx.voucher.create({ data: { ...data, voucherNo: "JV-2099-9999" } });
      await tx.voucher.create({ data: { ...data, voucherNo: "JV-2099-10000" } });
      await tx.voucher.create({ data: { ...data, voucherNo: "JV-2099-ABC" } });
      nextNo = await nextVoucherNo(tx, "JOURNAL", "2099/00");
      throw new Rollback();
    });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }
  check(
    "nextVoucherNo handles 5-digit suffixes and ignores non-numeric rows",
    nextNo === "JV-2099-10001",
    nextNo,
  );

  section("D3: report row bound");
  let limited = true;
  try {
    assertReportRowLimit(new Array(REPORT_MAX_ROWS).fill(0));
  } catch {
    limited = false;
  }
  let overMessage = "";
  try {
    assertReportRowLimit(new Array(REPORT_MAX_ROWS + 1).fill(0));
  } catch (err) {
    overMessage = err instanceof Error ? err.message : "";
  }
  check(
    "report row guard allows the limit and rejects more with a clear message",
    limited && REPORT_MAX_ROWS === 10_000 && overMessage === REPORT_TOO_MANY_MESSAGE,
  );
  const buildersSource = readSource("../src/lib/reports/builders.ts");
  check(
    "buildReport wraps report queries with the row bound",
    buildersSource.includes("buildReportBody(boundedReportDb(db)") &&
      buildersSource.includes("REPORT_MAX_ROWS + 1"),
  );

  section("D6: QR bank account change guard");
  const facts = (over: Partial<Parameters<typeof bankChangeBlockReason>[0]> = {}) => ({
    existingType: "CURRENT",
    nextType: "CURRENT",
    existingActive: true,
    nextActive: true,
    paymentCount: 0,
    pendingCount: 0,
    settlementSourceCount: 0,
    settlementDestinationCount: 0,
    ...over,
  });
  check(
    "normal bank payment history blocks changing type to QR settlement",
    bankChangeBlockReason(
      facts({ nextType: "QR_SETTLEMENT", paymentCount: 3 }),
    )?.includes("payment or settlement history") === true,
  );
  check(
    "unused bank account can change type to QR settlement",
    bankChangeBlockReason(facts({ nextType: "QR_SETTLEMENT" })) === null,
  );
  check(
    "QR settlement account with collection history cannot change type",
    bankChangeBlockReason(
      facts({ existingType: "QR_SETTLEMENT", nextType: "SAVINGS", paymentCount: 1 }),
    )?.includes("collection or settlement history") === true,
  );
  check(
    "QR settlement account with settlements cannot change type",
    bankChangeBlockReason(
      facts({ existingType: "QR_SETTLEMENT", nextType: "CURRENT", settlementSourceCount: 1 }),
    ) !== null,
  );
  check(
    "QR settlement account deactivation blocked while collections are pending",
    bankChangeBlockReason(
      facts({ existingType: "QR_SETTLEMENT", nextType: "QR_SETTLEMENT", nextActive: false, pendingCount: 2 }),
    )?.includes("unsettled QR collections") === true,
  );
  check(
    "QR settlement account deactivation allowed when nothing is pending",
    bankChangeBlockReason(
      facts({ existingType: "QR_SETTLEMENT", nextType: "QR_SETTLEMENT", nextActive: false }),
    ) === null,
  );
  const guardedBankPaths = [
    "../src/app/(app)/masters/banks/actions.ts",
    "../src/lib/accounts-service.ts",
  ].filter((file) => existsSync(new URL(file, import.meta.url)));
  check(
    "bank guard is called by every bank save path",
    guardedBankPaths.length > 0 &&
      guardedBankPaths.every((file) => readSource(file).includes("assertBankAccountChangeAllowed")),
  );
  check(
    "QR pending check ignores reversed sale and receipt vouchers",
    (readSource("../src/lib/bank-account-guards.ts").match(
      /status: \{ not: "REVERSED" \}/g,
    ) ?? []).length === 2,
  );

  section("D7: passkey login options respect the login throttle");
  const throttleUser = await prisma.user.create({
    data: {
      username: `hardening_pk_${Date.now()}`,
      name: "Passkey Throttle Test",
      role: "CASHIER",
      pinHash: "unused",
    },
  });
  try {
    for (let i = 0; i < 5; i += 1) {
      await prisma.auditLog.create({
        data: {
          userId: throttleUser.id,
          action: "LOGIN_FAILED",
          entity: "User",
          entityId: throttleUser.id,
          details: "PIN",
          createdAt: new Date(),
        },
      });
    }
    const res = await passkeyLoginOptions(
      new Request("http://localhost:3000/api/auth/passkey/login/options", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: throttleUser.username }),
      }),
    );
    const body = (await res.json()) as { error?: string };
    check(
      "throttled passkey options request returns 429",
      res.status === 429 && (body.error ?? "").includes("Too many wrong sign-in attempts"),
    );
  } finally {
    await prisma.auditLog.deleteMany({ where: { userId: throttleUser.id } });
    await prisma.user.delete({ where: { id: throttleUser.id } });
  }

  section("D8: note limits and error boundary");
  check(
    "return limits match the forms (note 300, claim 200) and appointment notes 300",
    RETURN_NOTE_MAX === 300 && CLAIM_REASON_MAX === 200 && APPOINTMENT_NOTES_MAX === 300,
  );
  check(
    "sales return service rejects an overlong note",
    await rejects(
      () =>
        prisma.$transaction((tx) =>
          createSalesReturn(tx, {
            saleId: "missing",
            lines: [{ saleItemId: "missing", qtyMilli: 1000 }],
            refundMode: "CASH",
            note: "x".repeat(RETURN_NOTE_MAX + 1),
            userId: admin.id,
          }),
        ),
      "at most 300",
    ),
  );
  check(
    "purchase return service rejects overlong note and claim reason",
    (await rejects(
      () =>
        prisma.$transaction((tx) =>
          createPurchaseReturn(tx, {
            purchaseId: "missing",
            lines: [{ purchaseLineId: "missing", qtyMilli: 1000 }],
            note: "x".repeat(RETURN_NOTE_MAX + 1),
            userId: admin.id,
          }),
        ),
      "at most 300",
    )) &&
      (await rejects(
        () =>
          prisma.$transaction((tx) =>
            createPurchaseReturn(tx, {
              purchaseId: "missing",
              lines: [{ purchaseLineId: "missing", qtyMilli: 1000 }],
              claimReason: "x".repeat(CLAIM_REASON_MAX + 1),
              userId: admin.id,
            }),
          ),
        "at most 200",
      )),
  );
  check(
    "appointment service rejects overlong notes",
    await rejects(
      () =>
        prisma.$transaction((tx) =>
          createAppointment(tx, {
            adDate: new Date(),
            startTime: "10:00",
            notes: "x".repeat(APPOINTMENT_NOTES_MAX + 1),
            userId: admin.id,
          }),
        ),
      "at most 300",
    ),
  );
  const errorSource = existsSync(new URL("../src/app/error.tsx", import.meta.url))
    ? readSource("../src/app/error.tsx")
    : "";
  check(
    "root error boundary exists with reset action",
    errorSource.includes('"use client"') && errorSource.includes("reset") && errorSource.includes("Try again"),
  );

  section("D9: daily backup single-flight");
  const configBefore = await prisma.backupConfig.findUnique({ where: { id: 1 } });
  const auditIdsBefore = new Set(
    (await prisma.auditLog.findMany({ select: { id: true } })).map((a) => a.id),
  );
  // Keep the test backup away from the real ./backups folder.
  const backupTestDir = mkdtempSync(path.join(tmpdir(), "parlour-hardening-backup-"));
  try {
    await prisma.backupConfig.upsert({
      where: { id: 1 },
      update: {
        dailyEnabled: true,
        secondaryDir: "",
        lastDailyDateBs: "1999-01-01",
        lastDailyStatus: "",
        lastDailyMessage: "",
      },
      create: {
        id: 1,
        dailyEnabled: true,
        secondaryDir: "",
        lastDailyDateBs: "1999-01-01",
        lastDailyStatus: "",
        lastDailyMessage: "",
      },
    });
    await Promise.all([
      ensureDailyBackup(admin.id, { dir: backupTestDir }),
      ensureDailyBackup(admin.id, { dir: backupTestDir }),
      ensureDailyBackup(admin.id, { dir: backupTestDir }),
    ]);
    const dailyNames = readdirSync(backupTestDir).filter(
      (name) => name.startsWith("daily-") && name.endsWith(".db"),
    );
    check(
      "concurrent ensureDailyBackup writes one daily file",
      dailyNames.length === 1,
      dailyNames.join(", "),
    );
    const cfg = await getBackupConfig();
    check(
      "daily backup records OK once",
      cfg.lastDailyStatus === "OK" && cfg.lastDailyDateBs.length === 10,
    );
  } finally {
    rmSync(backupTestDir, { recursive: true, force: true });
    const newAuditIds = (await prisma.auditLog.findMany({ select: { id: true } }))
      .map((a) => a.id)
      .filter((id) => !auditIdsBefore.has(id));
    if (newAuditIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { id: { in: newAuditIds } } });
    }
    if (configBefore) {
      await prisma.backupConfig.update({
        where: { id: 1 },
        data: {
          dailyEnabled: configBefore.dailyEnabled,
          secondaryDir: configBefore.secondaryDir,
          lastDailyDateBs: configBefore.lastDailyDateBs,
          lastDailyAt: configBefore.lastDailyAt,
          lastDailyStatus: configBefore.lastDailyStatus,
          lastDailyMessage: configBefore.lastDailyMessage,
          lastOffsiteAt: configBefore.lastOffsiteAt,
          lastOffsiteStatus: configBefore.lastOffsiteStatus,
          lastOffsiteMessage: configBefore.lastOffsiteMessage,
        },
      });
    } else {
      await prisma.backupConfig.deleteMany({ where: { id: 1 } });
    }
  }
  check("daily backup single-flight test cleaned up", !existsSync(backupTestDir));

  await prisma.$disconnect();
  console.log(`\n${passed} checks passed, ${failures.length} failed.`);
  if (failures.length) {
    for (const f of failures) console.error(` - ${f}`);
    process.exit(1);
  }
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect().catch(() => {});
  process.exit(1);
});
