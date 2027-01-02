// Partial sales returns and purchase returns.
// Sales return: restocks products at their original sale cost, refunds cash / bank / customer due,
// reverses revenue, discount, output VAT and COGS for the returned quantity.
// Purchase return: takes stock out at purchase cost, restates weighted average cost, reduces
// vendor payable and reverses input VAT. Every function runs inside the caller's transaction.

import { CODES } from "@/lib/coa";
import { dualDate, nepalToday } from "@/lib/dates";
import { allocateProportional, formatNPR, MAX_PAISA } from "@/lib/money";
import { formatQtyFromMilli } from "@/lib/quantity";
import { accountIdByCode, audit, postVoucher, type Tx } from "@/lib/accounting/post";
import { averageCostFromValue, qtyValuePaisa } from "@/lib/accounting/inventory";
import { applyStockMovement, stockStateOf } from "@/lib/stock-ledger";
import type { VoucherLineInput } from "@/lib/accounting/voucher";
import { consumeBatchExact, consumeBatchesFifo, restoreSaleBatches } from "@/lib/batches";
import { assertRegularBankForDirectPayment } from "@/lib/bank-account-guards";

export const SALES_RETURN_CONDITIONS = ["RESTOCK", "HOLD", "WRITE_OFF"] as const;
export type SalesReturnCondition = (typeof SALES_RETURN_CONDITIONS)[number];
export const RETURN_NOTE_MAX = 300;
export const CLAIM_REASON_MAX = 200;

function optionalReturnText(value: string | null | undefined, label: string, maxLength: number) {
  const text = (value ?? "").trim();
  if (!text) return null;
  if (text.length > maxLength) {
    throw new Error(`${label} must be at most ${maxLength} characters.`);
  }
  return text;
}

// ---------------------------------------------------------------------------
// Sales return
// ---------------------------------------------------------------------------

export type SalesReturnInput = {
  saleId: string;
  lines: Array<{ saleItemId: string; qtyMilli: number }>;
  /** Good stock goes back to batches; held or written-off stock does not. */
  condition?: SalesReturnCondition;
  refundMode: "CASH" | "BANK" | "DUE";
  bankAccountId?: string | null;
  note?: string | null;
  adDate?: Date;
  userId: string;
};

