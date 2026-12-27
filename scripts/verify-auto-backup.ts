// Automatic till-close backups: rotation, valid SQLite snapshot, audit rows and the
// backup age helper used by the dashboard. Backup files are written to a temp folder
// and the audit rows created here are removed at the end, so no data is left behind.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { prisma, ensureWal } from "../src/lib/db";
import {
  AUTO_BACKUP_KEEP,
  BACKUP_DIR,
  createAutoBackup,
  listBackups,
  pruneAutoBackups,
  validateBackup,
} from "../src/lib/backup-service";
import { BACKUP_STALE_HOURS, formatBackupAge } from "../src/lib/backup-age";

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

async function main() {
  section("Backup age helper (dashboard)");
  const now = new Date("2026-12-26T12:00:00.000Z");
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const min = 60_000;
  const hour = 3_600_000;
  const day = 86_400_000;
  check("under a minute is just now", formatBackupAge(ago(30_000), now).text === "just now" && !formatBackupAge(ago(30_000), now).stale);
  check("minutes ago", formatBackupAge(ago(5 * min), now).text === "5 minutes ago");
  check("one minute is singular", formatBackupAge(ago(min), now).text === "1 minute ago");
  check("hours ago", formatBackupAge(ago(3 * hour), now).text === "3 hours ago");
  check("one hour is singular", formatBackupAge(ago(hour), now).text === "1 hour ago");
  check("days ago", formatBackupAge(ago(2 * day), now).text === "2 days ago");
  check("one day is singular", formatBackupAge(ago(day), now).text === "1 day ago");
  check("exactly 24 hours old is not stale yet", !formatBackupAge(ago(24 * hour), now).stale);
  check("older than 24 hours is stale", formatBackupAge(ago(24 * hour + min), now).stale);
  check("future timestamp clamps to just now", formatBackupAge(new Date(now.getTime() + 5000), now).text === "just now");
  check("stale threshold is 24 hours", BACKUP_STALE_HOURS === 24);
  check("default automatic keep count is 10", AUTO_BACKUP_KEEP === 10);

  await ensureWal();
  const admin = await prisma.user.findUniqueOrThrow({ where: { username: "admin" } });
  const auditIdsBefore = (await prisma.auditLog.findMany({ select: { id: true } })).map((a) => a.id);
  const realBackupsBefore = existsSync(BACKUP_DIR) ? listBackups().map((b) => b.name) : [];
  const tmpDir = mkdtempSync(path.join(tmpdir(), "parlour-auto-backup-test-"));
  try {
    section("Rotation (temp folder)");
    const rotateDir = path.join(tmpDir, "rotate");
    mkdirSync(rotateDir, { recursive: true });
    for (let i = 1; i <= 5; i++) {
      writeFileSync(path.join(rotateDir, `auto-close-2026120${i}-000000.db`), `old ${i}`);
    }
    writeFileSync(path.join(rotateDir, "parlour-20261205-100000.db"), "manual");
    writeFileSync(path.join(rotateDir, "pre-restore-20261205-110000.db"), "safety");
    writeFileSync(path.join(rotateDir, "uploaded-20261205-120000.db"), "uploaded");

    const removed = pruneAutoBackups(2, rotateDir);
    check(
      "rotation removes the oldest automatic backups",
      removed.length === 3 &&
        removed.includes("auto-close-20261201-000000.db") &&
        removed.includes("auto-close-20261202-000000.db") &&
        removed.includes("auto-close-20261203-000000.db"),
      JSON.stringify(removed),
    );
    check(
      "rotation keeps the newest automatic backups",
      existsSync(path.join(rotateDir, "auto-close-20261204-000000.db")) &&
        existsSync(path.join(rotateDir, "auto-close-20261205-000000.db")),
    );
    check(
      "rotation never removes manual, safety or uploaded backups",
      existsSync(path.join(rotateDir, "parlour-20261205-100000.db")) &&
        existsSync(path.join(rotateDir, "pre-restore-20261205-110000.db")) &&
        existsSync(path.join(rotateDir, "uploaded-20261205-120000.db")),
    );
    const clamped = pruneAutoBackups(0, rotateDir);
    check(
      "keep 0 clamps to 1 so the newest automatic backup stays",
      clamped.length === 1 &&
        clamped[0] === "auto-close-20261204-000000.db" &&
        existsSync(path.join(rotateDir, "auto-close-20261205-000000.db")),
      JSON.stringify(clamped),
    );
    check("rotation on a missing folder is a no-op", pruneAutoBackups(5, path.join(tmpDir, "missing")).length === 0);

    section("Automatic till-close backup (temp folder, rolled-back audit rows)");
    const autoDir = path.join(tmpDir, "auto");
    mkdirSync(autoDir, { recursive: true });
    // Two older automatic backups plus one manual file.
    writeFileSync(path.join(autoDir, "auto-close-20261220-180000.db"), "old a");
    writeFileSync(path.join(autoDir, "auto-close-20261221-180000.db"), "old b");
    writeFileSync(path.join(autoDir, "parlour-20261221-190000.db"), "manual");

    const fixedNow = new Date("2026-12-26T12:34:56.000Z");
    const first = await createAutoBackup(admin.id, { dir: autoDir, keep: 2, now: fixedNow });
    const expectedName = "auto-close-20261226-181956.db"; // Nepal time is UTC+5:45
    check("automatic backup name uses auto-close- + Nepal timestamp", first.backup.name === expectedName, first.backup.name);
    const firstPath = path.join(autoDir, first.backup.name);
    check(
      "automatic backup is a SQLite file with data",
      existsSync(firstPath) &&
        first.backup.sizeBytes > 0 &&
        readFileSync(firstPath).subarray(0, 16).toString("utf8") === "SQLite format 3\u0000",
    );
    const validated = await validateBackup(firstPath);
    check(
      "automatic backup passes SQLite integrity and table checks",
      validated.ok && validated.counts.users >= 2 && validated.counts.accounts >= 28,
      JSON.stringify(validated),
    );
    check(
      "automatic backup rotates old automatic files beyond keep",
      first.removed.length === 1 &&
        first.removed[0] === "auto-close-20261220-180000.db" &&
        !existsSync(path.join(autoDir, "auto-close-20261220-180000.db")) &&
        existsSync(path.join(autoDir, "auto-close-20261221-180000.db")) &&
        existsSync(path.join(autoDir, "parlour-20261221-190000.db")),
      JSON.stringify(first.removed),
    );

    const autoAudit = await prisma.auditLog.findFirst({
      where: { action: "BACKUP_CREATE", entityId: first.backup.name },
      orderBy: { createdAt: "desc" },
    });
    check(
      "automatic backup writes an audit entry that says it was automatic",
      autoAudit?.userId === admin.id && (autoAudit?.details ?? "").startsWith("Automatic backup at till close:"),
      autoAudit?.details ?? "missing",
    );
    const rotateAudit = await prisma.auditLog.findFirst({
      where: { action: "BACKUP_ROTATE", entityId: first.backup.name },
      orderBy: { createdAt: "desc" },
    });
    check(
      "rotation writes an audit entry naming the removed file",
      rotateAudit?.userId === admin.id && (rotateAudit?.details ?? "").includes("auto-close-20261220-180000.db"),
      rotateAudit?.details ?? "missing",
    );

    // Same second again: the file name gets a counter suffix and the older kept automatic file rotates out.
    const second = await createAutoBackup(admin.id, { dir: autoDir, keep: 2, now: fixedNow });
    check("same-second automatic backup gets a unique suffix", second.backup.name === "auto-close-20261226-181956-1.db", second.backup.name);
    check(
      "second automatic backup rotates the next oldest automatic file only",
      second.removed.length === 1 &&
        second.removed[0] === "auto-close-20261221-180000.db" &&
        existsSync(path.join(autoDir, "auto-close-20261226-181956.db")) &&
        existsSync(path.join(autoDir, "parlour-20261221-190000.db")),
      JSON.stringify(second.removed),
    );

    // Default keep count: 12 old automatic files plus the new one (13) leaves exactly 10.
    const keepDir = path.join(tmpDir, "keep");
    mkdirSync(keepDir, { recursive: true });
    for (let i = 1; i <= 12; i++) {
      writeFileSync(path.join(keepDir, `auto-close-202611${String(i).padStart(2, "0")}-180000.db`), `x${i}`);
    }
    const kept = await createAutoBackup(admin.id, { dir: keepDir, now: fixedNow });
    const autoLeft = readdirSync(keepDir).filter(
      (n) => n.startsWith("auto-close-") && n.endsWith(".db"),
    );
    const extraPrune = pruneAutoBackups(AUTO_BACKUP_KEEP, keepDir);
    check(
      "default rotation removes the 3 oldest and keeps the newest 10 automatic backups",
      kept.removed.length === 3 &&
        extraPrune.length === 0 &&
        autoLeft.length === AUTO_BACKUP_KEEP &&
        autoLeft.includes(kept.backup.name) &&
        autoLeft.includes("auto-close-20261104-180000.db") &&
        !autoLeft.includes("auto-close-20261103-180000.db"),
      `removed ${kept.removed.length}, left ${autoLeft.length}`,
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
    const auditIdsNow = (await prisma.auditLog.findMany({ select: { id: true } })).map((a) => a.id);
    const createdIds = auditIdsNow.filter((id) => !auditIdsBefore.includes(id));
    if (createdIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { id: { in: createdIds } } });
    }
  }

  section("Cleanup");
  const realBackupsAfter = existsSync(BACKUP_DIR) ? listBackups().map((b) => b.name) : [];
  check(
    "test did not touch backups in the project backups folder",
    JSON.stringify(realBackupsBefore) === JSON.stringify(realBackupsAfter),
  );
  const auditsAfter = (await prisma.auditLog.findMany({ select: { id: true } })).map((a) => a.id);
  check(
    "test audit rows are cleaned up",
    auditsAfter.length === auditIdsBefore.length && auditsAfter.every((id) => auditIdsBefore.includes(id)),
    `${auditsAfter.length} vs ${auditIdsBefore.length}`,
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
