// Purchases (with weighted average cost), vendor payments and stock adjustments.
// Every function runs inside the caller's Prisma transaction.

import { CODES } from "@/lib/coa";
import { dualDate, nepalToday, optionalDualDate, parseAdDate } from "@/lib/dates";
import { MAX_PAISA, formatNPR } from "@/lib/money";
import { formatQtyFromMilli } from "@/lib/quantity";
import { accountIdByCode, audit, postVoucher, type Tx } from "@/lib/accounting/post";
import { partyBalancePaisa } from "@/lib/accounting/parties";
import { qtyValuePaisa } from "@/lib/accounting/inventory";
import { applyStockMovement, stockOutValuePaisa, stockStateOf } from "@/lib/stock-ledger";
import type { VoucherLineInput } from "@/lib/accounting/voucher";
import { ADJUSTMENT_TYPE_LABELS, isAdjustmentType } from "@/lib/stock";
import { BASE_UNIT_ERROR, isBaseUnit } from "@/lib/items";
import { vatForTaxable } from "@/lib/tax";
import { consumeBatchExact, consumeBatchesFifo, createBatch } from "@/lib/batches";
import { creditDueDate } from "@/lib/credit";
import { assertRegularBankForDirectPayment } from "@/lib/bank-account-guards";

async function requireOpenTill(tx: Tx) {
  const session = await tx.tillSession.findFirst({ where: { status: "OPEN" } });
  if (!session) throw new Error("Open the till first for a cash transaction.");
  return session;
}

async function requireActiveBank(tx: Tx, bankAccountId: string | null | undefined) {
  if (!bankAccountId) throw new Error("Choose a bank account.");
  const bank = await tx.bankAccount.findUnique({
    where: { id: bankAccountId },
    include: { account: { select: { active: true } } },
  });
  if (!bank || !bank.active || !bank.account.active) {
    throw new Error("Choose an active bank account.");
  }
  assertRegularBankForDirectPayment(bank);
  return bank;
}

// ---------------------------------------------------------------------------
// Purchase entry
// ---------------------------------------------------------------------------

export type PurchaseInput = {
  vendorId: string;
  supplierBillNo?: string | null;
  adDate?: Date;
  paymentMode: "CREDIT" | "CASH" | "BANK";
  bankAccountId?: string | null;
  lines: Array<{
    itemId: string;
    qtyMilli: number;
    unitCostPaisa: number;
    batchNo?: string | null;
    expiryDate?: string | Date | null;
  }>;
  notes?: string | null;
  userId: string;
};

