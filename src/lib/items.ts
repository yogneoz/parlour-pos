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

/** Only products and consumables keep stock. Services never deduct stock. */
export function tracksStock(kind: string): boolean {
  return kind === "RETAIL_PRODUCT" || kind === "SALON_CONSUMABLE";
}
