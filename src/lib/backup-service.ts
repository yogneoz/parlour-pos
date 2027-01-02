// SQLite backup and restore for the local database file.
// Backups are written with VACUUM INTO into the gitignored /backups folder.

import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { configureSqliteConnection, prisma } from "@/lib/db";
import { runUnderMaintenance } from "@/lib/maintenance";
import { adToBs, nepalToday } from "@/lib/dates";
import { collectDataIntegrityIssues, formatIntegrityIssues } from "@/lib/data-integrity";

// Tests can point backups at a temporary folder. Normal runs use ./backups.
export const BACKUP_DIR = process.env.PARLOUR_BACKUP_DIR
  ? path.resolve(process.env.PARLOUR_BACKUP_DIR)
  : path.join(process.cwd(), "backups");

/** File-name prefix for the automatic backups made when a till is closed. */
export const AUTO_BACKUP_PREFIX = "auto-close";
/** Number of automatic till-close backups to keep; older ones are removed. */
export const AUTO_BACKUP_KEEP = 10;
/** Daily backup file prefix and how many daily copies are kept on each folder. */
export const DAILY_BACKUP_PREFIX = "daily";
export const DAILY_BACKUP_KEEP = 10;

const REQUIRED_TABLES = [
  "User",
  "CompanyProfile",
  "Account",
  "Voucher",
  "VoucherLine",
  "AuditLog",
  "BankAccount",
  "Customer",
  "Vendor",
  "Item",
  "TillSession",
  "TillMovement",
  "Sale",
  "SaleItem",
  "SalePayment",
  "DueReceipt",
  "Purchase",
  "PurchaseLine",
  "VendorPayment",
  "StockAdjustment",
];

const SQLITE_HEADER = "SQLite format 3\u0000";

export type BackupInfo = { name: string; sizeBytes: number; createdAt: Date };

export type BackupCheck =
  | { ok: true; counts: { users: number; accounts: number; vouchers: number; sales: number } }
  | { ok: false; error: string };

/** Database file path from DATABASE_URL (relative paths resolve next to prisma/schema.prisma). */
export function resolveDbFile(): string {
  const url = process.env.DATABASE_URL ?? "file:./parlour.db";
  const raw = url.startsWith("file:") ? url.slice("file:".length) : url;
  if (path.isAbsolute(raw)) return raw;
  return path.resolve(process.cwd(), "prisma", raw);
}

/** Timestamp in Nepal time, e.g. 20261226-193500 (file-name safe). */
export function backupTimestamp(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kathmandu",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return `${get("year")}${get("month")}${get("day")}-${get("hour")}${get("minute")}${get("second")}`;
}

function sqlPath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/'/g, "''");
}

function sqliteUrl(filePath: string): string {
  return `file:${filePath.replace(/\\/g, "/")}`;
}

async function vacuumInto(dest: string): Promise<void> {
  await prisma.$executeRawUnsafe(`VACUUM INTO '${sqlPath(dest)}'`);
}

function uniqueName(prefix: string, stamp: string, dir: string = BACKUP_DIR): string {
  let name = `${prefix}-${stamp}.db`;
  let counter = 1;
  while (fs.existsSync(path.join(dir, name))) {
    name = `${prefix}-${stamp}-${counter}.db`;
    counter += 1;
  }
  return name;
}

/** Validate a backup file name and return its full path inside BACKUP_DIR. */
export function backupPathFor(name: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.db$/.test(name) || name.includes("..")) {
    throw new Error("Invalid backup file name.");
  }
  const full = path.join(BACKUP_DIR, name);
  if (path.dirname(full) !== BACKUP_DIR) throw new Error("Invalid backup file name.");
  return full;
}

export function listBackups(): BackupInfo[] {
  if (!fs.existsSync(BACKUP_DIR)) return [];
  return fs
    .readdirSync(BACKUP_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".db"))
    .map((entry) => {
      const stat = fs.statSync(path.join(BACKUP_DIR, entry.name));
      return { name: entry.name, sizeBytes: stat.size, createdAt: stat.mtime };
    })
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