export async function createPurchase(tx: Tx, input: PurchaseInput) {
  const { vendorId, paymentMode, bankAccountId = null, userId } = input;
  const dual = dualDate(input.adDate ?? nepalToday());

  const vendor = await tx.vendor.findUnique({ where: { id: vendorId } });
  if (!vendor) throw new Error("Vendor not found.");
  if (!vendor.active) throw new Error(`${vendor.name} is inactive.`);

  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new Error("Add at least one purchase line.");
  }
  if (!["CREDIT", "CASH", "BANK"].includes(paymentMode)) {
    throw new Error("Choose Credit, Cash or Bank as the payment mode.");
  }

  // Load and validate lines.
  const itemIds = [...new Set(input.lines.map((l) => l.itemId))];
  const itemRows = await tx.item.findMany({ where: { id: { in: itemIds } } });
  const itemById = new Map(itemRows.map((i) => [i.id, i]));

  const prepared: Array<{
    item: (typeof itemRows)[number];
    qtyMilli: number;
    unitCostPaisa: number;
    lineTotalPaisa: number;
    batchNo: string | null;
    expiryDate: Date | null;
    expiryBsDate: string | null;
    purchaseLineId?: string;
  }> = [];
  let totalPaisa = 0;

  for (const line of input.lines) {
    const item = itemById.get(line.itemId);
    if (!item) throw new Error("A purchase line refers to an item that no longer exists.");
    if (item.kind !== "RETAIL_PRODUCT" && item.kind !== "SALON_CONSUMABLE") {
      throw new Error(`${item.name} is a service. Only products and salon consumables are purchased into stock.`);
    }
    if (item.kind === "SALON_CONSUMABLE" && !isBaseUnit(item.unit)) {
      throw new Error(`${item.name}: ${BASE_UNIT_ERROR}`);
    }
    if (!Number.isInteger(line.qtyMilli) || line.qtyMilli <= 0) {
      throw new Error(`Enter a quantity greater than zero for ${item.name}.`);
    }
    if (!Number.isInteger(line.unitCostPaisa) || line.unitCostPaisa < 0) {
      throw new Error(`Enter a valid unit cost for ${item.name}.`);
    }
    const lineTotalPaisa = qtyValuePaisa(line.qtyMilli, line.unitCostPaisa);
    const batchNo = (line.batchNo ?? "").trim() || null;
    if (batchNo && batchNo.length > 60) throw new Error("Batch number must be at most 60 characters.");
    let expiryDate: Date | null = null;
    if (line.expiryDate instanceof Date) {
      if (Number.isNaN(line.expiryDate.getTime())) throw new Error(`Enter a valid expiry date for ${item.name}.`);
      expiryDate = line.expiryDate;
    } else if (line.expiryDate && String(line.expiryDate).trim()) {
      expiryDate = parseAdDate(String(line.expiryDate).trim());
    }
    const expiry = optionalDualDate(expiryDate, `${item.name} expiry date`);
    if (item.requireBatchExpiry && (!batchNo || !expiry.adDate)) {
      throw new Error(
        `${item.name} requires a batch number and expiry date on every purchase line.`,
      );
    }
    prepared.push({
      item,
      qtyMilli: line.qtyMilli,
      unitCostPaisa: line.unitCostPaisa,
      lineTotalPaisa,
      batchNo,
      expiryDate: expiry.adDate,
      expiryBsDate: expiry.bsDate,
    });
    totalPaisa += lineTotalPaisa;
  }
  if (totalPaisa <= 0) throw new Error("Purchase total must be greater than zero.");
  if (totalPaisa > MAX_PAISA) throw new Error("Purchase total is too large.");

  const company = await tx.companyProfile.findUnique({ where: { id: 1 } });
  const vat = vatForTaxable(company, totalPaisa);
  const vatPaisa = vat.vatPaisa;
  const grandTotalPaisa = totalPaisa + vatPaisa;
  if (grandTotalPaisa > MAX_PAISA) throw new Error("Purchase total is too large.");

  // Counterpart accounts.
  const invRetailId = await accountIdByCode(tx, CODES.INVENTORY_RETAIL);
  const invConsumablesId = await accountIdByCode(tx, CODES.INVENTORY_CONSUMABLES);
  const tillId = await accountIdByCode(tx, CODES.CASH_TILL);
  const apId = await accountIdByCode(tx, CODES.PAYABLE);
  const vatId = vatPaisa > 0 ? await accountIdByCode(tx, CODES.TAX_PAYABLE) : null;

  let creditAccountId: string;
  let sessionId: string | null = null;
  let bankId: string | null = null;
  if (paymentMode === "CREDIT") {
    creditAccountId = apId;
  } else if (paymentMode === "CASH") {
    const session = await requireOpenTill(tx);
    sessionId = session.id;
    creditAccountId = tillId;
  } else {
    const bank = await requireActiveBank(tx, bankAccountId);
    bankId = bank.id;
    creditAccountId = bank.accountId;
  }

  const debitByAccount = new Map<string, number>();
  for (const p of prepared) {
    const acc = p.item.kind === "RETAIL_PRODUCT" ? invRetailId : invConsumablesId;
    debitByAccount.set(acc, (debitByAccount.get(acc) ?? 0) + p.lineTotalPaisa);
  }

  const lines: VoucherLineInput[] = [];
  for (const [accountId, amount] of debitByAccount) {
    lines.push({ accountId, debitPaisa: amount, creditPaisa: 0 });
  }
  if (vatPaisa > 0 && vatId) {
    lines.push({ accountId: vatId, debitPaisa: vatPaisa, creditPaisa: 0 });
  }
  lines.push({
    accountId: creditAccountId,
    debitPaisa: 0,
    creditPaisa: grandTotalPaisa,
    ...(paymentMode === "CREDIT" ? { partyType: "VENDOR" as const, partyId: vendor.id } : {}),
  });

  const voucher = await postVoucher(tx, {
    type: "PURCHASE",
    adDate: dual.adDate,
    narration: `Purchase${input.supplierBillNo ? ` bill ${input.supplierBillNo}` : ""} - ${vendor.name}`,
    createdById: userId,
    lines,
  });

  const purchaseDue =
    paymentMode === "CREDIT" ? creditDueDate(dual.adDate, vendor.creditDays) : null;
  const purchase = await tx.purchase.create({
    data: {
      purchaseNo: voucher.voucherNo,
      supplierBillNo: input.supplierBillNo || null,
      vendorId: vendor.id,
      adDate: dual.adDate,
      bsDate: dual.bsDate,
      bsFiscalYear: dual.bsFiscalYear,
      dueDate: purchaseDue?.dueDate ?? null,
      dueBsDate: purchaseDue?.dueBsDate ?? null,
      totalPaisa: grandTotalPaisa,
      vatPaisa,
      vatRatePercent: vat.ratePercent,
      paymentMode,
      bankAccountId: paymentMode === "BANK" ? bankId : null,
      voucherId: voucher.id,
      notes: input.notes || null,
      createdById: userId,
    },
  });
  for (const p of prepared) {
    const line = await tx.purchaseLine.create({
      data: {
        purchaseId: purchase.id,
        itemId: p.item.id,
        itemName: p.item.name,
        kind: p.item.kind,
        unit: p.item.unit,
        qtyMilli: p.qtyMilli,
        unitCostPaisa: p.unitCostPaisa,
        lineTotalPaisa: p.lineTotalPaisa,
        batchNo: p.batchNo,
        expiryDate: p.expiryDate,
        expiryBsDate: p.expiryBsDate,
      },
    });
    p.purchaseLineId = line.id;
  }

  // Update stock, book value and weighted average cost line by line through the stock ledger.
  for (const p of prepared) {
    const applied = await applyStockMovement(tx, {
      itemId: p.item.id,
      type: "PURCHASE",
      category: "RECEIVED",
      qtyMilli: p.qtyMilli,
      valuePaisa: p.lineTotalPaisa,
      unitCostPaisa: p.unitCostPaisa,
      voucherId: voucher.id,
      adDate: voucher.adDate,
      note: `Purchase ${voucher.voucherNo} - ${p.item.name}`,
      sourceType: "PURCHASE",
      sourceId: purchase.id,
      userId,
    });
    if (p.batchNo || p.expiryDate) {
      const batch = await createBatch(tx, {
        itemId: p.item.id,
        batchNo: p.batchNo,
        expiryDate: p.expiryDate,
        qtyMilli: p.qtyMilli,
        note: `Purchase ${voucher.voucherNo}`,
        userId,
        stockMovementId: applied.movement.id,
      });
      if (batch && p.purchaseLineId) {
        await tx.purchaseLine.update({
          where: { id: p.purchaseLineId },
          data: { batchId: batch.id },
        });
      }
    }
  }
  const purchaseWithLines = await tx.purchase.findUniqueOrThrow({
    where: { id: purchase.id },
    include: { lines: true },
  });

  if (paymentMode === "CASH" && sessionId) {
    await tx.tillMovement.create({
      data: {
        tillSessionId: sessionId,
        type: "CASH_OUT",
        amountPaisa: grandTotalPaisa,
        accountId: apId,
        voucherId: voucher.id,
        note: `Cash purchase ${voucher.voucherNo} - ${vendor.name}`,
        adDate: dual.adDate,
        bsDate: dual.bsDate,
        bsFiscalYear: dual.bsFiscalYear,
        createdById: userId,
      },
    });
  }

  await audit(tx, {
    userId,
    action: "PURCHASE_POST",
    entity: "Purchase",
    entityId: purchase.id,
    details: `${voucher.voucherNo}: ${vendor.name}, ${grandTotalPaisa} paisa by ${paymentMode}${vatPaisa > 0 ? ` (net ${totalPaisa} + VAT ${vatPaisa})` : ""}${purchaseDue ? `, due ${purchaseDue.dueBsDate}` : ""}`,
  });

  return { purchase: purchaseWithLines, voucher };
}

