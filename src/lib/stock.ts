// Stock adjustment types.

export const ADJUSTMENT_TYPE_LABELS = {
  WASTAGE: "Wastage",
  EXPIRED: "Expired / damaged",
  INTERNAL_USE: "Internal salon use",
  OTHER: "Other",
} as const;

export type AdjustmentType = keyof typeof ADJUSTMENT_TYPE_LABELS;

export const ADJUSTMENT_TYPES = Object.keys(ADJUSTMENT_TYPE_LABELS) as AdjustmentType[];

export function isAdjustmentType(value: string): value is AdjustmentType {
  return value in ADJUSTMENT_TYPE_LABELS;
}