export async function createSalesReturn(tx: Tx, input: SalesReturnInput) {
  const { saleId, refundMode, bankAccountId = null, userId } = input;
  const condition: SalesReturnCondition = input.condition ?? "RESTOCK";
  const note = optionalReturnText(input.note, "Return note", RETURN_NOTE_MAX);
  const dual = dualDate(input.adDate ?? nepalToday());

  if (!(SALES_RETURN_CONDITIONS as readonly string[]).includes(condition)) {
    throw new Error("Choose Restock, Hold aside or Write off as the return condition.");
  }
  if (!["CASH", "BANK", "DUE"].includes(refundMode)) {
    throw new Error("Choose Cash, Bank or Due as the refund mode.");
  }
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new Error("Choose at least one item to return.");
  }

  const sale = await tx.sale.findUnique({
    where: { id: saleId },
    include: {
      items: { include: { consumables: true } },
      voucher: { select: { voucherNo: true, status: true } },
    },
  });
  if (!sale) throw new Error("Sale not found.");
  if (sale.voucher.status === "REVERSED") {
    throw new Error("This sale was reversed. Post a new sale instead of a return.");
  }

  // Previous returns of this sale define how much can still be returned.
  const priorReturns = await tx.salesReturn.findMany({
    where: { saleId, voucher: { status: { not: "REVERSED" } } },
    include: { lines: true, restoredConsumables: true },
  });
  const priorQtyBySaleItem = new Map<string, number>();
  const priorCommissionBySaleItem = new Map<string, number>();
  const priorConsumableQty = new Map<string, number>();
  const priorConsumableCost = new Map<string, number>();
  let priorGross = 0;
  let priorDiscount = 0;
  let priorVat = 0;
  let priorTotal = 0;
  for (const r of priorReturns) {
    priorGross += r.subtotalPaisa;
    priorDiscount += r.discountPaisa;
    priorVat += r.vatPaisa;
    priorTotal += r.totalPaisa;
    for (const l of r.lines) {
      priorQtyBySaleItem.set(l.saleItemId, (priorQtyBySaleItem.get(l.saleItemId) ?? 0) + l.qtyMilli);
      priorCommissionBySaleItem.set(
        l.saleItemId,
        (priorCommissionBySaleItem.get(l.saleItemId) ?? 0) + l.commissionPaisa,
      );
    }
    for (const c of r.restoredConsumables) {
      priorConsumableQty.set(c.saleConsumableId, (priorConsumableQty.get(c.saleConsumableId) ?? 0) + c.qtyMilli);
      priorConsumableCost.set(c.saleConsumableId, (priorConsumableCost.get(c.saleConsumableId) ?? 0) + c.costPaisa);
    }
  }

  // Merge duplicate sale item lines in the request.
  const requested = new Map<string, number>();
  for (const l of input.lines) {
    if (!l.saleItemId) throw new Error("A return line is missing its sale item.");
    if (!Number.isInteger(l.qtyMilli) || l.qtyMilli <= 0) {
      throw new Error("Return quantity must be greater than zero.");
    }
    requested.set(l.saleItemId, (requested.get(l.saleItemId) ?? 0) + l.qtyMilli);
  }

  const saleItems = new Map(sale.items.map((i) => [i.id, i]));
  const currentQtyBySaleItem = new Map<string, number>();
  for (const [saleItemId, qtyMilli] of requested) {
    const item = saleItems.get(saleItemId);
    if (!item) throw new Error("A return line does not belong to this sale.");
    const already = priorQtyBySaleItem.get(saleItemId) ?? 0;
    const remaining = item.qtyMilli - already;
    if (qtyMilli > remaining) {
      throw new Error(
        `Cannot return ${formatQtyFromMilli(qtyMilli)} ${item.unit} of ${item.itemName}. Only ${formatQtyFromMilli(remaining)} can still be returned.`,
      );
    }
    currentQtyBySaleItem.set(saleItemId, qtyMilli);
  }

  // Cumulative return values from the sale, so a full return matches the bill exactly.
  const saleLineDiscountTotal = sale.items.reduce((s, i) => s + i.discountPaisa, 0);
  const saleNetBeforeBill = sale.subtotalPaisa - saleLineDiscountTotal;
  const saleTaxable = sale.totalPaisa - sale.vatPaisa;

  let cumGross = 0;
  let cumLineDiscount = 0;
  for (const item of sale.items) {
    const cumQty = (priorQtyBySaleItem.get(item.id) ?? 0) + (currentQtyBySaleItem.get(item.id) ?? 0);
    if (cumQty <= 0) continue;
    cumGross += qtyValuePaisa(cumQty, item.unitPricePaisa);
    cumLineDiscount +=
      cumQty === item.qtyMilli
        ? item.discountPaisa
        : allocateProportional(item.discountPaisa, cumQty, item.qtyMilli);
  }
  const cumNetBeforeBill = cumGross - cumLineDiscount;
  const cumBillDiscount = allocateProportional(sale.discountPaisa, cumNetBeforeBill, saleNetBeforeBill);
  const cumDiscount = cumLineDiscount + cumBillDiscount;
  const cumTaxable = cumNetBeforeBill - cumBillDiscount;
  const cumVat = allocateProportional(sale.vatPaisa, cumTaxable, saleTaxable);

  const refundGross = cumGross - priorGross;
  const refundDiscount = cumDiscount - priorDiscount;
  const refundVat = cumVat - priorVat;
  const refundTotal = cumTaxable + cumVat - priorTotal;

  if (refundGross < 0 || refundDiscount < 0 || refundVat < 0 || refundTotal <= 0) {
    throw new Error("Could not calculate the return value. Refresh the bill and try again.");
  }
  if (refundTotal > MAX_PAISA) throw new Error("Refund total is too large.");

  // Per-line breakdown. Sale-level totals are allocated across returned lines.
  type LineDraft = {
    saleItem: (typeof sale.items)[number];
    qtyMilli: number;
    grossPaisa: number;
    discountPaisa: number;
    vatPaisa: number;
    netPaisa: number;
    commissionPaisa: number;
    restockQtyMilli: number;
    unitCostPaisa: number;
    restockCostPaisa: number;
  };
  const drafts: LineDraft[] = [];
  type ConsumableDraft = {
    saleConsumable: (typeof sale.items)[number]["consumables"][number];
    qtyMilli: number;
    unitCostPaisa: number;
    costPaisa: number;
  };
  const consumableDrafts: ConsumableDraft[] = [];
  let lineDiscountBeforeBillSum = 0;
  for (const [saleItemId, qtyMilli] of currentQtyBySaleItem) {
    const item = saleItems.get(saleItemId)!;
    const priorQty = priorQtyBySaleItem.get(saleItemId) ?? 0;
    const cumQty = priorQty + qtyMilli;
    const priorLineDisc =
      priorQty === 0
        ? 0
        : priorQty === item.qtyMilli
          ? item.discountPaisa
          : allocateProportional(item.discountPaisa, priorQty, item.qtyMilli);
    const cumLineDisc =
      cumQty === item.qtyMilli
        ? item.discountPaisa
        : allocateProportional(item.discountPaisa, cumQty, item.qtyMilli);
    const gross = qtyValuePaisa(qtyMilli, item.unitPricePaisa);
    const lineDisc = Math.max(0, Math.min(gross, cumLineDisc - priorLineDisc));
    // Use the commission already stored on older returns. This also catches up
    // returns posted before this column existed (their stored commission is 0).
    const priorCommission = priorCommissionBySaleItem.get(saleItemId) ?? 0;
    const cumCommission =
      item.staffId && item.commissionPaisa > 0
        ? cumQty === item.qtyMilli
          ? item.commissionPaisa
          : allocateProportional(item.commissionPaisa, cumQty, item.qtyMilli)
        : 0;
    const commissionPaisa = Math.max(
      0,
      Math.min(
        Math.max(0, item.commissionPaisa - priorCommission),
        cumCommission - priorCommission,
      ),
    );
    const restockQty = condition === "RESTOCK" && item.kind === "RETAIL_PRODUCT" ? qtyMilli : 0;
    const unitCost = restockQty > 0 ? item.unitCostPaisa : 0;
    drafts.push({
      saleItem: item,
      qtyMilli,
      grossPaisa: gross,
      discountPaisa: lineDisc,
      vatPaisa: 0,
      netPaisa: 0,
      commissionPaisa,
      restockQtyMilli: restockQty,
      unitCostPaisa: unitCost,
      restockCostPaisa: restockQty > 0 ? qtyValuePaisa(restockQty, unitCost) : 0,
    });
    // Restore the same share of recorded consumable usage as the returned service quantity.
    if (condition === "RESTOCK") {
      for (const c of item.consumables) {
      const priorQtyC = priorConsumableQty.get(c.id) ?? 0;
      const priorCostC = priorConsumableCost.get(c.id) ?? 0;
      const cumQtyC =
        cumQty === item.qtyMilli
          ? c.qtyMilli
          : allocateProportional(c.qtyMilli, cumQty, item.qtyMilli);
      const restoredQty = cumQtyC - priorQtyC;
      if (restoredQty <= 0) continue;
      const cumCostC =
        cumQty === item.qtyMilli
          ? c.costPaisa
          : allocateProportional(c.costPaisa, cumQty, item.qtyMilli);
      const restoredCost = Math.max(0, cumCostC - priorCostC);
      consumableDrafts.push({
        saleConsumable: c,
        qtyMilli: Math.min(restoredQty, c.qtyMilli - priorQtyC),
        unitCostPaisa: c.unitCostPaisa,
        costPaisa: restoredCost,
      });
      }
    }
    lineDiscountBeforeBillSum += lineDisc;
  }

  // Add bill-level discount share.
  const billDiscountDelta = refundDiscount - lineDiscountBeforeBillSum;
  const lineDiscountBaseSum = drafts.reduce((s, d) => s + (d.grossPaisa - d.discountPaisa), 0);
  let allocatedBill = 0;
  for (let i = 0; i < drafts.length; i++) {
    const d = drafts[i];
    let share = 0;
    if (i === drafts.length - 1) {
      share = Math.max(0, billDiscountDelta - allocatedBill);
    } else {
      share = allocateProportional(
        Math.max(0, billDiscountDelta),
        d.grossPaisa - d.discountPaisa,
        lineDiscountBaseSum,
      );
      share = Math.min(share, Math.max(0, billDiscountDelta - allocatedBill));
      allocatedBill += share;
    }
    const room = d.grossPaisa - d.discountPaisa;
    d.discountPaisa += Math.min(room, share);
    d.netPaisa = d.grossPaisa - d.discountPaisa;
  }
  // VAT share by taxable value.
  const netSum = drafts.reduce((s, d) => s + d.netPaisa, 0);
  let allocatedVat = 0;
  for (let i = 0; i < drafts.length; i++) {
    const d = drafts[i];
    let share = 0;
    if (i === drafts.length - 1) {
      share = Math.max(0, refundVat - allocatedVat);
    } else if (refundVat > 0) {
      share = netSum > 0 ? allocateProportional(refundVat, d.netPaisa, netSum) : 0;
      share = Math.min(share, Math.max(0, refundVat - allocatedVat));
      allocatedVat += share;
    }
    d.vatPaisa = share;
  }
  // Safety: make the line sum equal the sale-level refund total.
  let diff = refundTotal - drafts.reduce((s, d) => s + d.netPaisa + d.vatPaisa, 0);
  if (diff !== 0 && drafts.length > 0) {
    const first = drafts[0];
    if (diff > 0) {
      first.vatPaisa += diff;
    } else {
      const cut = Math.min(first.vatPaisa, -diff);
      first.vatPaisa -= cut;
      diff += cut;
    }
  }
  const lineTotalSum = drafts.reduce((s, d) => s + d.netPaisa + d.vatPaisa, 0);
  if (lineTotalSum !== refundTotal) {
    throw new Error("Could not split the refund across lines. Try returning all items together.");
  }

  // ---- Refund destination validation ----
  let openTill: { id: string } | null = null;
  if (refundMode === "CASH") {
    openTill = await tx.tillSession.findFirst({ where: { status: "OPEN" }, select: { id: true } });
    if (!openTill) throw new Error("Open the till before a cash refund.");
  }
  let bank:
    | { id: string; name: string; accountId: string }
    | null = null;
  if (refundMode === "BANK") {
    if (!bankAccountId) throw new Error("Choose a bank account for the refund.");
    const row = await tx.bankAccount.findUnique({
      where: { id: bankAccountId },
      include: { account: { select: { active: true } } },
    });
    if (!row || !row.active || !row.account.active) {
      throw new Error("Choose an active bank account for the refund.");
    }
    assertRegularBankForDirectPayment(row);
    bank = { id: row.id, name: row.name, accountId: row.accountId };
  }
  let customer: { id: string; name: string } | null = null;
  if (refundMode === "DUE") {
    if (!sale.customerId) {
      throw new Error("This bill has no customer, so the refund cannot go to due. Refund by cash or bank.");
    }
    const c = await tx.customer.findUnique({
      where: { id: sale.customerId },
      select: { id: true, name: true },
    });
    if (!c) throw new Error("Customer not found.");
    customer = c;
  }

  // ---- Accounts and voucher ----
  const tillId = await accountIdByCode(tx, CODES.CASH_TILL);
  const arId = await accountIdByCode(tx, CODES.RECEIVABLE);
  const discountId = await accountIdByCode(tx, CODES.DISCOUNT_ALLOWED);
  const serviceRevId = await accountIdByCode(tx, CODES.SERVICE_REVENUE);
  const productRevId = await accountIdByCode(tx, CODES.PRODUCT_SALES);
  const vatId = refundVat > 0 ? await accountIdByCode(tx, CODES.TAX_PAYABLE) : null;
  const cogsId = await accountIdByCode(tx, CODES.COGS_RETAIL);
  const invRetailId = await accountIdByCode(tx, CODES.INVENTORY_RETAIL);
  const commissionByStaff = new Map<string, number>();
  for (const d of drafts) {
    if (!d.saleItem.staffId || d.commissionPaisa <= 0) continue;
    commissionByStaff.set(
      d.saleItem.staffId,
      (commissionByStaff.get(d.saleItem.staffId) ?? 0) + d.commissionPaisa,
    );
  }
  const commissionReversalTotal = [...commissionByStaff.values()].reduce((s, n) => s + n, 0);
  const commissionPayableId =
    commissionReversalTotal > 0 ? await accountIdByCode(tx, CODES.COMMISSION_PAYABLE) : null;
  const salariesId =
    commissionReversalTotal > 0 ? await accountIdByCode(tx, CODES.SALARIES) : null;

  const serviceReturned = drafts
    .filter((d) => d.saleItem.kind === "SERVICE")
    .reduce((s, d) => s + d.grossPaisa, 0);
  const productReturned = drafts
    .filter((d) => d.saleItem.kind === "RETAIL_PRODUCT")
    .reduce((s, d) => s + d.grossPaisa, 0);
  const restockCostTotal = drafts.reduce((s, d) => s + d.restockCostPaisa, 0);
  const consumablesRestoreCostTotal = consumableDrafts.reduce((s, c) => s + c.costPaisa, 0);
  if (consumablesRestoreCostTotal > MAX_PAISA) throw new Error("Consumable return value is too large.");
  const invConsumablesId =
    consumablesRestoreCostTotal > 0 ? await accountIdByCode(tx, CODES.INVENTORY_CONSUMABLES) : null;
  const cogsConsumablesId =
    consumablesRestoreCostTotal > 0 ? await accountIdByCode(tx, CODES.COGS_CONSUMABLES) : null;

  const lines: VoucherLineInput[] = [];
  if (serviceReturned > 0) lines.push({ accountId: serviceRevId, debitPaisa: serviceReturned, creditPaisa: 0 });
  if (productReturned > 0) lines.push({ accountId: productRevId, debitPaisa: productReturned, creditPaisa: 0 });
  if (refundVat > 0 && vatId) lines.push({ accountId: vatId, debitPaisa: refundVat, creditPaisa: 0 });
  if (refundDiscount > 0) {
    lines.push({ accountId: discountId, debitPaisa: 0, creditPaisa: refundDiscount });
  }
  if (refundMode === "CASH") {
    lines.push({ accountId: tillId, debitPaisa: 0, creditPaisa: refundTotal });
  } else if (refundMode === "BANK" && bank) {
    lines.push({ accountId: bank.accountId, debitPaisa: 0, creditPaisa: refundTotal });
  } else if (refundMode === "DUE" && customer) {
    lines.push({
      accountId: arId,
      debitPaisa: 0,
      creditPaisa: refundTotal,
      partyType: "CUSTOMER",
      partyId: customer.id,
    });
  }
  if (restockCostTotal > 0) {
    lines.push({ accountId: invRetailId, debitPaisa: restockCostTotal, creditPaisa: 0 });
    lines.push({ accountId: cogsId, debitPaisa: 0, creditPaisa: restockCostTotal });
  }
  if (consumablesRestoreCostTotal > 0 && invConsumablesId && cogsConsumablesId) {
    lines.push({ accountId: invConsumablesId, debitPaisa: consumablesRestoreCostTotal, creditPaisa: 0 });
    lines.push({ accountId: cogsConsumablesId, debitPaisa: 0, creditPaisa: consumablesRestoreCostTotal });
  }
  if (commissionReversalTotal > 0 && commissionPayableId && salariesId) {
    for (const [staffId, amountPaisa] of commissionByStaff) {
      lines.push({
        accountId: commissionPayableId,
        debitPaisa: amountPaisa,
        creditPaisa: 0,
        partyType: "STAFF",
        partyId: staffId,
      });
    }
    lines.push({
      accountId: salariesId,
      debitPaisa: 0,
      creditPaisa: commissionReversalTotal,
    });
  }

  const voucher = await postVoucher(tx, {
    type: "SALES_RETURN",
    adDate: dual.adDate,
    narration: `Sales return of ${sale.invoiceNo}${customer ? ` - ${customer.name}` : ""}`,
    createdById: userId,
    lines,
  });

  const salesReturn = await tx.salesReturn.create({
    data: {
      returnNo: voucher.voucherNo,
      saleId: sale.id,
      customerId: sale.customerId,
      adDate: dual.adDate,
      bsDate: dual.bsDate,
      bsFiscalYear: dual.bsFiscalYear,
      subtotalPaisa: refundGross,
      discountPaisa: refundDiscount,
      vatPaisa: refundVat,
      totalPaisa: refundTotal,
      restockCostPaisa: restockCostTotal + consumablesRestoreCostTotal,
      condition,
      refundMode,
      bankAccountId: bank?.id ?? null,
      voucherId: voucher.id,
      note,
      createdById: userId,
      lines: {
        create: drafts.map((d) => ({
          saleItemId: d.saleItem.id,
          itemId: d.saleItem.itemId,
          itemName: d.saleItem.itemName,
          kind: d.saleItem.kind,
          unit: d.saleItem.unit,
          qtyMilli: d.qtyMilli,
          unitPricePaisa: d.saleItem.unitPricePaisa,
          grossPaisa: d.grossPaisa,
          discountPaisa: d.discountPaisa,
          vatPaisa: d.vatPaisa,
          netPaisa: d.netPaisa,
          commissionPaisa: d.commissionPaisa,
          restockQtyMilli: d.restockQtyMilli,
          unitCostPaisa: d.unitCostPaisa,
          restockCostPaisa: d.restockCostPaisa,
        })),
      },
      restoredConsumables: {
        create: consumableDrafts.map((c) => ({
          saleConsumableId: c.saleConsumable.id,
          itemId: c.saleConsumable.itemId,
          itemName: c.saleConsumable.itemName,
          unit: c.saleConsumable.unit,
          qtyMilli: c.qtyMilli,
          unitCostPaisa: c.unitCostPaisa,
          costPaisa: c.costPaisa,
        })),
      },
    },
    include: { lines: true, restoredConsumables: true },
  });

  // Restock products and consumables at their recorded cost (weighted average updated).
  const restockByItem = new Map<string, { qtyMilli: number; valuePaisa: number }>();
  for (const d of drafts) {
    if (d.restockQtyMilli <= 0) continue;
    const cur = restockByItem.get(d.saleItem.itemId) ?? { qtyMilli: 0, valuePaisa: 0 };
    cur.qtyMilli += d.restockQtyMilli;
    cur.valuePaisa += d.restockCostPaisa;
    restockByItem.set(d.saleItem.itemId, cur);
  }
  for (const c of consumableDrafts) {
    const id = c.saleConsumable.itemId;
    const cur = restockByItem.get(id) ?? { qtyMilli: 0, valuePaisa: 0 };
    cur.qtyMilli += c.qtyMilli;
    cur.valuePaisa += c.costPaisa;
    restockByItem.set(id, cur);
  }
  for (const [itemId, r] of restockByItem) {
    const applied = await applyStockMovement(tx, {
      itemId,
      type: "SALES_RETURN",
      category: "RECEIVED",
      qtyMilli: r.qtyMilli,
      valuePaisa: r.valuePaisa,
      unitCostPaisa: r.valuePaisa === 0 ? 0 : averageCostFromValue(r.valuePaisa, r.qtyMilli),
      voucherId: voucher.id,
      adDate: voucher.adDate,
      note: `Sales return ${voucher.voucherNo} - ${sale.invoiceNo}`,
      sourceType: "SALES_RETURN",
      sourceId: salesReturn.id,
      userId,
    });
    await restoreSaleBatches(tx, {
      saleId: sale.id,
      itemId,
      qtyMilli: r.qtyMilli,
      stockMovementId: applied.movement.id,
      activeReturnIds: priorReturns.map((prior) => prior.id),
    });
  }

  if (refundMode === "CASH" && openTill) {
    await tx.tillMovement.create({
      data: {
        tillSessionId: openTill.id,
        type: "REFUND",
        amountPaisa: refundTotal,
        accountId: tillId,
        voucherId: voucher.id,
        note: `Sales return ${voucher.voucherNo} - ${sale.invoiceNo}`,
        adDate: dual.adDate,
        bsDate: dual.bsDate,
        bsFiscalYear: dual.bsFiscalYear,
        createdById: userId,
      },
    });
  }

  await audit(tx, {
    userId,
    action: "SALES_RETURN_POST",
    entity: "SalesReturn",
    entityId: salesReturn.id,
    details: `${voucher.voucherNo}: return of ${sale.invoiceNo}, condition ${condition}, refund ${formatNPR(refundTotal)} by ${refundMode}${refundVat > 0 ? `, VAT ${refundVat}` : ""}, restock cost ${restockCostTotal + consumablesRestoreCostTotal} paisa${consumablesRestoreCostTotal > 0 ? ` (consumables ${consumablesRestoreCostTotal} paisa)` : ""}${commissionReversalTotal > 0 ? `, commission reversed ${commissionReversalTotal} paisa` : ""}`,
  });

  return salesReturn;
}

