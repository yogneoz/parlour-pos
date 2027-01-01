// Database maintenance gate for safe backup restore.
// While a restore runs, a lock file blocks new requests and new Prisma operations.
// Existing operations are tracked so restore can wait for them to finish before it
// disconnects the client and swaps the SQLite file.

import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

const LOCK_FILE = path.join(process.cwd(), "backups", ".maintenance.lock");
const STALE_LOCK_MS = 30 * 60 * 1000;
// A lock file that cannot be parsed yet is still being written for a few milliseconds.
const UNREADABLE_LOCK_GRACE_MS = 5_000;

type MaintenanceState = {
  activeOperations: number;
  idleWaiters: Set<() => void>;
  bypass: AsyncLocalStorage<boolean>;
};

// Next.js can load this module in more than one server bundle. Keep the state on
// globalThis so proxy, pages and backup routes share one counter, bypass and waiters.
const globalForMaintenance = globalThis as unknown as { maintenanceState?: MaintenanceState };
const state: MaintenanceState = globalForMaintenance.maintenanceState ?? {
  activeOperations: 0,
  idleWaiters: new Set<() => void>(),
  bypass: new AsyncLocalStorage<boolean>(),
};
globalForMaintenance.maintenanceState = state;

export class MaintenanceError extends Error {
  statusCode = 503;
  constructor(message = "Database restore is in progress. Try again in a moment.") {
    super(message);
    this.name = "MaintenanceError";
  }
}

type LockInfo = { pid: number; startedAt: number; token: string };

function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readLock(): LockInfo | null {
  try {
    return JSON.parse(fs.readFileSync(LOCK_FILE, "utf8")) as LockInfo;
  } catch {
    return null;
  }
}

function lockStatus(): "missing" | "active" | "stale" {
  let mtimeMs: number;
  try {
    mtimeMs = fs.statSync(/*turbopackIgnore: true*/ LOCK_FILE).mtimeMs;
  } catch {
    return "missing";
  }
  const info = readLock();
  if (!info) {
    // A lock file that is still being written is not stale.
    return Date.now() - mtimeMs > UNREADABLE_LOCK_GRACE_MS ? "stale" : "active";
  }
  const stale =
    !processAlive(info.pid) ||
    !Number.isFinite(info.startedAt) ||
    Date.now() - info.startedAt > STALE_LOCK_MS;
  return stale ? "stale" : "active";
}

/** True while a restore holds the maintenance lock. Removes stale locks from crashed runs. */
export function isMaintenanceActive(): boolean {
  const status = lockStatus();
  if (status === "missing") return false;
  if (status === "active") return true;
  try {
    fs.unlinkSync(/*turbopackIgnore: true*/ LOCK_FILE);
    return false;
  } catch {
    // Another process may have released or replaced the lock.
    return fs.existsSync(/*turbopackIgnore: true*/ LOCK_FILE);
  }
}

function acquireLock(): () => void {
  fs.mkdirSync(path.dirname(LOCK_FILE), { recursive: true });
  const info: LockInfo = { pid: process.pid, startedAt: Date.now(), token: randomUUID() };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.writeFileSync(/*turbopackIgnore: true*/ LOCK_FILE, JSON.stringify(info), { flag: "wx" });
      return () => {
        try {
          const current = readLock();
          if (current?.token === info.token) {
            fs.unlinkSync(/*turbopackIgnore: true*/ LOCK_FILE);
          }
        } catch {
          // The lock is already gone.
        }
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      if (isMaintenanceActive()) {
        throw new MaintenanceError("Database maintenance is already in progress.");
      }
    }
  }
  throw new MaintenanceError("Database maintenance is already in progress.");
}

function notifyIdle() {
  if (state.activeOperations !== 0) return;
  for (const waiter of state.idleWaiters) waiter();
  state.idleWaiters.clear();
}

/** Track one Prisma operation or transaction; bypasses tracking inside restore. */
export async function trackDatabaseOperation<T>(fn: () => Promise<T> | PromiseLike<T>): Promise<T> {
  if (state.bypass.getStore()) {
    return await fn();
  }
  if (isMaintenanceActive()) {
    throw new MaintenanceError();
  }
  state.activeOperations += 1;
  try {
    return await fn();
  } finally {
    state.activeOperations -= 1;
    notifyIdle();
  }
}

/** Wait until all operations that started before the maintenance lock have finished. */
export async function waitForDatabaseIdle(timeoutMs = 15_000): Promise<void> {
  if (state.activeOperations === 0) return;
  const deadline = Date.now() + timeoutMs;
  while (state.activeOperations > 0) {
    const left = deadline - Date.now();
    if (left <= 0) {
      throw new MaintenanceError("The database is busy. Close other tabs and try the restore again.");
    }
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        state.idleWaiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, Math.min(left, 250));
      state.idleWaiters.add(done);
    });
  }
}

/**
 * Run a restore exclusively: lock out new requests and operations, wait for active
 * database work to drain, then run the restore with the maintenance bypass.
 */
export async function runUnderMaintenance<T>(fn: () => Promise<T>): Promise<T> {
  const release = acquireLock();
  try {
    await waitForDatabaseIdle();
    return await state.bypass.run(true, fn);
  } finally {
    release();
  }
}
