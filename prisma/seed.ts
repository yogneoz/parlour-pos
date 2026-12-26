// Idempotent seed: company profile, default users, NFRS/NAS Chart of Accounts, WAL mode.

import { PrismaClient } from "@prisma/client";
import { COA_SEED } from "../src/lib/coa";
import { hashPin, isValidPin } from "../src/lib/auth/password";

const prisma = new PrismaClient();

async function main() {
  // WAL persists in the database file. Apply once here at creation time too.
  const mode = await prisma.$queryRawUnsafe<Array<{ journal_mode: string }>>(
    "PRAGMA journal_mode = WAL;",
  );
  console.log("Journal mode:", mode[0]?.journal_mode);

  // ---- Company profile ----
  const company = await prisma.companyProfile.upsert({
    where: { id: 1 },
    update: {},
    create: {
      id: 1,
      name: process.env.COMPANY_NAME ?? "Shree Beauty Parlour & Store",
      address: process.env.COMPANY_ADDRESS ?? "Kathmandu, Nepal",
      phone: process.env.COMPANY_PHONE ?? "",
      panNo: "",
      vatNo: "",
      vatEnabled: false,
      vatRatePercent: 13,
    },
  });
  console.log("Company:", company.name);

  // ---- Users ----
  const users = [
    {
      username: "admin",
      name: "Administrator",
      role: "ADMIN",
      pin: process.env.SEED_ADMIN_PIN ?? "1234",
    },
    {
      username: "cashier",
      name: "Cashier",
      role: "CASHIER",
      pin: process.env.SEED_CASHIER_PIN ?? "1111",
    },
  ];
  for (const u of users) {
    if (!isValidPin(u.pin)) {
      throw new Error(`Seed PIN for ${u.username} must be 4 to 8 digits.`);
    }
    const existing = await prisma.user.findUnique({ where: { username: u.username } });
    if (!existing) {
      await prisma.user.create({
        data: {
          username: u.username,
          name: u.name,
          role: u.role,
          pinHash: await hashPin(u.pin),
        },
      });
      console.log(`User created: ${u.username} (${u.role})`);
    } else {
      console.log(`User exists: ${u.username} (${u.role})`);
    }
  }

  // ---- Chart of Accounts ----
  // Pass 1: create or update every account without parents.
  const idByCode = new Map<string, string>();
  for (const acc of COA_SEED) {
    const row = await prisma.account.upsert({
      where: { code: acc.code },
      update: {
        name: acc.name,
        type: acc.type,
        classification: acc.classification,
        normalBalance: acc.normalBalance,
        isGroup: acc.isGroup ?? false,
        isSystem: true,
        isCash: acc.isCash ?? false,
        isTill: acc.isTill ?? false,
        isBank: acc.isBank ?? false,
        description: acc.description ?? null,
      },
      create: {
        code: acc.code,
        name: acc.name,
        type: acc.type,
        classification: acc.classification,
        normalBalance: acc.normalBalance,
        isGroup: acc.isGroup ?? false,
        isSystem: true,
        isCash: acc.isCash ?? false,
        isTill: acc.isTill ?? false,
        isBank: acc.isBank ?? false,
        description: acc.description ?? null,
      },
    });
    idByCode.set(acc.code, row.id);
  }
  // Pass 2: link parents.
  for (const acc of COA_SEED) {
    if (!acc.parentCode) continue;
    await prisma.account.update({
      where: { code: acc.code },
      data: { parentId: idByCode.get(acc.parentCode) ?? null },
    });
  }
  console.log(`Chart of Accounts: ${idByCode.size} accounts ready.`);

  // ---- Opening seed audit ----
  await prisma.auditLog.create({
    data: { action: "SEED", entity: "Database", details: "Seed run" },
  });
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
