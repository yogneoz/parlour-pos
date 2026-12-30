// CSV import for setup: customers, vendors and items. Each row is validated and
// created inside the caller's transaction. Existing rows are skipped, so a file can be
// imported again safely after fixing a bad row.

import { Prisma } from "@prisma/client";
import { parseCsvTable } from "@/lib/csv";
import { audit, type Tx } from "@/lib/accounting/post";
import { parseRupeesToPaisa } from "@/lib/money";
import { parseQtyToMilli } from "@/lib/quantity";
import { BASE_UNIT_ERROR, isBaseUnit, isItemKind, ITEM_KIND_LABELS, type ItemKind } from "@/lib/items";
import { findItemIdBySku, generateSku, normalizeSku } from "@/lib/sku";

const MAX_CSV_ROWS = 2000;

function checkSize(text: string): void {
  if (text.length > 500_000) throw new Error("CSV file is too large (max 500 KB).");
}

function limit(text: string, max: number, label: string): string {
  if (text.length > max) throw new Error(`${label} must be at most ${max} characters.`);
  return text;
}

function money(text: string, label: string): number {
  if (!text) return 0;
  let paisa: number;
  try {
    paisa = parseRupeesToPaisa(text);
  } catch {
    throw new Error(`${label} is not a valid amount.`);
  }
  if (paisa < 0) throw new Error(`${label} cannot be negative.`);
  return paisa;
}

function qty(text: string, label: string): number {
  if (!text) return 0;
  let value: number;
  try {
    value = parseQtyToMilli(text);
  } catch {
    throw new Error(`${label} is not a valid quantity.`);
  }
  if (value < 0) throw new Error(`${label} cannot be negative.`);
  return value;
}

export type ImportResult = { created: number; skipped: number };

export async function importCustomersCsv(
  tx: Tx,
  csvText: string,
  userId: string,
): Promise<ImportResult> {
  checkSize(csvText);
  const table = parseCsvTable(csvText);
  if (!table.headers.includes("name")) throw new Error("CSV needs a 'name' column.");
  if (table.rows.length === 0) throw new Error("CSV has no data rows.");
  if (table.rows.length > MAX_CSV_ROWS) throw new Error(`CSV has too many rows (max ${MAX_CSV_ROWS}).`);

  let created = 0;
  let skipped = 0;
  for (const { rowNumber, values } of table.rows) {
    try {
      const name = limit(values.name ?? "", 120, "Name");
      if (!name) throw new Error("Name is required.");
      const phone = limit(values.phone ?? "", 30, "Phone");
      const address = limit(values.address ?? "", 200, "Address");
      const creditLimitPaisa = money(values.creditlimit ?? "", "Credit limit");
      const notes = values.notes ? limit(values.notes, 500, "Notes") : null;
      const existing = await tx.customer.findFirst({ where: { name, phone } });
      if (existing) {
        skipped += 1;
        continue;
      }
      const row = await tx.customer.create({
        data: { name, phone, address, creditLimitPaisa, notes, active: true },
      });
      await audit(tx, {
        userId,
        action: "CUSTOMER_IMPORT",
        entity: "Customer",
        entityId: row.id,
        details: `${name} (CSV row ${rowNumber})`,
      });
      created += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Invalid row";
      throw new Error(`Customer CSV row ${rowNumber}: ${msg}`);
    }
  }
  return { created, skipped };
}

export async function importVendorsCsv(
  tx: Tx,
  csvText: string,
  userId: string,
): Promise<ImportResult> {
  checkSize(csvText);
  const table = parseCsvTable(csvText);
  if (!table.headers.includes("name")) throw new Error("CSV needs a 'name' column.");
  if (table.rows.length === 0) throw new Error("CSV has no data rows.");
  if (table.rows.length > MAX_CSV_ROWS) throw new Error(`CSV has too many rows (max ${MAX_CSV_ROWS}).`);

  let created = 0;
  let skipped = 0;
  for (const { rowNumber, values } of table.rows) {
    try {
      const name = limit(values.name ?? "", 120, "Name");
      if (!name) throw new Error("Name is required.");
      const contactPerson = limit(values.contactperson ?? "", 120, "Contact person");
      const phone = limit(values.phone ?? "", 30, "Phone");
      const address = limit(values.address ?? "", 200, "Address");
      const notes = values.notes ? limit(values.notes, 500, "Notes") : null;
      const existing = await tx.vendor.findFirst({ where: { name, phone } });
      if (existing) {
        skipped += 1;
        continue;
      }
      const row = await tx.vendor.create({
        data: { name, contactPerson, phone, address, notes, active: true },
      });
      await audit(tx, {
        userId,
        action: "VENDOR_IMPORT",
        entity: "Vendor",
        entityId: row.id,
        details: `${name} (CSV row ${rowNumber})`,
      });
      created += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Invalid row";
      throw new Error(`Vendor CSV row ${rowNumber}: ${msg}`);
    }
  }
  return { created, skipped };
}

