import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  walReady?: Promise<void>;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

// Cache on globalThis in every environment. Next.js can evaluate this module in more
// than one server bundle; one client per process keeps SQLite connections (and the WAL
// sidecar files) under control, which restore needs when it swaps the database file.
globalForPrisma.prisma = prisma;

/**
 * Enable SQLite WAL mode and a busy timeout for safe concurrent LAN access.
 * WAL is persistent in the database file; this re-applies the settings on each process start.
 */
export async function ensureWal(client: PrismaClient = prisma): Promise<void> {
  if (!globalForPrisma.walReady) {
    globalForPrisma.walReady = (async () => {
      await client.$queryRawUnsafe("PRAGMA journal_mode = WAL;");
      await client.$queryRawUnsafe("PRAGMA busy_timeout = 5000;");
      await client.$queryRawUnsafe("PRAGMA synchronous = NORMAL;");
      await client.$queryRawUnsafe("PRAGMA foreign_keys = ON;");
    })().catch((err) => {
      globalForPrisma.walReady = undefined;
      throw err;
    });
  }
  await globalForPrisma.walReady;
}
