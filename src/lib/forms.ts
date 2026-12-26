// Shared helpers for server actions and their forms. Pure functions, safe in browser and server.

import { parseRupeesToPaisa } from "@/lib/money";

export type ActionState = { error?: string };

export function textField(formData: FormData, key: string): string {
  return String(formData.get(key) ?? "").trim();
}

export function optionalField(formData: FormData, key: string, maxLength = 500): string | null {
  const value = textField(formData, key);
  if (!value) return null;
  if (value.length > maxLength) throw new Error(`Text is too long (max ${maxLength} characters).`);
  return value;
}

export function requiredField(
  formData: FormData,
  key: string,
  label: string,
  maxLength = 200,
): string {
  const value = textField(formData, key);
  if (!value) throw new Error(`${label} is required.`);
  if (value.length > maxLength) {
    throw new Error(`${label} must be at most ${maxLength} characters.`);
  }
  return value;
}

/** Trimmed text that may be empty; throws when it is too long. */
export function shortField(formData: FormData, key: string, label: string, maxLength: number): string {
  const value = textField(formData, key);
  if (value.length > maxLength) {
    throw new Error(`${label} must be at most ${maxLength} characters.`);
  }
  return value;
}

export function checkboxField(formData: FormData, key: string): boolean {
  return formData.get(key) === "on" || formData.get(key) === "true";
}

/** Read a rupee amount from a form and return integer paisa. Empty is allowed unless required. */
export function paisaField(
  formData: FormData,
  key: string,
  label: string,
  opts: { required?: boolean; nonNegative?: boolean } = {},
): number {
  const raw = textField(formData, key);
  if (!raw) {
    if (opts.required) throw new Error(`${label} is required.`);
    return 0;
  }
  let paisa: number;
  try {
    paisa = parseRupeesToPaisa(raw);
  } catch {
    throw new Error(`${label} is not a valid amount.`);
  }
  if (opts.nonNegative !== false && paisa < 0) {
    throw new Error(`${label} cannot be negative.`);
  }
  return paisa;
}
