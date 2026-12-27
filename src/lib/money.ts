// Money helpers. All amounts are integer paisa. Never use floating point math.

/** Largest amount Prisma Int (32-bit signed) can store: Rs. 21,474,836.47. */
export const MAX_PAISA = 2_147_483_647;

/**
 * Parse a user amount in rupees (e.g. "1,234.5") into integer paisa (123450).
 * Rejects malformed input, more than 2 decimal places, and amounts above MAX_PAISA.
 */
export function parseRupeesToPaisa(input: string | number): number {
  if (typeof input === "number" && !Number.isFinite(input)) {
    throw new Error(`Invalid amount: ${input}`);
  }
  const raw = typeof input === "number" ? input.toFixed(2) : String(input);
  const cleaned = raw.replace(/[,\s]/g, "").trim();
  const m = /^(-)?(\d*)(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!m || (m[2] === "" && !m[3])) {
    throw new Error(`Invalid amount: ${input}`);
  }
  const whole = BigInt(m[2] || "0");
  const frac = Number(((m[3] ?? "") + "00").slice(0, 2));
  const total = whole * BigInt(100) + BigInt(frac);
  if (total > BigInt(MAX_PAISA)) {
    throw new Error(`Amount is too large: ${input}`);
  }
  const paisa = Number(total);
  return m[1] ? -paisa : paisa;
}

/** Integer paisa -> rupee decimal string without symbol, e.g. 10050 -> "100.50". */
export function paisaToRupeeString(paisa: number): string {
  const neg = paisa < 0;
  const abs = Math.abs(Math.trunc(paisa));
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  return `${neg ? "-" : ""}${whole}.${String(frac).padStart(2, "0")}`;
}

/** Integer paisa -> plain rupee string with thousands separators, for inputs and CSV. */
export function paisaToInput(paisa: number): string {
  const neg = paisa < 0;
  const abs = Math.abs(Math.trunc(paisa));
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}${grouped}.${String(frac).padStart(2, "0")}`;
}

/** Integer paisa -> "Rs. 1,234.50" (or "-Rs. 1,234.50"). */
export function formatNPR(paisa: number, opts: { symbol?: boolean; sign?: boolean } = {}): string {
  const { symbol = true, sign = false } = opts;
  const text = paisaToInput(Math.abs(Math.trunc(paisa)));
  const prefix = paisa < 0 ? "-" : sign && paisa > 0 ? "+" : "";
  return `${prefix}${symbol ? "Rs. " : ""}${text}`;
}

/** Sum integer paisa safely. */
export function sumPaisa(values: number[]): number {
  return values.reduce((acc, v) => acc + Math.trunc(v), 0);
}

/** Percentage of an integer paisa amount, e.g. VAT 13% -> rounded to nearest paisa. */
export function percentOfPaisa(paisa: number, percent: number | string): number {
  // percent may be fractional; convert it to basis points so the math stays in integers.
  const bp = Math.round(Number(percent) * 100);
  return Math.round((Math.trunc(paisa) * bp) / 10000);
}

/**
 * Integer percentage in basis points of a paisa amount, rounded half up.
 * 100% = 10000 bp, 13% = 1300 bp. Uses BigInt only.
 */
export function percentBpOfPaisa(paisa: number, bp: number): number {
  if (!Number.isInteger(paisa) || paisa < 0) throw new Error("Invalid amount.");
  if (!Number.isInteger(bp) || bp < 0) throw new Error("Invalid percentage.");
  const value = Number((BigInt(paisa) * BigInt(bp) + BigInt(5000)) / BigInt(10000));
  if (value > MAX_PAISA) throw new Error("Amount is too large.");
  return value;
}

/** Parse a percentage like "10" or "12.5" into basis points (1000, 1250). Max 100%. */
export function parsePercentToBp(input: string | number): number {
  const raw = typeof input === "number" ? String(input) : input;
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(raw.trim());
  if (!m) throw new Error("Enter a valid percentage with up to 2 decimals.");
  const whole = Number(m[1]);
  const frac = Number(((m[2] ?? "") + "00").slice(0, 2));
  const bp = whole * 100 + frac;
  if (bp > 10000) throw new Error("Percentage cannot be more than 100.");
  return bp;
}

/** Round-half-up share: amount * part / whole. Used to split discounts on partial returns. */
export function allocateProportional(amountPaisa: number, part: number, whole: number): number {
  if (!Number.isInteger(amountPaisa) || amountPaisa <= 0 || part <= 0 || whole <= 0) return 0;
  const value = Number(
    (BigInt(amountPaisa) * BigInt(part) * BigInt(2) + BigInt(whole)) / (BigInt(whole) * BigInt(2)),
  );
  return Math.min(amountPaisa, value);
}
