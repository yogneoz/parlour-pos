// Quantity helpers. Stock and reorder quantities are stored as integer milli-units
// (quantity x 1000). No floating point in stock valuation or reorder checks.

/** Parse "2", "2.5", "0.125" into milli-units (2000, 2500, 125). Rejects more than 3 decimals. */
export function parseQtyToMilli(input: string | number): number {
  if (typeof input === "number" && !Number.isFinite(input)) {
    throw new Error(`Invalid quantity: ${input}`);
  }
  const raw = typeof input === "number" ? input.toFixed(3) : String(input);
  const cleaned = raw.replace(/[,\s]/g, "").trim();
  const m = /^(-)?(\d*)(?:\.(\d{1,3}))?$/.exec(cleaned);
  if (!m || (m[2] === "" && !m[3])) {
    throw new Error(`Invalid quantity: ${input}`);
  }
  const whole = BigInt(m[2] || "0");
  const frac = Number(((m[3] ?? "") + "000").slice(0, 3));
  const total = whole * BigInt(1000) + BigInt(frac);
  if (total > BigInt(2_147_483_647)) {
    throw new Error(`Quantity is too large: ${input}`);
  }
  const milli = Number(total);
  return m[1] ? -milli : milli;
}

/** Milli-units -> short text without trailing zeros, e.g. 2500 -> "2.5", 500000 -> "500". */
export function formatQtyFromMilli(milli: number): string {
  const neg = milli < 0;
  const abs = Math.abs(Math.trunc(milli));
  const whole = Math.floor(abs / 1000);
  const frac = String(abs % 1000).padStart(3, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}
