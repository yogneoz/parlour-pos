import { PrismaClient } from "@prisma/client";
import { trackDatabaseOperation } from "@/lib/maintenance";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  basePrisma?: PrismaClient;
  walReady?: Promise<void>;
};

const basePrisma =
  globalForPrisma.basePrisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

// Every query runs through the maintenance tracker. Query extensions keep the
// Prisma model methods usable in $transaction([...]) calls.
const extended = basePrisma.$extends({
  query: {
    $allOperations({ args, query }) {
      return trackDatabaseOperation(() => query(args));
    },
  },
});

const RAW_METHODS = new Set(["$queryRaw", "$executeRaw", "$queryRawUnsafe", "$executeRawUnsafe"]);

const tracked = new Proxy(extended, {
  get(target, prop, receiver) {
    if (prop === "$transaction") {
      const fn = target.$transaction.bind(target) as (...args: unknown[]) => Promise<unknown>;
      return (...args: unknown[]) => trackDatabaseOperation(() => fn(...args));
    }
    if (typeof prop === "string" && RAW_METHODS.has(prop)) {
      const fn = Reflect.get(target, prop, target) as (...args: unknown[]) => Promise<unknown>;
      return (...args: unknown[]) => trackDatabaseOperation(() => fn.apply(target, args));
    }
    if (prop === "$disconnect" || prop === "$connect" || prop === "$on") {
      const fn = Reflect.get(target, prop, target);
      return typeof fn === "function" ? fn.bind(target) : fn;
    }
    return Reflect.get(target, prop, receiver);
  },
}) as typeof extended;

export const prisma: PrismaClient = tracked as unknown as PrismaClient;

// Cache on globalThis in every environment. Next.js can evaluate this module in more
// than one server bundle; one client per process keeps SQLite connections (and the WAL
// sidecar files) under control, which restore needs when it swaps the database file.
globalForPrisma.basePrisma = basePrisma;
globalForPrisma.prisma = prisma;

/** Apply the per-connection and WAL SQLite settings. Call again after a reconnect. */
export async function configureSqliteConnection(client: PrismaClient = prisma): Promise<void> {
  await client.$queryRawUnsafe("PRAGMA journal_mode = WAL;");
  await client.$queryRawUnsafe("PRAGMA busy_timeout = 5000;");
  await client.$queryRawUnsafe("PRAGMA synchronous = NORMAL;");
  await client.$queryRawUnsafe("PRAGMA foreign_keys = ON;");
}

/**
 * Enable SQLite WAL mode and a busy timeout for safe concurrent LAN access.
 * WAL is persistent in the database file; this re-applies the settings on each process start.
 */
export async function ensureWal(client: PrismaClient = prisma): Promise<void> {
  if (!globalForPrisma.walReady) {
    globalForPrisma.walReady = configureSqliteConnection(client).catch((err) => {
      globalForPrisma.walReady = undefined;
      throw err;
    });
  }
  await globalForPrisma.walReady;
}
