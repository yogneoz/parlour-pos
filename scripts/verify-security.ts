// Admin security and shop settings verification: shop profile edit, user create /
// disable / enable, own PIN change, PIN reset, audit entries (never PINs) and the
// wrong-PIN login throttle. Everything runs inside one transaction that is rolled
// back, so no data is left behind.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { readFileSync } from "node:fs";
import { prisma, ensureWal } from "../src/lib/db";
import { isValidPin, verifyPin } from "../src/lib/auth/password";
import { safeNextPath } from "../src/lib/auth/safe-next";
import {
  APPROVAL_FAILURE_WINDOW_MS,
  MAX_APPROVAL_FAILURES,
  approvalBlockStatus,
  getDiscountApprovalBlock,
  getLoginBlock,
  LOGIN_FAILURE_WINDOW_MS,
  loginBlockStatus,
  MAX_LOGIN_FAILURES,
} from "../src/lib/auth/throttle";
import {
  changeOwnPin,
  createUser,
  resetUserPin,
  setUserActive,
  updateShopProfile,
} from "../src/lib/security-service";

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

class Rollback extends Error {}

async function main() {
  section("PIN format");
  check("4 digits accepted", isValidPin("1234"));
  check("8 digits accepted", isValidPin("12345678"));
  check("3 digits rejected", !isValidPin("123"));
  check("9 digits rejected", !isValidPin("123456789"));
  check("letters rejected", !isValidPin("12ab"));

  section("Safe post-login redirect path (pure)");
  check("keeps an in-app path and query", safeNextPath("/pos?x=1") === "/pos?x=1");
  check("rejects an external URL", safeNextPath("https://evil.example") === "/");
  check("rejects a protocol-relative URL", safeNextPath("//evil.example") === "/");
  check("rejects a backslash redirect trick", safeNextPath("/\\evil.example") === "/");
  check("rejects control characters", safeNextPath("/pos\nSet-Cookie: x=1") === "/");
  check(
    "falls back for a missing or non-string value",
    safeNextPath(undefined) === "/" && safeNextPath(42) === "/",
  );

  section("Permission-gated settlement action and WAL entry guard (source guards)");
  const settlementsAction = readFileSync(
    new URL("../src/app/(app)/settlements/actions.ts", import.meta.url),
    "utf8",
  );
  const recordSettlementBody = settlementsAction.slice(
    settlementsAction.indexOf("export async function recordSettlementAction"),
  );
  check(
    "recordSettlementAction requires the finance.settlements permission",
    recordSettlementBody.includes('await requirePermission("finance.settlements")') &&
      !recordSettlementBody.includes("requireUser") &&
      !recordSettlementBody.includes("requireAdmin"),
  );
  const currentUserSource = readFileSync(
    new URL("../src/lib/auth/current-user.ts", import.meta.url),
    "utf8",
  );
  const getCurrentUserBody = currentUserSource.slice(
    currentUserSource.indexOf("export async function getCurrentUser"),
    currentUserSource.indexOf("export async function requireUser"),
  );
  check(
    "getCurrentUser enables WAL and busy_timeout before reading the database",
    getCurrentUserBody.includes("await ensureWal()") &&
      getCurrentUserBody.indexOf("await ensureWal()") <
        getCurrentUserBody.indexOf("ensureBsCalendarLoaded"),
  );

  section("Wrong-PIN throttle (pure)");
  const now = new Date();
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
  check("limits are 5 failures in 15 minutes", MAX_LOGIN_FAILURES === 5 && LOGIN_FAILURE_WINDOW_MS === 15 * 60_000);
  check(
    "4 failures in window are not blocked",
    !loginBlockStatus({ failureTimes: [ago(10), ago(8), ago(6), ago(4)], lastSuccessAt: null, now }).blocked,
  );
  const five = loginBlockStatus({
    failureTimes: [ago(14), ago(12), ago(10), ago(8), ago(6)],
    lastSuccessAt: null,
    now,
  });
  check("5 failures in window block", five.blocked);
  check("minutes left count to newest failure + window", five.minutesLeft === 9, `got ${five.minutesLeft}`);
  check(
    "a failure older than 15 minutes is ignored",
    !loginBlockStatus({ failureTimes: [ago(20), ago(10), ago(8), ago(6), ago(4)], lastSuccessAt: null, now })
      .blocked,
  );
  check(
    "5 old failures are not blocked",
    !loginBlockStatus({ failureTimes: [ago(40), ago(39), ago(38), ago(37), ago(20)], lastSuccessAt: null, now })
      .blocked,
  );
  check(
    "sign-in after failures clears them",
    !loginBlockStatus({
      failureTimes: [ago(14), ago(12), ago(10), ago(8), ago(6)],
      lastSuccessAt: ago(5),
      now,
    }).blocked,
  );
  check(
    "sign-in before failures does not clear them",
    loginBlockStatus({
      failureTimes: [ago(14), ago(12), ago(10), ago(8), ago(6)],
      lastSuccessAt: ago(15),
      now,
    }).blocked,
  );
  const oneMin = loginBlockStatus({
    failureTimes: [ago(14.9), ago(14.8), ago(14.7), ago(14.6), ago(14.5)],
    lastSuccessAt: null,
    now,
  });
  check(
    "under one minute left still reports 1 minute",
    oneMin.blocked && oneMin.minutesLeft === 1,
    `got ${oneMin.minutesLeft}`,
  );

  section("Discount approval PIN throttle (pure)");
  check(
    "approval limits are 5 failures in 15 minutes",
    MAX_APPROVAL_FAILURES === 5 && APPROVAL_FAILURE_WINDOW_MS === 15 * 60_000,
  );
  check(
    "4 approval failures are not blocked",
    !approvalBlockStatus({ failureTimes: [ago(10), ago(8), ago(6), ago(4)], lastSuccessAt: null, now })
      .blocked,
  );
  const fiveApproval = approvalBlockStatus({
    failureTimes: [ago(14), ago(12), ago(10), ago(8), ago(6)],
    lastSuccessAt: null,
    now,
  });
  check(
    "5 approval failures block with minutes left",
    fiveApproval.blocked && fiveApproval.minutesLeft === 9,
    `got ${fiveApproval.minutesLeft}`,
  );
  check(
    "a successful approval after failures clears them",
    !approvalBlockStatus({
      failureTimes: [ago(14), ago(12), ago(10), ago(8), ago(6)],
      lastSuccessAt: ago(5),
      now,
    }).blocked,
  );

  await ensureWal();
  const snapshot = async () => {
    const company = await prisma.companyProfile.findUniqueOrThrow({ where: { id: 1 } });
    return {
      users: await prisma.user.count(),
      audits: await prisma.auditLog.count(),
      vouchers: await prisma.voucher.count(),
      company: {
        name: company.name,
        address: company.address,
        phone: company.phone,
        panNo: company.panNo,
        vatNo: company.vatNo,
      },
      userRows: await prisma.user.findMany({
        orderBy: { username: "asc" },
        select: { id: true, username: true, name: true, role: true, active: true, pinHash: true },
      }),
    };
  };
  const before = await snapshot();

  try {
    await prisma.$transaction(async (tx) => {
      const admin = await tx.user.findUniqueOrThrow({ where: { username: "admin" } });

      section("Shop profile (rolled back)");
      const updated = await updateShopProfile(tx, {
        name: "  Shree Beauty & Glow  ",
        address: "New Road, Kathmandu",
        phone: "01-4250000",
        panNo: "123456789",
        vatNo: "987654321",
        actorId: admin.id,
      });
      check(
        "profile fields are saved trimmed",
        updated.name === "Shree Beauty & Glow" &&
          updated.address === "New Road, Kathmandu" &&
          updated.phone === "01-4250000" &&
          updated.panNo === "123456789" &&
          updated.vatNo === "987654321",
      );
      const profileAudit = await tx.auditLog.findFirst({
        where: { action: "COMPANY_UPDATE", entity: "CompanyProfile" },
        orderBy: { createdAt: "desc" },
      });
      check(
        "profile update writes audit entry with actor",
        profileAudit?.userId === admin.id && (profileAudit?.details ?? "").includes("Shree Beauty & Glow"),
      );
      check(
        "empty shop name rejected",
        await rejects(() => updateShopProfile(tx, { name: "   ", actorId: admin.id }), "required"),
      );
      check(
        "too long shop name rejected",
        await rejects(
          () => updateShopProfile(tx, { name: "x".repeat(121), actorId: admin.id }),
          "at most 120",
        ),
      );
      check(
        "too long phone rejected",
        await rejects(
          () => updateShopProfile(tx, { name: "Shop", phone: "1".repeat(31), actorId: admin.id }),
          "at most 30",
        ),
      );

      section("Users: create, disable, enable (rolled back)");
      check(
        "bad username rejected",
        await rejects(
          () =>
            createUser(tx, {
              username: "bad name!",
              name: "X",
              role: "CASHIER",
              pin: "4321",
              confirmPin: "4321",
              actorId: admin.id,
            }),
          "username",
        ),
      );
      check(
        "one-character username rejected",
        await rejects(
          () =>
            createUser(tx, {
              username: "a",
              name: "X",
              role: "CASHIER",
              pin: "4321",
              confirmPin: "4321",
              actorId: admin.id,
            }),
          "username",
        ),
      );
      check(
        "unknown role rejected",
        await rejects(
          () =>
            createUser(tx, {
              username: "tester.one",
              name: "Test Cashier",
              role: "OWNER",
              pin: "4321",
              confirmPin: "4321",
              actorId: admin.id,
            }),
          "valid role",
        ),
      );
      check(
        "short PIN rejected",
        await rejects(
          () =>
            createUser(tx, {
              username: "tester.one",
              name: "Test Cashier",
              role: "CASHIER",
              pin: "123",
              confirmPin: "123",
              actorId: admin.id,
            }),
          "4 to 8 digits",
        ),
      );
      check(
        "PIN mismatch rejected",
        await rejects(
          () =>
            createUser(tx, {
              username: "tester.one",
              name: "Test Cashier",
              role: "CASHIER",
              pin: "4321",
              confirmPin: "4322",
              actorId: admin.id,
            }),
          "do not match",
        ),
      );
      check(
        "duplicate username rejected (case-insensitive)",
        await rejects(
          () =>
            createUser(tx, {
              username: "Cashier",
              name: "Other",
              role: "CASHIER",
              pin: "4321",
              confirmPin: "4321",
              actorId: admin.id,
            }),
          "already in use",
        ),
      );
      const tester = await createUser(tx, {
        username: "  Tester.One  ",
        name: "Test Cashier",
        role: "CASHIER",
        pin: "4321",
        confirmPin: "4321",
        actorId: admin.id,
      });
      const testerRow = await tx.user.findUniqueOrThrow({ where: { id: tester.id } });
      check(
        "new user is an active cashier with lowercase username",
        testerRow.username === "tester.one" &&
          testerRow.role === "CASHIER" &&
          testerRow.active &&
          testerRow.name === "Test Cashier",
      );
      check(
        "new user PIN is stored hashed, not plain",
        testerRow.pinHash !== "4321" && (await verifyPin("4321", testerRow.pinHash)),
      );
      const createAudit = await tx.auditLog.findFirst({
        where: { action: "USER_CREATE", entityId: tester.id },
      });
      check(
        "user create writes audit entry",
        createAudit?.userId === admin.id && createAudit.details === "tester.one (CASHIER)",
      );
      const secondAdmin = await createUser(tx, {
        username: "second.admin",
        name: "Second Admin",
        role: "ADMIN",
        pin: "5555",
        confirmPin: "5555",
        actorId: admin.id,
      });
      check("second admin can be created", secondAdmin.role === "ADMIN");
      check(
        "admin cannot disable own account",
        await rejects(
          () => setUserActive(tx, { userId: admin.id, active: false, actorId: admin.id }),
          "own account",
        ),
      );
      check(
        "disable of an active user rejected as same state",
        await rejects(
          () => setUserActive(tx, { userId: tester.id, active: true, actorId: admin.id }),
          "already active",
        ),
      );
      check(
        "disable returns username",
        (await setUserActive(tx, { userId: tester.id, active: false, actorId: admin.id })) ===
          "tester.one",
      );
      check(
        "disabled user is inactive in DB",
        !(await tx.user.findUniqueOrThrow({ where: { id: tester.id } })).active,
      );
      const disableAudit = await tx.auditLog.findFirst({
        where: { action: "USER_DISABLE", entityId: tester.id },
      });
      check(
        "disable writes audit entry",
        disableAudit?.userId === admin.id && disableAudit.details === "tester.one",
      );
      check(
        "disable twice rejected",
        await rejects(
          () => setUserActive(tx, { userId: tester.id, active: false, actorId: admin.id }),
          "already disabled",
        ),
      );
      await setUserActive(tx, { userId: tester.id, active: true, actorId: admin.id });
      check(
        "enable reactivates user",
        (await tx.user.findUniqueOrThrow({ where: { id: tester.id } })).active,
      );
      check(
        "enable writes audit entry",
        (await tx.auditLog.count({ where: { action: "USER_ENABLE", entityId: tester.id } })) === 1,
      );
      check(
        "unknown user rejected",
        await rejects(
          () => setUserActive(tx, { userId: "missing-user", active: false, actorId: admin.id }),
          "not found",
        ),
      );

      section("Change own PIN (rolled back)");
      const pinOwner = await createUser(tx, {
        username: "pin.owner",
        name: "PIN Owner",
        role: "CASHIER",
        pin: "1234",
        confirmPin: "1234",
        actorId: admin.id,
      });
      check(
        "empty current PIN rejected",
        await rejects(
          () =>
            changeOwnPin(tx, {
              userId: pinOwner.id,
              currentPin: "",
              newPin: "5678",
              confirmPin: "5678",
            }),
          "current PIN",
        ),
      );
      check(
        "wrong current PIN rejected",
        await rejects(
          () =>
            changeOwnPin(tx, {
              userId: pinOwner.id,
              currentPin: "9999",
              newPin: "5678",
              confirmPin: "5678",
            }),
          "not correct",
        ),
      );
      check(
        "invalid new PIN rejected",
        await rejects(
          () =>
            changeOwnPin(tx, {
              userId: pinOwner.id,
              currentPin: "1234",
              newPin: "12",
              confirmPin: "12",
            }),
          "4 to 8 digits",
        ),
      );
      check(
        "new PIN mismatch rejected",
        await rejects(
          () =>
            changeOwnPin(tx, {
              userId: pinOwner.id,
              currentPin: "1234",
              newPin: "5678",
              confirmPin: "5679",
            }),
          "do not match",
        ),
      );
      check(
        "same PIN rejected",
        await rejects(
          () =>
            changeOwnPin(tx, {
              userId: pinOwner.id,
              currentPin: "1234",
              newPin: "1234",
              confirmPin: "1234",
            }),
          "different",
        ),
      );
      await changeOwnPin(tx, {
        userId: pinOwner.id,
        currentPin: "1234",
        newPin: "5678",
        confirmPin: "5678",
      });
      const pinOwnerHash = (await tx.user.findUniqueOrThrow({ where: { id: pinOwner.id } })).pinHash;
      check(
        "new PIN works and old PIN stops working",
        (await verifyPin("5678", pinOwnerHash)) && !(await verifyPin("1234", pinOwnerHash)),
      );
      const pinChangeAudit = await tx.auditLog.findFirst({
        where: { action: "USER_PIN_CHANGE", entityId: pinOwner.id },
      });
      check(
        "PIN change writes audit entry",
        pinChangeAudit?.userId === pinOwner.id && (pinChangeAudit.details ?? "").includes("pin.owner"),
      );

      section("Reset another user's PIN (rolled back)");
      check(
        "admin cannot reset own PIN here",
        await rejects(
          () => resetUserPin(tx, { userId: admin.id, pin: "2468", confirmPin: "2468", actorId: admin.id }),
          "Change my PIN",
        ),
      );
      check(
        "reset with invalid PIN rejected",
        await rejects(
          () => resetUserPin(tx, { userId: tester.id, pin: "abc", confirmPin: "abc", actorId: admin.id }),
          "4 to 8 digits",
        ),
      );
      check(
        "reset mismatch rejected",
        await rejects(
          () =>
            resetUserPin(tx, {
              userId: tester.id,
              pin: "8765",
              confirmPin: "8766",
              actorId: admin.id,
            }),
          "do not match",
        ),
      );
      check(
        "reset returns username",
        (await resetUserPin(tx, {
          userId: tester.id,
          pin: "8765",
          confirmPin: "8765",
          actorId: admin.id,
        })) === "tester.one",
      );
      const testerHash = (await tx.user.findUniqueOrThrow({ where: { id: tester.id } })).pinHash;
      check("reset PIN verifies and old PIN fails", (await verifyPin("8765", testerHash)) && !(await verifyPin("4321", testerHash)));
      const resetAudit = await tx.auditLog.findFirst({
        where: { action: "USER_PIN_RESET", entityId: tester.id },
        orderBy: { createdAt: "desc" },
      });
      check(
        "PIN reset writes audit entry with actor",
        resetAudit?.userId === admin.id && (resetAudit.details ?? "").includes("tester.one"),
      );

      section("Wrong-PIN throttle (database audit rows, rolled back)");
      const failAt = async (minutesAgo: number, userId: string) => {
        await tx.auditLog.create({
          data: {
            userId,
            action: "LOGIN_FAILED",
            entity: "User",
            entityId: userId,
            details: "Wrong PIN",
            createdAt: ago(minutesAgo),
          },
        });
      };
      const lockUser = await createUser(tx, {
        username: "lock.test",
        name: "Lock Test",
        role: "CASHIER",
        pin: "1357",
        confirmPin: "1357",
        actorId: admin.id,
      });
      for (const mins of [10, 9, 8, 7]) await failAt(mins, lockUser.id);
      let block = await getLoginBlock(tx, lockUser.id, now);
      check("4 wrong PINs: not blocked", !block.blocked);
      await failAt(6, lockUser.id);
      block = await getLoginBlock(tx, lockUser.id, now);
      check(
        "5 wrong PINs in 15 minutes: blocked with minutes left",
        block.blocked && block.minutesLeft === 9,
        `minutesLeft=${block.minutesLeft}`,
      );
      await tx.auditLog.create({
        data: {
          userId: lockUser.id,
          action: "LOGIN",
          entity: "User",
          entityId: lockUser.id,
          details: "Signed in",
          createdAt: ago(1),
        },
      });
      block = await getLoginBlock(tx, lockUser.id, now);
      check("successful sign-in after failures clears the block", !block.blocked);
      for (let i = 0; i < 5; i++) await failAt(0.5, lockUser.id);
      block = await getLoginBlock(tx, lockUser.id, now);
      check(
        "5 failures after a sign-in block again",
        block.blocked && block.minutesLeft === 15,
        `minutesLeft=${block.minutesLeft}`,
      );
      await resetUserPin(tx, {
        userId: lockUser.id,
        pin: "2468",
        confirmPin: "2468",
        actorId: admin.id,
      });
      block = await getLoginBlock(tx, lockUser.id, now);
      check("PIN reset clears the wrong-PIN block", !block.blocked);

      const oldUser = await createUser(tx, {
        username: "old.test",
        name: "Old Test",
        role: "CASHIER",
        pin: "1357",
        confirmPin: "1357",
        actorId: admin.id,
      });
      for (const mins of [45, 35, 25, 10, 8]) await failAt(mins, oldUser.id);
      check("old failures plus 2 recent: not blocked", !(await getLoginBlock(tx, oldUser.id, now)).blocked);
      for (const mins of [6, 4, 2]) await failAt(mins, oldUser.id);
      const oldBlocked = await getLoginBlock(tx, oldUser.id, now);
      check(
        "5 recent failures block; older failures are ignored",
        oldBlocked.blocked && oldBlocked.minutesLeft === 13,
        `minutesLeft=${oldBlocked.minutesLeft}`,
      );

      section("Discount approval PIN throttle (rolled back)");
      const approvalUser = await createUser(tx, {
        username: "approval.lock",
        name: "Approval Lock",
        role: "MANAGER",
        pin: "9753",
        confirmPin: "9753",
        actorId: admin.id,
      });
      const approvalFailAt = async (minutesAgo: number, details = "Wrong PIN; cashier @cashier") => {
        await tx.auditLog.create({
          data: {
            userId: approvalUser.id,
            action: "DISCOUNT_APPROVAL_FAILED",
            entity: "Sale",
            entityId: approvalUser.id,
            details,
            createdAt: ago(minutesAgo),
          },
        });
      };
      for (const mins of [10, 9, 8, 7]) await approvalFailAt(mins);
      let approvalBlock = await getDiscountApprovalBlock(tx, approvalUser.id, now);
      check("4 wrong approval PINs: not blocked", !approvalBlock.blocked);
      await approvalFailAt(6);
      approvalBlock = await getDiscountApprovalBlock(tx, approvalUser.id, now);
      check(
        "5 wrong approval PINs in 15 minutes: blocked with minutes left",
        approvalBlock.blocked && approvalBlock.minutesLeft === 9,
        `minutesLeft=${approvalBlock.minutesLeft}`,
      );
      await approvalFailAt(5.5, "Temporarily blocked after too many wrong PIN attempts");
      await approvalFailAt(5.2, "Not allowed: verify_mgr lacks sales.discount_approval");
      approvalBlock = await getDiscountApprovalBlock(tx, approvalUser.id, now);
      check(
        "blocked and permission failure rows do not extend the block",
        approvalBlock.blocked && approvalBlock.minutesLeft === 9,
        `minutesLeft=${approvalBlock.minutesLeft}`,
      );
      await tx.auditLog.create({
        data: {
          userId: approvalUser.id,
          action: "DISCOUNT_APPROVAL",
          entity: "Sale",
          entityId: "approval-test-sale",
          details: "verify_cashier: approved discount 1000",
          createdAt: ago(1),
        },
      });
      approvalBlock = await getDiscountApprovalBlock(tx, approvalUser.id, now);
      check("a successful approval after failures clears the block", !approvalBlock.blocked);
      for (let i = 0; i < 5; i++) await approvalFailAt(0.5);
      approvalBlock = await getDiscountApprovalBlock(tx, approvalUser.id, now);
      check(
        "5 failures after an approval block again",
        approvalBlock.blocked && approvalBlock.minutesLeft === 15,
        `minutesLeft=${approvalBlock.minutesLeft}`,
      );
      await resetUserPin(tx, {
        userId: approvalUser.id,
        pin: "2468",
        confirmPin: "2468",
        actorId: admin.id,
      });
      approvalBlock = await getDiscountApprovalBlock(tx, approvalUser.id, now);
      check("PIN reset clears the approval block", !approvalBlock.blocked);

      section("Audit log never stores PINs");
      const pinValues = ["4321", "5555", "5678", "8765", "1357", "2468", "9753"];
      const leaks = await tx.auditLog.findMany({
        where: { OR: pinValues.map((pin) => ({ details: { contains: pin } })) },
        select: { action: true, details: true },
      });
      check(
        "no audit details contain a test PIN",
        leaks.length === 0,
        leaks.map((l) => `${l.action}: ${l.details}`).join(" | "),
      );
      const authAudits = await tx.auditLog.findMany({
        where: {
          action: {
            in: ["COMPANY_UPDATE", "USER_CREATE", "USER_DISABLE", "USER_ENABLE", "USER_PIN_CHANGE", "USER_PIN_RESET"],
          },
        },
        select: { action: true, userId: true },
      });
      check(
        "all new security audit entries have an actor",
        authAudits.length > 0 && authAudits.every((row) => row.userId !== null),
      );

      throw new Rollback();
    });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }

  section("Rollback safety");
  const after = await snapshot();
  check(
    "user, audit and voucher counts unchanged",
    after.users === before.users && after.audits === before.audits && after.vouchers === before.vouchers,
    `users ${after.users}/${before.users}, audits ${after.audits}/${before.audits}, vouchers ${after.vouchers}/${before.vouchers}`,
  );
  check(
    "company profile restored",
    JSON.stringify(after.company) === JSON.stringify(before.company),
  );
  check(
    "user rows, PIN hashes and active flags restored",
    JSON.stringify(after.userRows) === JSON.stringify(before.userRows),
  );

  console.log(`\n${passed} checks passed, ${failures.length} failed.`);
  if (failures.length > 0) {
    console.error("Failed checks:");
    for (const f of failures) console.error(`  - ${f}`);
    process.exitCode = 1;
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