// ---------------------------------------------------------------------------
// Purchase return
// ---------------------------------------------------------------------------

export type PurchaseReturnInput = {
  purchaseId: string;
  lines: Array<{ purchaseLineId: string; qtyMilli: number }>;
  note?: string | null;
  claimReason?: string | null;
  adDate?: Date;
  userId: string;
};

export async function createPurchaseReturn(tx: Tx, input: PurchaseReturnInput) {
  const { purchaseId, userId } = input;
  const note = optionalReturnText(input.note, "Return note", RETURN_NOTE_MAX);
  const claimReason = optionalReturnText(input.claimReason, "Claim reason", CLAIM_REASON_MAX);
  const dual = dualDate(input.adDate ?? nepalToday());

  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new Error("Choose at least one item to return to the vendor.");
  }

  const purchase = await tx.purchase.findUnique({
    where: { id: purchaseId },
    include: {
      lines: true,
      vendor: true,
      voucher: { select: { status: true } },
    },
  });
  if (!purchase) throw new Error("Purchase not found.");
  if (purchase.voucher.status === "REVERSED") {
    throw new Error("This purchase was reversed. Post a new purchase instead of a return.");
  }

  const priorReturns = await tx.purchaseReturn.findMany({
    where: { purchaseId, voucher: { status: { not: "REVERSED" } } },
    include: { lines: true },
  });
  const priorQtyByLine = new Map<string, number>();
  let priorNet = 0;
  let priorVat = 0;
  for (const r of priorReturns) {
    priorNet += r.netPaisa;
    priorVat += r.vatPaisa;
    for (const l of r.lines) {
      priorQtyByLine.set(l.purchaseLineId, (priorQtyByLine.get(l.purchaseLineId) ?? 0) + l.qtyMilli);
    }
  }

  const requested = new Map<string, number>();
  for (const l of input.lines) {
    if (!l.purchaseLineId) throw new Error("A return line is missing its purchase line.");
    if (!Number.isInteger(l.qtyMilli) || l.qtyMilli <= 0) {
      throw new Error("Return quantity must be greater than zero.");
    }
    requested.set(l.purchaseLineId, (requested.get(l.purchaseLineId) ?? 0) + l.qtyMilli);
  }

  const purchaseLines = new Map(purchase.lines.map((l) => [l.id, l]));
  type Draft = {
    purchaseLine: (typeof purchase.lines)[number];
    qtyMilli: number;
    netPaisa: number;
    vatPaisa: number;
    totalPaisa: number;
  };
  const drafts: Draft[] = [];
  let netTotal = 0;
  for (const [purchaseLineId, qtyMilli] of requested) {
    const line = purchaseLines.get(purchaseLineId);
    if (!line) throw new Error("A return line does not belong to this purchase.");
    const remaining = line.qtyMilli - (priorQtyByLine.get(purchaseLineId) ?? 0);
    if (qtyMilli > remaining) {
      throw new Error(
        `Cannot return ${formatQtyFromMilli(qtyMilli)} ${line.unit} of ${line.itemName}. Only ${formatQtyFromMilli(remaining)} can still be returned.`,
      );
    }
    const netPaisa = qtyValuePaisa(qtyMilli, line.unitCostPaisa);
    drafts.push({ purchaseLine: line, qtyMilli, netPaisa, vatPaisa: 0, totalPaisa: netPaisa });
    netTotal += netPaisa;
  }
  if (netTotal <= 0) throw new Error("Return value must be greater than zero.");
  if (netTotal > MAX_PAISA) throw new Error("Return value is too large.");

  const purchaseNetTotal = purchase.lines.reduce((s, l) => s + l.lineTotalPaisa, 0);
  const cumNet = priorNet + netTotal;
  const cumVat = allocateProportional(purchase.vatPaisa, cumNet, purchaseNetTotal);
  const vatDelta = Math.max(0, cumVat - priorVat);
  const totalPaisa = netTotal + vatDelta;
  if (totalPaisa > MAX_PAISA) throw new Error("Return total is too large.");

  // Split VAT across lines proportionally.
  let allocatedVat = 0;
  for (let i = 0; i < drafts.length; i++) {
    const d = drafts[i];
    if (i === drafts.length - 1) {
      d.vatPaisa = Math.max(0, vatDelta - allocatedVat);
    } else {
      d.vatPaisa = Math.min(
        Math.max(0, vatDelta - allocatedVat),
        allocateProportional(vatDelta, d.netPaisa, netTotal),
      );
      allocatedVat += d.vatPaisa;
    }
    d.totalPaisa = d.netPaisa + d.vatPaisa;
  }

  // Validate stock on hand and compute weighted average restatement.
  const effects = new Map<string, { qtyMilli: number; valuePaisa: number }>();
  const batchTake = new Map<string, { batchId: string; itemId: string; batchNo: string; qtyMilli: number }>();
  const fifoByItem = new Map<string, number>();
  for (const d of drafts) {
    const cur = effects.get(d.purchaseLine.itemId) ?? { qtyMilli: 0, valuePaisa: 0 };
    cur.qtyMilli += d.qtyMilli;
    cur.valuePaisa += d.netPaisa;
    effects.set(d.purchaseLine.itemId, cur);
    if (d.purchaseLine.batchId) {
      const plan = batchTake.get(d.purchaseLine.batchId) ?? {
        batchId: d.purchaseLine.batchId,
        itemId: d.purchaseLine.itemId,
        batchNo: d.purchaseLine.batchNo ?? "",
        qtyMilli: 0,
      };
      plan.qtyMilli += d.qtyMilli;
      batchTake.set(plan.batchId, plan);
    } else {
      fifoByItem.set(d.purchaseLine.itemId, (fifoByItem.get(d.purchaseLine.itemId) ?? 0) + d.qtyMilli);
    }
  }
  for (const plan of batchTake.values()) {
    const batch = await tx.itemBatch.findUnique({ where: { id: plan.batchId } });
    if (!batch) throw new Error("The original purchase batch no longer exists.");
    if (batch.itemId !== plan.itemId) {
      throw new Error("The original purchase batch does not match the returned item.");
    }
    if (plan.qtyMilli > batch.remainingQtyMilli) {
      throw new Error(
        `Batch ${batch.batchNo || plan.batchNo || batch.id} has only ${formatQtyFromMilli(batch.remainingQtyMilli)} remaining. Return from the batch that still holds the stock.`,
      );
    }
  }
  const itemRows = await tx.item.findMany({ where: { id: { in: [...effects.keys()] } } });
  const itemById = new Map(itemRows.map((i) => [i.id, i]));
  for (const [itemId, effect] of effects) {
    const item = itemById.get(itemId);
    if (!item) throw new Error("An item in this purchase no longer exists.");
    const state = stockStateOf(item);
    if (state.stockQtyMilli < effect.qtyMilli) {
      throw new Error(
        `Cannot return this purchase: ${item.name} has less stock on hand than the return quantity.`,
      );
    }
    if (state.stockValuePaisa < effect.valuePaisa) {
      throw new Error(
        `Cannot return this purchase: the stock value of ${item.name} would become negative.`,
      );
    }
  }

  // ---- Accounts and voucher ----
  const apId = await accountIdByCode(tx, CODES.PAYABLE);
  const invRetailId = await accountIdByCode(tx, CODES.INVENTORY_RETAIL);
  const invConsumablesId = await accountIdByCode(tx, CODES.INVENTORY_CONSUMABLES);
  const vatId = vatDelta > 0 ? await accountIdByCode(tx, CODES.TAX_PAYABLE) : null;

  let retailNet = 0;
  let consumablesNet = 0;
  for (const d of drafts) {
    if (d.purchaseLine.kind === "RETAIL_PRODUCT") retailNet += d.netPaisa;
    else consumablesNet += d.netPaisa;
  }
  const lines: VoucherLineInput[] = [
    {
      accountId: apId,
      debitPaisa: totalPaisa,
      creditPaisa: 0,
      partyType: "VENDOR",
      partyId: purchase.vendorId,
    },
  ];
  if (retailNet > 0) lines.push({ accountId: invRetailId, debitPaisa: 0, creditPaisa: retailNet });
  if (consumablesNet > 0) {
    lines.push({ accountId: invConsumablesId, debitPaisa: 0, creditPaisa: consumablesNet });
  }
  if (vatDelta > 0 && vatId) lines.push({ accountId: vatId, debitPaisa: 0, creditPaisa: vatDelta });

  const voucher = await postVoucher(tx, {
    type: "PURCHASE_RETURN",
    adDate: dual.adDate,
    narration: `Purchase return of ${purchase.purchaseNo} - ${purchase.vendor.name}`,
    createdById: userId,
    lines,
  });

  const purchaseReturn = await tx.purchaseReturn.create({
    data: {
      returnNo: voucher.voucherNo,
      purchaseId: purchase.id,
      vendorId: purchase.vendorId,
      adDate: dual.adDate,
      bsDate: dual.bsDate,
      bsFiscalYear: dual.bsFiscalYear,
      netPaisa: netTotal,
      vatPaisa: vatDelta,
      totalPaisa,
      voucherId: voucher.id,
      note,
      claimReason,
      createdById: userId,
      lines: {
        create: drafts.map((d) => ({
          purchaseLineId: d.purchaseLine.id,
          itemId: d.purchaseLine.itemId,
          itemName: d.purchaseLine.itemName,
          kind: d.purchaseLine.kind,
          unit: d.purchaseLine.unit,
          qtyMilli: d.qtyMilli,
          unitCostPaisa: d.purchaseLine.unitCostPaisa,
          netPaisa: d.netPaisa,
          vatPaisa: d.vatPaisa,
          totalPaisa: d.totalPaisa,
        })),
      },
    },
    include: { lines: true },
  });

  for (const [itemId, effect] of effects) {
    const applied = await applyStockMovement(tx, {
      itemId,
      type: "PURCHASE_RETURN",
      category: "DELIVERED",
      qtyMilli: -effect.qtyMilli,
      valuePaisa: effect.valuePaisa,
      unitCostPaisa: effect.valuePaisa === 0 ? 0 : averageCostFromValue(effect.valuePaisa, effect.qtyMilli),
      voucherId: voucher.id,
      adDate: voucher.adDate,
      note: `Purchase return ${voucher.voucherNo} - ${purchase.purchaseNo}`,
      sourceType: "PURCHASE_RETURN",
      sourceId: purchaseReturn.id,
      userId,
    });
    for (const plan of batchTake.values()) {
      if (plan.itemId !== itemId) continue;
      await consumeBatchExact(tx, {
        batchId: plan.batchId,
        qtyMilli: plan.qtyMilli,
        stockMovementId: applied.movement.id,
      });
    }
    const fifoQty = fifoByItem.get(itemId) ?? 0;
    if (fifoQty > 0) {
      await consumeBatchesFifo(tx, {
        itemId,
        qtyMilli: fifoQty,
        stockMovementId: applied.movement.id,
      });
    }
  }

  await audit(tx, {
    userId,
    action: "PURCHASE_RETURN_POST",
    entity: "PurchaseReturn",
    entityId: purchaseReturn.id,
    details: `${voucher.voucherNo}: return of ${purchase.purchaseNo} to ${purchase.vendor.name}, net ${netTotal} paisa${vatDelta > 0 ? `, VAT ${vatDelta} paisa` : ""}, total ${totalPaisa} paisa${claimReason ? `, claim: ${claimReason}` : ""}`,
  });

  return purchaseReturn;
}
