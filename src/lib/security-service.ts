// Admin security and shop profile service. Every function runs inside the caller's
// Prisma transaction and writes an audit entry. PINs are hashed before saving and
// are never written to the audit log.

import { audit, type Tx } from "@/lib/accounting/post";
import {
  hashPassword,
  hashPin,
  isValidPassword,
  isValidPin,
  verifyPassword,
  verifyPin,
} from "@/lib/auth/password";

export const USER_ROLES = ["ADMIN", "CASHIER"] as const;
export type UserRoleValue = (typeof USER_ROLES)[number];

const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{1,29}$/;
const PIN_RULE = "PIN must be 4 to 8 digits.";

function requiredText(value: string, label: string, maxLength: number): string {
  const text = value.trim();
  if (!text) throw new Error(`${label} is required.`);
  if (text.length > maxLength) {
    throw new Error(`${label} must be at most ${maxLength} characters.`);
  }
  return text;
}

function optionalText(value: string | null | undefined, label: string, maxLength: number): string {
  const text = (value ?? "").trim();
  if (text.length > maxLength) {
    throw new Error(`${label} must be at most ${maxLength} characters.`);
  }
  return text;
}

function checkedPin(value: string, label: string): string {
  const pin = value.trim();
  if (!isValidPin(pin)) throw new Error(label === "PIN" ? PIN_RULE : `${label} ${PIN_RULE.charAt(0).toLowerCase()}${PIN_RULE.slice(1)}`);
  return pin;
}

// ---------------------------------------------------------------------------
// Shop profile
// ---------------------------------------------------------------------------

export type ShopProfileInput = {
  name: string;
  address?: string | null;
  phone?: string | null;
  panNo?: string | null;
  vatNo?: string | null;
  vatEnabled?: boolean;
  vatRatePercent?: number;
  actorId: string;
};

