// Item master helpers.

export const ITEM_KIND_LABELS = {
  SERVICE: "Service",
  RETAIL_PRODUCT: "Retail Product",
  SALON_CONSUMABLE: "Salon Consumable",
} as const;

export type ItemKind = keyof typeof ITEM_KIND_LABELS;

export const ITEM_KINDS = Object.keys(ITEM_KIND_LABELS) as ItemKind[];

export function isItemKind(value: string): value is ItemKind {
  return value in ITEM_KIND_LABELS;
}

/** Only products and consumables keep stock. Services do not keep stock of their own. */
export function tracksStock(kind: string): boolean {
  return kind === "RETAIL_PRODUCT" || kind === "SALON_CONSUMABLE";
}

/** Base measurement units allowed for salon consumables. */
export const BASE_UNITS = ["ml", "g", "pcs"] as const;
export type BaseUnit = (typeof BASE_UNITS)[number];

export const BASE_UNIT_LABELS: Record<BaseUnit, string> = {
  ml: "ml (millilitre)",
  g: "g (gram)",
  pcs: "pcs (piece)",
};

export const BASE_UNIT_ERROR = "Salon consumables must use a base unit: ml, g or pcs.";

/** True when the unit is one of the allowed base units (case-insensitive). */
export function isBaseUnit(unit: string): boolean {
  return (BASE_UNITS as readonly string[]).includes(unit.trim().toLowerCase());
}
