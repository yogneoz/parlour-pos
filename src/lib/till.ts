// Till helpers: denomination counter, movement types, expected cash formula.
// All amounts are integer paisa. The same formula is used in the UI preview and on close.

export const DENOMINATIONS = [1000, 500, 100, 50, 20, 10, 5] as const;

export type DenomCount = { rupees: number; qty: number };

export type MovementType = "CASH_IN" | "CASH_OUT" | "CASH_SALE" | "DUE_COLLECTION" | "FEE_COLLECTION" | "REFUND";

/** +1 adds cash to the drawer, -1 removes cash from the drawer. */
export const MOVEMENT_SIGN: Record<MovementType, 1 | -1> = {
  CASH_IN: 1,
  CASH_SALE: 1,
  DUE_COLLECTION: 1,
  FEE_COLLECTION: 1,
  CASH_OUT: -1,
  REFUND: -1,
};

export const MOVEMENT_LABELS: Record<MovementType, string> = {
  CASH_IN: "Cash in",
  CASH_OUT: "Cash out",
  CASH_SALE: "Cash sale",
  DUE_COLLECTION: "Due collection",
  FEE_COLLECTION: "Academy fee",
  REFUND: "Cash refund",
};

export function denomTotalPaisa(counts: DenomCount[]): number {
  return counts.reduce((sum, d) => sum + d.rupees * 100 * d.qty, 0);
}

export function hasDenoms(counts: DenomCount[]): boolean {
  return counts.some((d) => d.qty > 0);
}

/** Read denom_<rupees> fields from a form. Missing fields count as 0. */
export function readDenomCounts(get: (name: string) => unknown): DenomCount[] {
  return DENOMINATIONS.map((rupees) => {
    const raw = String(get(`denom_${rupees}`) ?? "").trim();
    if (raw === "") return { rupees, qty: 0 };
    if (!/^\d+$/.test(raw)) {
      throw new Error(`Rs. ${rupees} note count must be a whole number.`);
    }
    const qty = Number(raw);
    if (qty > 1_000_000) throw new Error(`Rs. ${rupees} note count is too large.`);
    return { rupees, qty };
  });
}

/** Store only notes with a count above zero. */
export function serializeDenoms(counts: DenomCount[]): string | null {
  const used = counts.filter((d) => d.qty > 0);
  return used.length ? JSON.stringify(used) : null;
}

export function parseDenomsJson(json: string | null | undefined): DenomCount[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json) as DenomCount[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((d) => typeof d?.rupees === "number" && typeof d?.qty === "number");
  } catch {
    return [];
  }
}

/**
 * Expected cash in the drawer:
 * opening float + cash in + cash sales + due collections - cash out - refunds.
 */
export function expectedCashPaisa(
  openingFloatPaisa: number,
  movements: Array<{ type: string; amountPaisa: number }>,
): number {
  let total = openingFloatPaisa;
  for (const m of movements) {
    const sign = MOVEMENT_SIGN[m.type as MovementType];
    if (sign === undefined) {
      throw new Error(`Unknown till movement type: ${m.type}`);
    }
    total += sign * m.amountPaisa;
  }
  return total;
}