/** Create a consistent snapshot of the live database in the backups folder. */
export async function createBackup(userId?: string | null): Promise<BackupInfo> {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const name = uniqueName("parlour", backupTimestamp());
  const dest = path.join(BACKUP_DIR, name);
  await vacuumInto(dest);
  const stat = fs.statSync(dest);
  await prisma.auditLog.create({
    data: {
      userId: userId ?? null,
      action: "BACKUP_CREATE",
      entity: "Database",
      entityId: name,
      details: `Backup created: ${name} (${stat.size} bytes)`,
    },
  });
  const config = await getBackupConfig();
  if (config.secondaryDir) {
    const offsite = await mirrorToSecondary(name, dest, config.secondaryDir, "MANUAL", userId);
    if (!offsite.ok) {
      // The local copy is safe. The dashboard shows the second-copy warning.
    }
  }
  return { name, sizeBytes: stat.size, createdAt: stat.mtime };
}

// ---------------------------------------------------------------------------
// Daily backup and second copy (USB drive / network folder)
// ---------------------------------------------------------------------------

export async function getBackupConfig() {
  return prisma.backupConfig.upsert({
    where: { id: 1 },
    update: {},
    create: { id: 1 },
  });
}

/** Validate and save the daily backup and second-copy settings. */
export async function updateBackupConfig(
  input: { dailyEnabled: boolean; secondaryDir: string; userId: string },
) {
  const dailyEnabled = Boolean(input.dailyEnabled);
  const rawDir = input.secondaryDir.trim();
  if (rawDir.length > 500) throw new Error("Folder path must be at most 500 characters.");
  let secondaryDir = "";
  if (rawDir) {
    if (rawDir.includes("\0")) throw new Error("Enter a valid folder path.");
    const resolved = path.resolve(rawDir);
    if (path.resolve(BACKUP_DIR) === resolved) {
      throw new Error("Choose a folder other than the local backups folder.");
    }
    try {
      fs.mkdirSync(resolved, { recursive: true });
      const probe = path.join(resolved, `.write-test-${process.pid}-${Date.now()}`);
      fs.writeFileSync(probe, "ok");
      fs.unlinkSync(probe);
    } catch {
      throw new Error(
        "Cannot write to that folder. Check that the USB drive or network folder is connected and the path is correct.",
      );
    }
    secondaryDir = resolved;
  }
  const config = await prisma.backupConfig.upsert({
    where: { id: 1 },
    update: { dailyEnabled, secondaryDir },
    create: { id: 1, dailyEnabled, secondaryDir },
  });
  await prisma.auditLog.create({
    data: {
      userId: input.userId,
      action: "BACKUP_CONFIG_UPDATE",
      entity: "BackupConfig",
      entityId: "1",
      details: `Daily backup ${dailyEnabled ? "on" : "off"}; second copy folder: ${secondaryDir || "not set"}`,
    },
  });
  return config;
}

function prunePrefixedBackups(prefix: string, keep: number, dir: string): string[] {
  const keepCount = Math.max(1, Math.trunc(keep));
  if (!fs.existsSync(dir)) return [];
  const names = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.startsWith(`${prefix}-`) && entry.name.endsWith(".db"))
    .map((entry) => entry.name)
    .sort((a, b) => b.localeCompare(a));
  const removed: string[] = [];
  for (const name of names.slice(keepCount)) {
    try {
      fs.unlinkSync(/*turbopackIgnore: true*/ path.join(dir, name));
      removed.push(name);
    } catch {
      // Locked file: the next run tries again.
    }
  }
  return removed;
}

