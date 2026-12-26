// Money helpers. All amounts are integer paisa. Never use floating point math.

/** Parse a user amount in rupees (e.g. "1,234.5") into integer paisa (123450). */
export function parseRupeesToPaisa(input: string | number): number {
  const raw = typeof input === "number" ? input.toFixed(2) : String(input);
  const cleaned = raw.replace(/[,\s]/g, "").trim();
  const m = /^(-)?(\d*)(?:\.(\d{0,2})\d*)?$/.exec(cleaned);
  if (!m || (m[2] === "" && (m[3] ?? "") === "")) {
    throw new Error(`Invalid amount: ${input}`);
  }
  const whole = Number(m[2] || "0");
  const frac = Number(((m[3] ?? "") + "00").slice(0, 2));
  const paisa = whole * 100 + frac;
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
  const abs = Math.abs(Math.trunc(paisa));
  const text = paisaToInput(abs);
  const prefix = paisa < 0 ? "-" : sign && paisa > 0 ? "+" : "";
  return `${prefix}${symbol ? "Rs. " : ""}${text}`;
}

/** Sum integer paisa safely. */
export function sumPaisa(values: number[]): number {
  return values.reduce((acc, v) => acc + Math.trunc(v), 0);
}

/** Percentage of an integer paisa amount, e.g. VAT 13% -> rounded to nearest paisa. */
export function percentOfPaisa(paisa: number, percent: number | string): number {
  // percent may be fractional; convert to basis points with integer math.
  const bp = Math.round(Number(percent) * 100);
  return Math.round((Math.trunc(paisa) * bp) / 10000);
}
