// Inventory valuation helpers. Quantities are integer milli-units (qty x 1000),
// costs are integer paisa per whole unit. Weighted average cost (NAS 02) is kept
// with integer/BigInt math so no floating point ever touches stock values.

import { MAX_PAISA } from "@/lib/money";

const THOUSAND = BigInt(1000);
const INT32_MAX = BigInt(2_147_483_647);

/** Round half up for non-negative big integers: numerator / denominator. */
function divRound(numerator: bigint, denominator: bigint): bigint {
  return (numerator * BigInt(2) + denominator) / (denominator * BigInt(2));
}

/** Value in paisa of a quantity (milli-units) at a cost per whole unit. */
export function qtyValuePaisa(qtyMilli: number, unitCostPaisa: number): number {
  if (!Number.isInteger(qtyMilli) || qtyMilli < 0) throw new Error("Invalid quantity.");
  if (!Number.isInteger(unitCostPaisa) || unitCostPaisa < 0) throw new Error("Invalid cost.");
  const value = Number(divRound(BigInt(qtyMilli) * BigInt(unitCostPaisa), THOUSAND));
  if (value > MAX_PAISA) throw new Error("Stock value is too large.");
  return value;
}

/**
 * Average cost per whole unit for a stock value and quantity (round half up).
 * Used when a purchase reversal restates the average cost of the remaining stock.
 */
export function averageCostFromValue(valuePaisa: number, qtyMilli: number): number {
  if (!Number.isInteger(qtyMilli) || qtyMilli <= 0) {
    throw new Error("Quantity must be greater than zero.");
  }
  if (!Number.isInteger(valuePaisa) || valuePaisa < 0) throw new Error("Invalid stock value.");
  const avg = Number(divRound(BigInt(valuePaisa) * THOUSAND, BigInt(qtyMilli)));
  if (avg > MAX_PAISA) throw new Error("Average cost is too large.");
  return avg;
}

/**
 * New stock quantity and weighted average cost after a purchase.
 * newAvg = (old stock value + purchase value) / (old qty + purchased qty)
 */
export function nextWeightedAverage(input: {
  stockQtyMilli: number;
  avgCostPaisa: number;
  inQtyMilli: number;
  inValuePaisa: number;
}): { stockQtyMilli: number; avgCostPaisa: number } {
  const { stockQtyMilli, avgCostPaisa, inQtyMilli, inValuePaisa } = input;
  if (!Number.isInteger(inQtyMilli) || inQtyMilli <= 0) throw new Error("Purchase quantity must be greater than zero.");
  if (!Number.isInteger(inValuePaisa) || inValuePaisa < 0) throw new Error("Invalid purchase value.");
  if (stockQtyMilli < 0 || avgCostPaisa < 0) throw new Error("Invalid stock on hand.");

  const oldValue = BigInt(qtyValuePaisa(stockQtyMilli, avgCostPaisa));
  const totalValue = oldValue + BigInt(inValuePaisa);
  const newQty = BigInt(stockQtyMilli) + BigInt(inQtyMilli);
  if (newQty > INT32_MAX) throw new Error("Stock quantity is too large for one item.");
  const newAvg = Number(divRound(totalValue * THOUSAND, newQty));
  if (newAvg > MAX_PAISA) throw new Error("Average cost is too large.");
  return { stockQtyMilli: Number(newQty), avgCostPaisa: newAvg };
}