/** Copy a backup file to the second folder. Never throws; returns the result. */
async function mirrorToSecondary(
  name: string,
  sourcePath: string,
  secondaryDir: string,
  kind: "DAILY" | "MANUAL",
  userId?: string | null,
): Promise<{ ok: boolean; error: string | null }> {
  const now = new Date();
  try {
    fs.mkdirSync(secondaryDir, { recursive: true });
    const dest = path.join(secondaryDir, name);
    const temp = path.join(secondaryDir, `.${name}.tmp`);
    fs.copyFileSync(sourcePath, temp);
    fs.renameSync(temp, dest);
    const srcSize = fs.statSync(sourcePath).size;
    const destSize = fs.statSync(dest).size;
    if (srcSize !== destSize) throw new Error("Copied file size does not match.");
    await prisma.backupConfig.upsert({
      where: { id: 1 },
      update: { lastOffsiteAt: now, lastOffsiteStatus: "OK", lastOffsiteMessage: `${name} copied to ${secondaryDir}` },
      create: { id: 1, lastOffsiteAt: now, lastOffsiteStatus: "OK", lastOffsiteMessage: `${name} copied to ${secondaryDir}` },
    });
    return { ok: true, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown copy error";
    const text = `Could not copy ${name} to ${secondaryDir}: ${message}`;
    try {
      await prisma.backupConfig.upsert({
        where: { id: 1 },
        update: { lastOffsiteAt: now, lastOffsiteStatus: "FAILED", lastOffsiteMessage: text },
        create: { id: 1, lastOffsiteAt: now, lastOffsiteStatus: "FAILED", lastOffsiteMessage: text },
      });
      await prisma.auditLog.create({
        data: {
          userId: userId ?? null,
          action: "BACKUP_OFFSITE_FAIL",
          entity: "Database",
          entityId: name,
          details: `${kind} second-copy failed: ${text}`,
        },
      });
    } catch {
      // Recording the warning is best effort.
    }
    return { ok: false, error: text };
  }
}

/**
 * Create daily-<timestamp>.db in the backups folder, rotate to the newest 10 daily files,
 * copy it to the configured second folder, and record the result in BackupConfig.
 */
export async function createDailyBackup(
  userId?: string | null,
  options: { dir?: string; now?: Date } = {},
): Promise<{
  backup: BackupInfo;
  removed: string[];
  offsiteOk: boolean | null;
  offsiteError: string | null;
}> {
  const dir = options.dir ?? BACKUP_DIR;
  const now = options.now ?? new Date();
  const todayBs = adToBs(nepalToday(now));
  const config = await getBackupConfig();
  let name = "";
  try {
    fs.mkdirSync(dir, { recursive: true });
    name = uniqueName(DAILY_BACKUP_PREFIX, backupTimestamp(now), dir);
    const dest = path.join(dir, name);
    await vacuumInto(dest);
    const stat = fs.statSync(dest);
    const removed = prunePrefixedBackups(DAILY_BACKUP_PREFIX, DAILY_BACKUP_KEEP, dir);
    await prisma.backupConfig.upsert({
      where: { id: 1 },
      update: {
        lastDailyDateBs: todayBs,
        lastDailyAt: now,
        lastDailyStatus: "OK",
        lastDailyMessage: `${name} saved (${stat.size} bytes)${removed.length ? `, removed ${removed.length} old daily backup(s)` : ""}`,
      },
      create: {
        id: 1,
        lastDailyDateBs: todayBs,
        lastDailyAt: now,
        lastDailyStatus: "OK",
        lastDailyMessage: `${name} saved (${stat.size} bytes)`,
      },
    });
    await prisma.auditLog.create({
      data: {
        userId: userId ?? null,
        action: "BACKUP_CREATE",
        entity: "Database",
        entityId: name,
        details: `Daily backup: ${name} (${stat.size} bytes)`,
      },
    });
    if (removed.length > 0) {
      await prisma.auditLog.create({
        data: {
          userId: userId ?? null,
          action: "BACKUP_ROTATE",
          entity: "Database",
          entityId: name,
          details: `Removed ${removed.length} old daily backup${removed.length === 1 ? "" : "s"}: ${removed.join(", ")}`,
        },
      });
    }
    let offsiteOk: boolean | null = null;
    let offsiteError: string | null = null;
    if (config.secondaryDir && dir === BACKUP_DIR) {
      const offsite = await mirrorToSecondary(name, dest, config.secondaryDir, "DAILY", userId);
      offsiteOk = offsite.ok;
      offsiteError = offsite.error;
      if (offsite.ok) {
        prunePrefixedBackups(DAILY_BACKUP_PREFIX, DAILY_BACKUP_KEEP, config.secondaryDir);
      }
    }
    return {
      backup: { name, sizeBytes: stat.size, createdAt: stat.mtime },
      removed,
      offsiteOk,
      offsiteError,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown backup error";
    await prisma.backupConfig.upsert({
      where: { id: 1 },
      update: {
        lastDailyDateBs: todayBs,
        lastDailyAt: now,
        lastDailyStatus: "FAILED",
        lastDailyMessage: message,
      },
      create: {
        id: 1,
        lastDailyDateBs: todayBs,
        lastDailyAt: now,
        lastDailyStatus: "FAILED",
        lastDailyMessage: message,
      },
    });
    await prisma.auditLog.create({
      data: {
        userId: userId ?? null,
        action: "BACKUP_DAILY_FAIL",
        entity: "Database",
        entityId: name || null,
        details: `Daily backup failed: ${message}`,
      },
    });
    throw new Error(`Daily backup failed: ${message}`);
  }
}

const globalForBackup = globalThis as unknown as {
  dailyBackupPromise?: Promise<void> | null;
};

/** Run one daily backup when today's daily backup has not run yet. Never throws. */
export async function ensureDailyBackup(
  userId?: string | null,
  options: { dir?: string } = {},
): Promise<void> {
  // Concurrent page loads share one run so two daily backups are not written together.
  if (globalForBackup.dailyBackupPromise) return globalForBackup.dailyBackupPromise;
  const run = (async () => {
    try {
      const config = await getBackupConfig();
      if (!config.dailyEnabled) return;
      const todayBs = adToBs(nepalToday());
      if (config.lastDailyDateBs === todayBs && config.lastDailyStatus === "OK") return;
      // A failed run earlier today is retried on the next page load.
      await createDailyBackup(userId, options);
    } catch {
      // Failure is saved in BackupConfig and shown on the dashboard and settings.
    } finally {
      globalForBackup.dailyBackupPromise = null;
    }
  })();
  globalForBackup.dailyBackupPromise = run;
  return run;
}

/** Warning lines for the dashboard and settings. Empty when everything is healthy. */
export async function getBackupWarnings(): Promise<string[]> {
  const config = await getBackupConfig();
  const warnings: string[] = [];
  const todayBs = adToBs(nepalToday());
  if (config.dailyEnabled) {
    if (config.lastDailyStatus === "FAILED") {
      warnings.push(`Daily backup failed: ${config.lastDailyMessage || "unknown error"}`);
    } else if (config.lastDailyDateBs !== todayBs) {
      if (config.lastDailyDateBs) {
        warnings.push(`No daily backup has run today (${todayBs} BS). It runs when the app is opened.`);
      }
    }
  }
  if (config.secondaryDir && config.lastOffsiteStatus === "FAILED") {
    warnings.push(`Second copy failed: ${config.lastOffsiteMessage || "could not copy to the second folder"}`);
  }
  return warnings;
}

/**
 * Delete the oldest automatic till-close backups beyond `keep`. Manual backups (parlour-*),
 * restore safety copies (pre-restore-*) and uploads (uploaded-*) are never removed.
 * Returns the file names that were removed.
 */
export function pruneAutoBackups(
  keep: number = AUTO_BACKUP_KEEP,
  dir: string = BACKUP_DIR,
): string[] {
  const keepCount = Math.max(1, Math.trunc(keep));
  if (!fs.existsSync(dir)) return [];
  const autoNames = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.startsWith(`${AUTO_BACKUP_PREFIX}-`) &&
        entry.name.endsWith(".db"),
    )
    .map((entry) => entry.name)
    // Fixed-width timestamps sort by name; newest first.
    .sort((a, b) => b.localeCompare(a));
  const removed: string[] = [];
  for (const name of autoNames.slice(keepCount)) {
    const full = path.join(dir, name);
    try {
      fs.unlinkSync(/*turbopackIgnore: true*/ full);
      removed.push(name);
    } catch {
      // Keep the file when it is locked (for example on Windows); the next close tries again.
    }
  }
  return removed;
}

/**
 * Automatic backup saved after a till is closed. Creates auto-close-<nepal timestamp>.db,
 * writes a BACKUP_CREATE audit row, then rotates older automatic backups (newest
 * AUTO_BACKUP_KEEP are kept) and writes BACKUP_ROTATE when files are removed.
 */
export async function createAutoBackup(
  userId?: string | null,
  options: { dir?: string; keep?: number; now?: Date } = {},
): Promise<{ backup: BackupInfo; removed: string[] }> {
  const dir = options.dir ?? BACKUP_DIR;
  fs.mkdirSync(dir, { recursive: true });
  const name = uniqueName(AUTO_BACKUP_PREFIX, backupTimestamp(options.now), dir);
  const dest = path.join(dir, name);
  await vacuumInto(dest);
  const stat = fs.statSync(dest);
  await prisma.auditLog.create({
    data: {
      userId: userId ?? null,
      action: "BACKUP_CREATE",
      entity: "Database",
      entityId: name,
      details: `Automatic backup at till close: ${name} (${stat.size} bytes)`,
    },
  });
  const removed = pruneAutoBackups(options.keep ?? AUTO_BACKUP_KEEP, dir);
  if (removed.length > 0) {
    await prisma.auditLog.create({
      data: {
        userId: userId ?? null,
        action: "BACKUP_ROTATE",
        entity: "Database",
        entityId: name,
        details: `Removed ${removed.length} old automatic backup${removed.length === 1 ? "" : "s"}: ${removed.join(", ")}`,
      },
    });
  }
  return { backup: { name, sizeBytes: stat.size, createdAt: stat.mtime }, removed };
}

/** Check that a file is a healthy SQLite database with the Parlour POS tables. */
export async function validateBackup(filePath: string): Promise<BackupCheck> {
  try {
    const fd = fs.openSync(filePath, "r");
    const header = Buffer.alloc(16);
    fs.readSync(fd, header, 0, 16, 0);
    fs.closeSync(fd);
    if (header.toString("utf8") !== SQLITE_HEADER) {
      return { ok: false, error: "This file is not a SQLite database." };
    }
  } catch {
    return { ok: false, error: "Could not read this file." };
  }

  const client = new PrismaClient({ datasourceUrl: sqliteUrl(filePath) });
  try {
    const integrity = await client.$queryRawUnsafe<Array<{ integrity_check: string }>>(
      "PRAGMA integrity_check;",
    );
    if (integrity[0]?.integrity_check !== "ok") {
      return { ok: false, error: "The backup failed the SQLite integrity check." };
    }
    const tables = await client.$queryRawUnsafe<Array<{ name: string }>>(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    );
    const names = new Set(tables.map((t) => t.name));
    const missing = REQUIRED_TABLES.filter((t) => !names.has(t));
    if (missing.length > 0) {
      return {
        ok: false,
        error: `Not a Parlour POS backup (missing tables: ${missing.slice(0, 3).join(", ")}).`,
      };
    }
    const [users, accounts, vouchers, sales] = await Promise.all([
      client.user.count(),
      client.account.count(),
      client.voucher.count(),
      client.sale.count(),
    ]);
    const dataIntegrity = await client.$transaction((tx) => collectDataIntegrityIssues(tx));
    if (!dataIntegrity.ok) {
      const count = dataIntegrity.issues.length;
      return {
        ok: false,
        error: `The backup failed the data integrity check with ${count} issue${count === 1 ? "" : "s"}: ${formatIntegrityIssues(dataIntegrity)}`,
      };
    }
    return { ok: true, counts: { users, accounts, vouchers, sales } };
  } catch {
    return { ok: false, error: "Could not open this file as a Parlour POS database." };
  } finally {
    await client.$disconnect();
    for (const suffix of ["-wal", "-shm"]) {
      const side = `${filePath}${suffix}`;
      if (fs.existsSync(/*turbopackIgnore: true*/ side)) {
        try {
          fs.unlinkSync(side);
        } catch {
          // ignore cleanup failures
        }
      }
    }
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Delete SQLite sidecar files (-wal, -shm, -journal). Windows can keep a handle open for a
 * short moment after Prisma disconnects, so retry for a few seconds before giving up.
 */
async function removeSidecars(sidecars: string[]): Promise<void> {
  for (let attempt = 0; attempt < 25; attempt += 1) {
    let busy = false;
    for (const side of sidecars) {
      if (!fs.existsSync(/*turbopackIgnore: true*/ side)) continue;
      try {
        fs.unlinkSync(/*turbopackIgnore: true*/ side);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === "EBUSY" || code === "EPERM") {
          busy = true;
          continue;
        }
        throw err;
      }
    }
    if (!busy) return;
    await sleep(100);
  }
  throw new Error("Could not release the database file. Close other tabs or apps using it and try again.");
}

/** Save an uploaded .db file into the backups folder and return its path. */
export function saveUploadedBackup(data: Uint8Array): string {
  if (data.length < 100) throw new Error("The uploaded file is empty or too small.");
  const header = Buffer.from(data.subarray(0, 16)).toString("utf8");
  if (header !== SQLITE_HEADER) throw new Error("Upload a SQLite .db backup file.");
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const name = uniqueName("uploaded", backupTimestamp());
  const dest = path.join(BACKUP_DIR, name);
  fs.writeFileSync(dest, data);
  return dest;
}

/**
 * Replace the live database with a backup file.
 * 1. Validate the backup. 2. Save a safety copy of the current database.
 * 3. Disconnect Prisma, remove WAL sidecar files, copy the backup into place.
 * 4. Reconnect, enable WAL again, and write a restore audit entry.
 * On failure the safety copy is put back.
 */
export async function restoreBackup(
  filePath: string,
): Promise<{ restoredFrom: string; safetyBackup: string }> {
  return runUnderMaintenance(() => restoreBackupExclusive(filePath));
}

async function restoreBackupExclusive(
  filePath: string,
): Promise<{ restoredFrom: string; safetyBackup: string }> {
  const check = await validateBackup(filePath);
  if (!check.ok) throw new Error(check.error);

  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const safetyName = uniqueName("pre-restore", backupTimestamp());
  const safetyPath = path.join(BACKUP_DIR, safetyName);
  await vacuumInto(safetyPath);

  const dbFile = resolveDbFile();
  const sidecars = ["-wal", "-shm", "-journal"].map((s) => `${dbFile}${s}`);

  // Flush the WAL into the main file, then close the single Prisma client before swapping files.
  try {
    await prisma.$queryRawUnsafe("PRAGMA wal_checkpoint(TRUNCATE);");
  } catch {
    // Checkpoint is best effort; disconnect below still closes the connection.
  }
  await prisma.$disconnect();
  try {
    await removeSidecars(sidecars);
    fs.copyFileSync(filePath, dbFile);
    await configureSqliteConnection(prisma);
    const admin = await prisma.user.findFirst({
      where: { role: "ADMIN", active: true },
      select: { id: true },
    });
    await prisma.auditLog.create({
      data: {
        userId: admin?.id ?? null,
        action: "BACKUP_RESTORE",
        entity: "Database",
        entityId: path.basename(filePath),
        details: `Database restored from ${path.basename(filePath)}. Safety copy kept as ${safetyName}.`,
      },
    });
  } catch (err) {
    try {
      await prisma.$disconnect();
      await removeSidecars(sidecars);
      fs.copyFileSync(safetyPath, dbFile);
      await configureSqliteConnection(prisma);
    } catch {
      // Keep the original restore error; the safety copy path is returned in the message below.
    }
    const detail = err instanceof Error ? ` (${err.message})` : "";
    throw new Error(`Restore failed. The previous database was kept.${detail}`);
  }

  return { restoredFrom: path.basename(filePath), safetyBackup: safetyName };
}