// ---------------------------------------------------------------------------
// Vendor payment
// ---------------------------------------------------------------------------

export type VendorPaymentInput = {
  vendorId: string;
  amountPaisa: number;
  mode: "CASH" | "BANK";
  bankAccountId?: string | null;
  note?: string | null;
  userId: string;
  adDate?: Date;
};

export async function payVendor(tx: Tx, input: VendorPaymentInput) {
  const { vendorId, amountPaisa, mode, bankAccountId = null, userId } = input;

  if (!Number.isInteger(amountPaisa) || amountPaisa <= 0) {
    throw new Error("Enter an amount greater than zero.");
  }
  if (amountPaisa > MAX_PAISA) throw new Error("Amount is too large.");

  const vendor = await tx.vendor.findUnique({ where: { id: vendorId } });
  if (!vendor) throw new Error("Vendor not found.");
  if (!vendor.active) throw new Error(`${vendor.name} is inactive.`);

  const payable = await partyBalancePaisa(tx, {
    accountCode: CODES.PAYABLE,
    partyType: "VENDOR",
    partyId: vendorId,
  });
  if (payable <= 0) throw new Error(`${vendor.name} has no outstanding payable.`);
  if (amountPaisa > payable) {
    throw new Error(`Amount is more than the outstanding payable (${formatNPR(payable)}).`);
  }

  const apId = await accountIdByCode(tx, CODES.PAYABLE);
  const tillId = await accountIdByCode(tx, CODES.CASH_TILL);

  let creditAccountId: string;
  let sessionId: string | null = null;
  let bankId: string | null = null;
  if (mode === "CASH") {
    const session = await requireOpenTill(tx);
    sessionId = session.id;
    creditAccountId = tillId;
  } else if (mode === "BANK") {
    const bank = await requireActiveBank(tx, bankAccountId);
    bankId = bank.id;
    creditAccountId = bank.accountId;
  } else {
    throw new Error("Choose Cash or Bank.");
  }

  const dual = dualDate(input.adDate ?? nepalToday());
  const voucher = await postVoucher(tx, {
    type: "PAYMENT",
    adDate: dual.adDate,
    narration: `Vendor payment - ${vendor.name}`,
    createdById: userId,
    lines: [
      {
        accountId: apId,
        debitPaisa: amountPaisa,
        creditPaisa: 0,
        partyType: "VENDOR",
        partyId: vendorId,
      },
      { accountId: creditAccountId, debitPaisa: 0, creditPaisa: amountPaisa },
    ],
  });

  const payment = await tx.vendorPayment.create({
    data: {
      paymentNo: voucher.voucherNo,
      vendorId,
      amountPaisa,
      mode,
      bankAccountId: mode === "BANK" ? bankId : null,
      voucherId: voucher.id,
      adDate: dual.adDate,
      bsDate: dual.bsDate,
      bsFiscalYear: dual.bsFiscalYear,
      note: input.note || null,
      createdById: userId,
    },
  });

  if (mode === "CASH" && sessionId) {
    await tx.tillMovement.create({
      data: {
        tillSessionId: sessionId,
        type: "CASH_OUT",
        amountPaisa,
        accountId: apId,
        voucherId: voucher.id,
        note: `Vendor payment ${voucher.voucherNo} - ${vendor.name}`,
        adDate: dual.adDate,
        bsDate: dual.bsDate,
        bsFiscalYear: dual.bsFiscalYear,
        createdById: userId,
      },
    });
  }

  await audit(tx, {
    userId,
    action: "VENDOR_PAY",
    entity: "VendorPayment",
    entityId: payment.id,
    details: `${voucher.voucherNo}: ${vendor.name} paid ${amountPaisa} paisa by ${mode}`,
  });

  return { payment, voucher };
}