export async function updateShopProfile(tx: Tx, input: ShopProfileInput) {
  const name = requiredText(input.name, "Shop name", 120);
  const address = optionalText(input.address, "Address", 200);
  const phone = optionalText(input.phone, "Phone", 30);
  const panNo = optionalText(input.panNo, "PAN No.", 30);
  const vatNo = optionalText(input.vatNo, "VAT No.", 30);

  const existing = await tx.companyProfile.findUnique({ where: { id: 1 } });
  const vatEnabled = input.vatEnabled ?? existing?.vatEnabled ?? false;
  const rawRate = input.vatRatePercent ?? existing?.vatRatePercent ?? 13;
  if (!Number.isInteger(rawRate) || rawRate < 0 || rawRate > 100) {
    throw new Error("VAT rate must be a whole number between 1 and 100.");
  }
  if (vatEnabled) {
    if (!vatNo) throw new Error("VAT No. is required when VAT billing is on.");
    if (rawRate < 1 || rawRate > 100) {
      throw new Error("VAT rate must be a whole number between 1 and 100.");
    }
  }

  const profile = await tx.companyProfile.upsert({
    where: { id: 1 },
    update: { name, address, phone, panNo, vatNo, vatEnabled, vatRatePercent: rawRate },
    create: { id: 1, name, address, phone, panNo, vatNo, vatEnabled, vatRatePercent: rawRate },
  });
  await audit(tx, {
    userId: input.actorId,
    action: "COMPANY_UPDATE",
    entity: "CompanyProfile",
    entityId: "1",
    details: `Shop profile updated: ${name}${vatEnabled ? `, VAT billing on at ${rawRate}%` : ", VAT billing off"}`,
  });
  return profile;
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

export type CreateUserInput = {
  username: string;
  name: string;
  role: string;
  pin: string;
  confirmPin: string;
  actorId: string;
};

export async function createUser(tx: Tx, input: CreateUserInput) {
  const username = input.username.trim().toLowerCase();
  if (!USERNAME_PATTERN.test(username)) {
    throw new Error(
      "Username must be 2 to 30 characters: lowercase letters, numbers, dot, dash or underscore.",
    );
  }
  const name = requiredText(input.name, "Name", 80);
  if (!USER_ROLES.includes(input.role as UserRoleValue)) {
    throw new Error("Choose a valid role.");
  }
  const pin = checkedPin(input.pin, "PIN");
  if (pin !== input.confirmPin.trim()) throw new Error("PIN and Confirm PIN do not match.");

  const existing = await tx.user.findUnique({ where: { username }, select: { id: true } });
  if (existing) throw new Error("That username is already in use.");

  const created = await tx.user.create({
    data: {
      username,
      name,
      role: input.role,
      pinHash: await hashPin(pin),
      active: true,
    },
    select: { id: true, username: true, name: true, role: true, active: true },
  });
  await audit(tx, {
    userId: input.actorId,
    action: "USER_CREATE",
    entity: "User",
    entityId: created.id,
    details: `${username} (${input.role})`,
  });
  return created;
}

export async function setUserActive(
  tx: Tx,
  input: { userId: string; active: boolean; actorId: string },
): Promise<string> {
  if (input.userId === input.actorId) {
    throw new Error(
      input.active ? "Your own account is already active." : "You cannot disable your own account.",
    );
  }
  const target = await tx.user.findUnique({
    where: { id: input.userId },
    select: { id: true, username: true, active: true },
  });
  if (!target) throw new Error("User not found.");
  if (target.active === input.active) {
    throw new Error(`This user is already ${input.active ? "active" : "disabled"}.`);
  }
  await tx.user.update({ where: { id: target.id }, data: { active: input.active } });
  await audit(tx, {
    userId: input.actorId,
    action: input.active ? "USER_ENABLE" : "USER_DISABLE",
    entity: "User",
    entityId: target.id,
    details: target.username,
  });
  return target.username;
}

// ---------------------------------------------------------------------------
// PINs
// ---------------------------------------------------------------------------

export async function changeOwnPin(
  tx: Tx,
  input: { userId: string; currentPin: string; newPin: string; confirmPin: string },
): Promise<string> {
  const user = await tx.user.findUnique({
    where: { id: input.userId },
    select: { id: true, username: true, pinHash: true },
  });
  if (!user) throw new Error("User not found.");

  const currentPin = input.currentPin.trim();
  if (!currentPin) throw new Error("Enter your current PIN.");
  if (!(await verifyPin(currentPin, user.pinHash))) {
    throw new Error("Current PIN is not correct.");
  }
  const newPin = checkedPin(input.newPin, "New PIN");
  if (newPin !== input.confirmPin.trim()) {
    throw new Error("New PIN and Confirm PIN do not match.");
  }
  if (await verifyPin(newPin, user.pinHash)) {
    throw new Error("New PIN must be different from the current PIN.");
  }

  await tx.user.update({ where: { id: user.id }, data: { pinHash: await hashPin(newPin) } });
  await audit(tx, {
    userId: user.id,
    action: "USER_PIN_CHANGE",
    entity: "User",
    entityId: user.id,
    details: `${user.username} changed own PIN`,
  });
  return user.username;
}

// ---------------------------------------------------------------------------
// Password (optional second sign-in method, confirmed with the current PIN)
// ---------------------------------------------------------------------------

export async function setOwnPassword(
  tx: Tx,
  input: { userId: string; currentPin: string; newPassword: string; confirmPassword: string },
): Promise<string> {
  const user = await tx.user.findUnique({
    where: { id: input.userId },
    select: { id: true, username: true, pinHash: true, passwordHash: true },
  });
  if (!user) throw new Error("User not found.");

  const currentPin = input.currentPin.trim();
  if (!currentPin) throw new Error("Enter your current PIN.");
  if (!(await verifyPin(currentPin, user.pinHash))) {
    throw new Error("Current PIN is not correct.");
  }
  if (!isValidPassword(input.newPassword)) {
    throw new Error("Password must be 8 to 72 characters and not only spaces.");
  }
  if (input.newPassword !== input.confirmPassword) {
    throw new Error("New password and Confirm password do not match.");
  }
  if (user.passwordHash && (await verifyPassword(input.newPassword, user.passwordHash))) {
    throw new Error("New password must be different from the current password.");
  }

  await tx.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(input.newPassword) },
  });
  await audit(tx, {
    userId: user.id,
    action: "USER_PASSWORD_CHANGE",
    entity: "User",
    entityId: user.id,
    details: `${user.username} ${user.passwordHash ? "changed" : "set"} own password`,
  });
  return user.username;
}

export async function resetUserPin(
  tx: Tx,
  input: { userId: string; pin: string; confirmPin: string; actorId: string },
): Promise<string> {
  if (input.userId === input.actorId) {
    throw new Error("Use Change my PIN to change your own PIN.");
  }
  const target = await tx.user.findUnique({
    where: { id: input.userId },
    select: { id: true, username: true },
  });
  if (!target) throw new Error("User not found.");

  const pin = checkedPin(input.pin, "New PIN");
  if (pin !== input.confirmPin.trim()) {
    throw new Error("New PIN and Confirm PIN do not match.");
  }

  await tx.user.update({ where: { id: target.id }, data: { pinHash: await hashPin(pin) } });
  await audit(tx, {
    userId: input.actorId,
    action: "USER_PIN_RESET",
    entity: "User",
    entityId: target.id,
    details: `PIN reset for ${target.username}`,
  });
  return target.username;
}
