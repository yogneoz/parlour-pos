// Opening balances: customer dues, vendor payables and opening stock, posted once as a
// balanced OPENING voucher (prefix OPN). The other side goes to Owner's Capital (3000).

import { CODES } from "@/lib/coa";
import { BASE_UNIT_ERROR, isBaseUnit } from "@/lib/items";
import { dualDate, nepalToday, optionalDualDate } from "@/lib/dates";
import { formatNPR, MAX_PAISA } from "@/lib/money";
import { accountIdByCode, audit, postVoucher, type Tx } from "@/lib/accounting/post";
import { qtyValuePaisa } from "@/lib/accounting/inventory";
import { applyStockMovement } from "@/lib/stock-ledger";
import { createBatch } from "@/lib/batches";
import type { VoucherLineInput } from "@/lib/accounting/voucher";

export type OpeningBalanceInput = {
  customerDues: Array<{ customerId: string; amountPaisa: number }>;
  vendorPayables: Array<{ vendorId: string; amountPaisa: number }>;
  stockItems: Array<{
    itemId: string;
    qtyMilli: number;
    unitCostPaisa: number;
    batchNo?: string | null;
    expiryDate?: Date | null;
  }>;
  note?: string | null;
  adDate?: Date;
  userId: string;
};

export async function postOpeningBalances(tx: Tx, input: OpeningBalanceInput) {
  const { userId } = input;
  const customerDues = input.customerDues.filter((d) => d.amountPaisa > 0);
  const vendorPayables = input.vendorPayables.filter((d) => d.amountPaisa > 0);
  const stockItems = input.stockItems.filter((s) => s.qtyMilli > 0);
  if (customerDues.length === 0 && vendorPayables.length === 0 && stockItems.length === 0) {
    throw new Error("Enter at least one opening balance.");
  }

  const seenCustomers = new Set<string>();
  let duesTotal = 0;
  for (const d of customerDues) {
    if (!d.customerId) throw new Error("A customer due line is missing its customer.");
    if (seenCustomers.has(d.customerId)) throw new Error("A customer appears twice in opening dues.");
    seenCustomers.add(d.customerId);
    if (!Number.isInteger(d.amountPaisa) || d.amountPaisa <= 0 || d.amountPaisa > MAX_PAISA) {
      throw new Error("Each customer due must be an amount greater than zero.");
    }
    duesTotal += d.amountPaisa;
  }
  const seenVendors = new Set<string>();
  let payablesTotal = 0;
  for (const d of vendorPayables) {
    if (!d.vendorId) throw new Error("A vendor payable line is missing its vendor.");
    if (seenVendors.has(d.vendorId)) throw new Error("A vendor appears twice in opening payables.");
    seenVendors.add(d.vendorId);
    if (!Number.isInteger(d.amountPaisa) || d.amountPaisa <= 0 || d.amountPaisa > MAX_PAISA) {
      throw new Error("Each vendor payable must be an amount greater than zero.");
    }
    payablesTotal += d.amountPaisa;
  }

  const customerRows = customerDues.length
    ? await tx.customer.findMany({ where: { id: { in: customerDues.map((d) => d.customerId) } } })
    : [];
  const customerById = new Map(customerRows.map((c) => [c.id, c]));
  for (const d of customerDues) {
    const c = customerById.get(d.customerId);
    if (!c) throw new Error("An opening due customer no longer exists.");
    if (!c.active) throw new Error(`${c.name} is inactive.`);
  }
  const vendorRows = vendorPayables.length
    ? await tx.vendor.findMany({ where: { id: { in: vendorPayables.map((d) => d.vendorId) } } })
    : [];
  const vendorById = new Map(vendorRows.map((v) => [v.id, v]));
  for (const d of vendorPayables) {
    const v = vendorById.get(d.vendorId);
    if (!v) throw new Error("An opening payable vendor no longer exists.");
    if (!v.active) throw new Error(`${v.name} is inactive.`);
  }

  const itemRows = stockItems.length
    ? await tx.item.findMany({ where: { id: { in: stockItems.map((s) => s.itemId) } } })
    : [];
  const itemById = new Map(itemRows.map((i) => [i.id, i]));
  const seenItems = new Set<string>();
  let retailValue = 0;
  let consumablesValue = 0;
  const stockPrepared: Array<{
    item: (typeof itemRows)[number];
    qtyMilli: number;
    unitCostPaisa: number;
    valuePaisa: number;
    batchNo: string;
    expiryDate: Date | null;
  }> = [];
  for (const s of stockItems) {
    if (!s.itemId) throw new Error("An opening stock line is missing its item.");
    if (seenItems.has(s.itemId)) throw new Error("An item appears twice in opening stock.");
    seenItems.add(s.itemId);
    const item = itemById.get(s.itemId);
    if (!item) throw new Error("An opening stock item no longer exists.");
    if (item.kind !== "RETAIL_PRODUCT" && item.kind !== "SALON_CONSUMABLE") {
      throw new Error(`${item.name} is a service. Services do not keep stock.`);
    }
    if (item.kind === "SALON_CONSUMABLE" && !isBaseUnit(item.unit)) {
      throw new Error(`${item.name}: ${BASE_UNIT_ERROR}`);
    }
    if (!Number.isInteger(s.qtyMilli) || s.qtyMilli <= 0) {
      throw new Error(`Enter an opening quantity greater than zero for ${item.name}.`);
    }
    if (!Number.isInteger(s.unitCostPaisa) || s.unitCostPaisa <= 0) {
      throw new Error(`Enter an opening cost greater than zero for ${item.name}.`);
    }
    const batchNo = (s.batchNo ?? "").trim();
    if (batchNo.length > 60) {
      throw new Error(`Batch number for ${item.name} must be at most 60 characters.`);
    }
    if (s.expiryDate) {
      try {
        optionalDualDate(s.expiryDate, "Expiry date");
      } catch {
        throw new Error(`Enter a valid expiry date for ${item.name}.`);
      }
    }
    const valuePaisa = qtyValuePaisa(s.qtyMilli, s.unitCostPaisa);
    stockPrepared.push({
      item,
      qtyMilli: s.qtyMilli,
      unitCostPaisa: s.unitCostPaisa,
      valuePaisa,
      batchNo,
      expiryDate: s.expiryDate ?? null,
    });
    if (item.kind === "RETAIL_PRODUCT") retailValue += valuePaisa;
    else consumablesValue += valuePaisa;
  }
  const stockValue = retailValue + consumablesValue;
  const capitalCredit = duesTotal + stockValue - payablesTotal;
  if (
    duesTotal > MAX_PAISA ||
    payablesTotal > MAX_PAISA ||
    stockValue > MAX_PAISA ||
    Math.abs(capitalCredit) > MAX_PAISA
  ) {
    throw new Error("Opening balances are too large.");
  }

  const arId = await accountIdByCode(tx, CODES.RECEIVABLE);
  const apId = await accountIdByCode(tx, CODES.PAYABLE);
  const invRetailId = await accountIdByCode(tx, CODES.INVENTORY_RETAIL);
  const invConsumablesId = await accountIdByCode(tx, CODES.INVENTORY_CONSUMABLES);
  const capitalId = await accountIdByCode(tx, CODES.CAPITAL);

  const lines: VoucherLineInput[] = [];
  for (const d of customerDues) {
    lines.push({
      accountId: arId,
      debitPaisa: d.amountPaisa,
      creditPaisa: 0,
      partyType: "CUSTOMER",
      partyId: d.customerId,
    });
  }
  if (retailValue > 0) lines.push({ accountId: invRetailId, debitPaisa: retailValue, creditPaisa: 0 });
  if (consumablesValue > 0) {
    lines.push({ accountId: invConsumablesId, debitPaisa: consumablesValue, creditPaisa: 0 });
  }
  for (const d of vendorPayables) {
    lines.push({
      accountId: apId,
      debitPaisa: 0,
      creditPaisa: d.amountPaisa,
      partyType: "VENDOR",
      partyId: d.vendorId,
    });
  }
  if (capitalCredit > 0) {
    lines.push({ accountId: capitalId, debitPaisa: 0, creditPaisa: capitalCredit });
  } else if (capitalCredit < 0) {
    lines.push({ accountId: capitalId, debitPaisa: -capitalCredit, creditPaisa: 0 });
  }
  if (lines.length < 2) throw new Error("Enter at least one opening balance with a value.");

  const dual = dualDate(input.adDate ?? nepalToday());
  const voucher = await postVoucher(tx, {
    type: "OPENING",
    adDate: dual.adDate,
    narration: `Opening balances${input.note?.trim() ? ` - ${input.note.trim()}` : ""}`,
    createdById: userId,
    lines,
  });

  for (const s of stockPrepared) {
    const applied = await applyStockMovement(tx, {
      itemId: s.item.id,
      type: "OPENING",
      category: "RECEIVED",
      qtyMilli: s.qtyMilli,
      valuePaisa: s.valuePaisa,
      unitCostPaisa: s.unitCostPaisa,
      voucherId: voucher.id,
      adDate: voucher.adDate,
      note: `Opening stock - ${voucher.voucherNo} - ${s.item.name}`,
      sourceType: "OPENING_BALANCE",
      sourceId: voucher.id,
      userId,
    });
    if (s.batchNo || s.expiryDate) {
      await createBatch(tx, {
        itemId: s.item.id,
        batchNo: s.batchNo || null,
        expiryDate: s.expiryDate,
        qtyMilli: s.qtyMilli,
        note: `Opening stock - ${voucher.voucherNo}`,
        userId,
        stockMovementId: applied.movement.id,
      });
    }
  }

  await audit(tx, {
    userId,
    action: "OPENING_POST",
    entity: "Voucher",
    entityId: voucher.id,
    details: `${voucher.voucherNo}: customer dues ${formatNPR(duesTotal)}, vendor payables ${formatNPR(payablesTotal)}, opening stock ${formatNPR(stockValue)}, capital ${formatNPR(capitalCredit)}`,
  });

  return { voucher, duesTotal, payablesTotal, stockValue, capitalCredit };
}