// ---------------------------------------------------------------------------
// Stock adjustment (wastage, expiry, internal salon use)
// ---------------------------------------------------------------------------

export type StockAdjustmentInput = {
  itemId: string;
  type: string;
  qtyMilli: number;
  note?: string | null;
  userId: string;
  adDate?: Date;
  /** When set, stock comes out of this batch instead of FIFO order. */
  batchId?: string | null;
};

export async function adjustStock(tx: Tx, input: StockAdjustmentInput) {
  const { itemId, type, qtyMilli, userId } = input;

  if (!isAdjustmentType(type)) throw new Error("Choose a valid adjustment type.");
  if (!Number.isInteger(qtyMilli) || qtyMilli <= 0) {
    throw new Error("Enter a quantity greater than zero.");
  }

  const item = await tx.item.findUnique({ where: { id: itemId } });
  if (!item) throw new Error("Item not found.");
  if (item.kind !== "RETAIL_PRODUCT" && item.kind !== "SALON_CONSUMABLE") {
    throw new Error(`${item.name} is a service. Services do not keep stock.`);
  }
  if (qtyMilli > item.stockQtyMilli) {
    throw new Error(
      `Not enough stock for ${item.name}. In stock: ${formatQtyFromMilli(item.stockQtyMilli)} ${item.unit}.`,
    );
  }
  if (input.batchId) {
    const batch = await tx.itemBatch.findUnique({ where: { id: input.batchId } });
    if (!batch) throw new Error("Batch not found.");
    if (batch.itemId !== item.id) throw new Error("This batch does not belong to the chosen item.");
    if (qtyMilli > batch.remainingQtyMilli) {
      throw new Error("Quantity cannot be more than the remaining quantity in the selected batch.");
    }
  }

  const valuePaisa = stockOutValuePaisa(stockStateOf(item), qtyMilli);
  if (valuePaisa <= 0) {
    throw new Error(`${item.name} has no stock cost recorded yet. Record a purchase first.`);
  }

  const isConsumable = item.kind === "SALON_CONSUMABLE";
  const expenseId = await accountIdByCode(tx, isConsumable ? CODES.COGS_CONSUMABLES : CODES.COGS_RETAIL);
  const inventoryId = await accountIdByCode(tx, isConsumable ? CODES.INVENTORY_CONSUMABLES : CODES.INVENTORY_RETAIL);

  const dual = dualDate(input.adDate ?? nepalToday());
  const voucher = await postVoucher(tx, {
    type: "STOCK_ADJUSTMENT",
    adDate: dual.adDate,
    narration: `Stock ${ADJUSTMENT_TYPE_LABELS[type].toLowerCase()} - ${item.name}`,
    createdById: userId,
    lines: [
      { accountId: expenseId, debitPaisa: valuePaisa, creditPaisa: 0 },
      { accountId: inventoryId, debitPaisa: 0, creditPaisa: valuePaisa },
    ],
  });

  const adjustment = await tx.stockAdjustment.create({
    data: {
      adjustmentNo: voucher.voucherNo,
      itemId: item.id,
      type,
      qtyMilli,
      unitCostPaisa: item.avgCostPaisa,
      valuePaisa,
      voucherId: voucher.id,
      adDate: dual.adDate,
      bsDate: dual.bsDate,
      bsFiscalYear: dual.bsFiscalYear,
      note: input.note || null,
      createdById: userId,
    },
  });

  const applied = await applyStockMovement(tx, {
    itemId: item.id,
    type: "STOCK_ADJUSTMENT",
    category: "DAMAGED",
    qtyMilli: -qtyMilli,
    valuePaisa,
    unitCostPaisa: item.avgCostPaisa,
    voucherId: voucher.id,
    adDate: voucher.adDate,
    note: `${ADJUSTMENT_TYPE_LABELS[type]} - ${item.name}${input.note?.trim() ? ` - ${input.note.trim()}` : ""}`,
    sourceType: "STOCK_ADJUSTMENT",
    sourceId: adjustment.id,
    userId,
  });
  if (input.batchId) {
    await consumeBatchExact(tx, {
      batchId: input.batchId,
      qtyMilli,
      stockMovementId: applied.movement.id,
    });
  } else {
    await consumeBatchesFifo(tx, { itemId: item.id, qtyMilli, stockMovementId: applied.movement.id });
  }

  await audit(tx, {
    userId,
    action: "STOCK_ADJUST",
    entity: "StockAdjustment",
    entityId: adjustment.id,
    details: `${voucher.voucherNo}: ${item.name} ${formatQtyFromMilli(qtyMilli)} ${item.unit} (${type}), value ${valuePaisa} paisa`,
  });

  return { adjustment, voucher };
}
