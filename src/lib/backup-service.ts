// SQLite backup and restore for the local database file.
// Backups are written with VACUUM INTO into the gitignored /backups folder.

import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";

export const BACKUP_DIR = path.join(process.cwd(), "backups");

/** File-name prefix for the automatic backups made when a till is closed. */
export const AUTO_BACKUP_PREFIX = "auto-close";
/** Number of automatic till-close backups to keep; older ones are removed. */
export const AUTO_BACKUP_KEEP = 10;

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
  return { name, sizeBytes: stat.size, createdAt: stat.mtime };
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
    await prisma.$queryRawUnsafe("PRAGMA journal_mode = WAL;");
    await prisma.$queryRawUnsafe("PRAGMA busy_timeout = 5000;");
    await prisma.$queryRawUnsafe("PRAGMA synchronous = NORMAL;");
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
      await prisma.$queryRawUnsafe("PRAGMA journal_mode = WAL;");
      await prisma.$queryRawUnsafe("PRAGMA busy_timeout = 5000;");
    } catch {
      // Keep the original restore error; the safety copy path is returned in the message below.
    }
    const detail = err instanceof Error ? ` (${err.message})` : "";
    throw new Error(`Restore failed. The previous database was kept.${detail}`);
  }

  return { restoredFrom: path.basename(filePath), safetyBackup: safetyName };
}
