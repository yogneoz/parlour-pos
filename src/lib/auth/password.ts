import bcrypt from "bcryptjs";

const ROUNDS = 10;

/** PINs are 4 to 8 digits. */
export function isValidPin(pin: string): boolean {
  return /^\d{4,8}$/.test(pin);
}

export async function hashPin(pin: string): Promise<string> {
  return bcrypt.hash(pin, ROUNDS);
}

export async function verifyPin(pin: string, hash: string): Promise<boolean> {
  return bcrypt.compare(pin, hash);
}

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_BYTES = 72; // bcrypt hashes at most 72 bytes

/** Passwords are 8 to 72 bytes and must contain at least one non-space character. */
export function isValidPassword(password: string): boolean {
  if (typeof password !== "string") return false;
  if (password.trim().length === 0) return false;
  if (password.length < PASSWORD_MIN_LENGTH) return false;
  return Buffer.byteLength(password, "utf8") <= PASSWORD_MAX_BYTES;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, ROUNDS);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}