function itemKindFromCsv(raw: string): ItemKind {
  const norm = raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
  const map: Record<string, ItemKind> = {
    service: "SERVICE",
    retailproduct: "RETAIL_PRODUCT",
    product: "RETAIL_PRODUCT",
    retail: "RETAIL_PRODUCT",
    salonconsumable: "SALON_CONSUMABLE",
    consumable: "SALON_CONSUMABLE",
  };
  const kind = map[norm];
  if (!kind || !isItemKind(kind)) {
    throw new Error(
      `Kind must be one of: ${Object.values(ITEM_KIND_LABELS).join(", ")}.`,
    );
  }
  return kind;
}

export async function importItemsCsv(
  tx: Tx,
  csvText: string,
  userId: string,
): Promise<ImportResult> {
  checkSize(csvText);
  const table = parseCsvTable(csvText);
  for (const col of ["kind", "name", "saleprice"]) {
    if (!table.headers.includes(col)) throw new Error(`CSV needs a '${col}' column.`);
  }
  if (table.rows.length === 0) throw new Error("CSV has no data rows.");
  if (table.rows.length > MAX_CSV_ROWS) throw new Error(`CSV has too many rows (max ${MAX_CSV_ROWS}).`);

  let created = 0;
  let skipped = 0;
  for (const { rowNumber, values } of table.rows) {
    try {
      const kind = itemKindFromCsv(values.kind ?? "");
      const name = limit(values.name ?? "", 120, "Name");
      if (!name) throw new Error("Name is required.");
      let unit = limit(values.unit || (kind === "SERVICE" ? "service" : "pcs"), 20, "Unit").trim();
      if (kind === "SALON_CONSUMABLE") {
        unit = unit.toLowerCase();
        if (!isBaseUnit(unit)) throw new Error(BASE_UNIT_ERROR);
      }
      const salePricePaisa = money(values.saleprice ?? "", "Sale price");
      const purchasePricePaisa = money(values.purchaseprice ?? "", "Purchase cost");
      const rawSku = values.sku ? limit(values.sku, 60, "SKU") : "";
      const skuInput = normalizeSku(rawSku);
      const barcode = values.barcode ? limit(values.barcode, 60, "Barcode") : null;
      const reorderLevelMilli = qty(values.reorderlevel ?? "", "Reorder level");
      const notes = values.notes ? limit(values.notes, 500, "Notes") : null;
      if (skuInput) {
        const dupeId = await findItemIdBySku(tx, skuInput);
        if (dupeId) {
          skipped += 1;
          continue;
        }
      }
      if (barcode) {
        const dupe = await tx.item.findUnique({ where: { barcode } });
        if (dupe) {
          skipped += 1;
          continue;
        }
      }
      const sku = skuInput ?? (await generateSku(tx, kind));
      const row = await tx.item.create({
        data: {
          kind,
          name,
          unit,
          salePricePaisa,
          purchasePricePaisa,
          sku,
          barcode,
          reorderLevelMilli,
          notes,
          active: true,
        },
      });
      await audit(tx, {
        userId,
        action: "ITEM_IMPORT",
        entity: "Item",
        entityId: row.id,
        details: `${kind} ${name} (${sku}, CSV row ${rowNumber})`,
      });
      created += 1;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        throw new Error(`Item CSV row ${rowNumber}: SKU or barcode is already used.`);
      }
      const msg = err instanceof Error ? err.message : "Invalid row";
      throw new Error(`Item CSV row ${rowNumber}: ${msg}`);
    }
  }
  return { created, skipped };
}
