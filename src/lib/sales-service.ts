// POS sale posting. Runs inside the caller's Prisma transaction so stock, voucher,
// sale, payments, till movement and wallet balance commit together or not at all.

import { CODES } from "@/lib/coa";
import { dualDate, nepalToday } from "@/lib/dates";
import { MAX_PAISA, formatNPR, percentBpOfPaisa } from "@/lib/money";
import { formatQtyFromMilli } from "@/lib/quantity";
import { accountIdByCode, audit, postVoucher, type Tx } from "@/lib/accounting/post";
import { partyBalancePaisa } from "@/lib/accounting/parties";
import { averageCostFromValue, qtyValuePaisa } from "@/lib/accounting/inventory";
import { applyStockMovement, nextStockState, stockOutValuePaisa, stockStateOf, type StockState } from "@/lib/stock-ledger";
import type { VoucherLineInput } from "@/lib/accounting/voucher";
import { verifyPin } from "@/lib/auth/password";
import { getDiscountApprovalBlock } from "@/lib/auth/throttle";
import { prisma } from "@/lib/db";
import { userHasPermissionWithClient } from "@/lib/permission-service";
import { vatForTaxable } from "@/lib/tax";
import { assertSaleBatchesNotExpired, consumeBatchesFifo } from "@/lib/batches";
import { isBaseUnit } from "@/lib/items";
import { creditDueDate } from "@/lib/credit";
import { isProviderCode } from "@/lib/payments";

export type SalePaymentInput = {
  mode: "CASH" | "BANK" | "CREDIT" | "WALLET";
  amountPaisa: number;
  bankAccountId?: string | null;
  provider?: string | null;
  providerTxnId?: string | null;
  feePaisa?: number;
};

export type CreateSaleItemInput = {
  itemId: string;
  qtyMilli: number;
  lineDiscountPaisa?: number;
  staffId?: string | null;
  consumables?: Array<{ itemId: string; qtyMilli: number }>;
};

export type CreateSaleInput = {
  cashierId: string;
  customerId?: string | null;
  items: CreateSaleItemInput[];
  discountPaisa: number;
  payments: SalePaymentInput[];
  notes?: string | null;
  adDate?: Date;
  managerUsername?: string | null;
  managerPin?: string | null;
};

export type DiscountApprovalFailureInfo = {
  approverUserId: string | null;
  approverUsername: string | null;
  cashierUsername: string;
  reason: string;
};

/** Discount approval error that carries the data needed to write a failure audit row. */
export class DiscountApprovalError extends Error {
  readonly info: DiscountApprovalFailureInfo;

  constructor(message: string, info: DiscountApprovalFailureInfo) {
    super(message);
    this.name = "DiscountApprovalError";
    this.info = info;
  }
}

export async function createSale(tx: Tx, input: CreateSaleInput) {
  const { cashierId, customerId = null, items: rawItems, discountPaisa, payments } = input;
  const adDate = input.adDate ?? nepalToday();

  const session = await tx.tillSession.findFirst({ where: { status: "OPEN" } });
  if (!session) throw new Error("Open the till before billing.");

  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new Error("Add at least one item to the bill.");
  }
  if (!Number.isInteger(discountPaisa) || discountPaisa < 0) {
    throw new Error("Discount must be zero or more.");
  }
  if (discountPaisa > MAX_PAISA) throw new Error("Discount is too large.");

  // Load items, used consumables and staff for all lines.
  const itemIdSet = new Set<string>();
  for (const line of rawItems) {
    if (line.itemId) itemIdSet.add(line.itemId);
    if (Array.isArray(line.consumables)) {
      for (const used of line.consumables) {
        if (used?.itemId) itemIdSet.add(used.itemId);
      }
    }
  }
  const itemIds = [...itemIdSet];
  const itemRows = await tx.item.findMany({ where: { id: { in: itemIds } } });
  const itemById = new Map(itemRows.map((i) => [i.id, i]));

  const staffIds = [
    ...new Set(rawItems.map((l) => l.staffId).filter((v): v is string => Boolean(v))),
  ];
  const staffRows = staffIds.length
    ? await tx.staff.findMany({ where: { id: { in: staffIds } } })
    : [];
  const staffById = new Map(staffRows.map((s) => [s.id, s]));

  type ConsumableDraft = {
    item: (typeof itemRows)[number];
    qtyMilli: number;
    unitCostPaisa: number;
    costPaisa: number;
  };
  type Prepared = {
    item: (typeof itemRows)[number];
    kind: "SERVICE" | "RETAIL_PRODUCT";
    qtyMilli: number;
    unitPricePaisa: number;
    lineTotalPaisa: number;
    discountPaisa: number;
    netPaisa: number;
    unitCostPaisa: number;
    costPaisa: number;
    staffId: string | null;
    staffName: string | null;
    commissionRateBp: number;
    commissionPaisa: number;
    consumables: ConsumableDraft[];
  };
  const prepared: Prepared[] = [];
  const qtyByItem = new Map<string, number>();
  const consumableQtyByItem = new Map<string, number>();
  let subtotalPaisa = 0;
  let serviceGross = 0;
  let productGross = 0;
  let cogsTotal = 0;
  let consumablesCostTotal = 0;
  let lineDiscountTotal = 0;
  let commissionTotal = 0;

  for (const raw of rawItems) {
    if (!raw.itemId) throw new Error("An item line is missing its item.");
    const qtyMilli = raw.qtyMilli;
    if (!Number.isInteger(qtyMilli) || qtyMilli <= 0) {
      throw new Error("Item quantity must be greater than zero.");
    }
    const lineDiscountPaisa = raw.lineDiscountPaisa ?? 0;
    if (!Number.isInteger(lineDiscountPaisa) || lineDiscountPaisa < 0) {
      throw new Error("Line discount must be zero or more.");
    }

    const item = itemById.get(raw.itemId);
    if (!item) throw new Error("An item in the bill no longer exists.");
    if (!item.active) throw new Error(`${item.name} is inactive and cannot be sold.`);
    if (item.kind === "SALON_CONSUMABLE") {
      throw new Error(`${item.name} is a salon consumable and is not sold at the counter.`);
    }
    if (item.kind !== "SERVICE" && item.kind !== "RETAIL_PRODUCT") {
      throw new Error(`${item.name} cannot be sold.`);
    }
    if (item.kind === "SERVICE" && qtyMilli % 1000 !== 0) {
      throw new Error(`${item.name} is a service. Quantity must be a whole number.`);
    }

    const unitPricePaisa = item.salePricePaisa;
    const lineTotalPaisa = qtyValuePaisa(qtyMilli, unitPricePaisa);
    if (lineDiscountPaisa > lineTotalPaisa) {
      throw new Error(`Line discount for ${item.name} cannot be more than its price.`);
    }
    const netPaisa = lineTotalPaisa - lineDiscountPaisa;
    // Stock cost is filled from the stock ledger state after the whole bill is validated.
    const unitCostPaisa = 0;
    const costPaisa = 0;

    const rawConsumables = Array.isArray(raw.consumables) ? raw.consumables : [];
    if (rawConsumables.length > 0 && item.kind !== "SERVICE") {
      throw new Error("Consumables can be used only on service lines.");
    }
    const consumables: ConsumableDraft[] = [];
    const seenConsumables = new Set<string>();
    for (const used of rawConsumables) {
      const consumableId = used?.itemId;
      if (!consumableId) throw new Error("A consumable line is missing its item.");
      if (seenConsumables.has(consumableId)) {
        throw new Error("The same consumable is listed twice on one service line.");
      }
      seenConsumables.add(consumableId);
      const usedQty = used.qtyMilli;
      if (!Number.isInteger(usedQty) || usedQty <= 0) {
        throw new Error("Used consumable quantity must be greater than zero.");
      }
      const consumable = itemById.get(consumableId);
      if (!consumable) throw new Error("A consumable in the bill no longer exists.");
      if (!consumable.active) throw new Error(`${consumable.name} is inactive and cannot be used.`);
      if (consumable.kind !== "SALON_CONSUMABLE") {
        throw new Error(`${consumable.name} is not a salon consumable.`);
      }
      if (!isBaseUnit(consumable.unit)) {
        throw new Error(`${consumable.name} must use a base unit (ml, g or pcs) before it can be used.`);
      }
      const consumableUnitCost = 0;
      const consumableCost = 0;
      consumables.push({
        item: consumable,
        qtyMilli: usedQty,
        unitCostPaisa: consumableUnitCost,
        costPaisa: consumableCost,
      });
      consumableQtyByItem.set(consumableId, (consumableQtyByItem.get(consumableId) ?? 0) + usedQty);
      consumablesCostTotal += consumableCost;
    }
    if (consumablesCostTotal > MAX_PAISA) throw new Error("Consumable cost is too large.");

    let staffId: string | null = null;
    let staffName: string | null = null;
    let commissionRateBp = 0;
    let commissionPaisa = 0;
    if (raw.staffId) {
      const staff = staffById.get(raw.staffId);
      if (!staff) throw new Error("The selected staff member no longer exists.");
      if (!staff.active) throw new Error(`${staff.name} is inactive.`);
      staffId = staff.id;
      staffName = staff.name;
      commissionRateBp = staff.commissionRateBp;
      commissionPaisa = percentBpOfPaisa(netPaisa, commissionRateBp);
      if (commissionPaisa > MAX_PAISA) throw new Error("Commission is too large.");
    }

    prepared.push({
      item,
      kind: item.kind,
      qtyMilli,
      unitPricePaisa,
      lineTotalPaisa,
      discountPaisa: lineDiscountPaisa,
      netPaisa,
      unitCostPaisa,
      costPaisa,
      staffId,
      staffName,
      commissionRateBp,
      commissionPaisa,
      consumables,
    });
    qtyByItem.set(item.id, (qtyByItem.get(item.id) ?? 0) + qtyMilli);
    subtotalPaisa += lineTotalPaisa;
    lineDiscountTotal += lineDiscountPaisa;
    if (item.kind === "SERVICE") serviceGross += lineTotalPaisa;
    else productGross += lineTotalPaisa;
    cogsTotal += costPaisa;
    commissionTotal += commissionPaisa;
  }

  // Stock check uses the total quantity of each product or consumable across all lines.
  for (const [itemId, qtyMilli] of qtyByItem) {
    const item = itemById.get(itemId)!;
    if (item.kind === "RETAIL_PRODUCT" && qtyMilli > item.stockQtyMilli) {
      throw new Error(
        `Not enough stock for ${item.name}. In stock: ${formatQtyFromMilli(item.stockQtyMilli)} ${item.unit}.`,
      );
    }
  }
  for (const [itemId, qtyMilli] of consumableQtyByItem) {
    const item = itemById.get(itemId)!;
    if (qtyMilli > item.stockQtyMilli) {
      throw new Error(
        `Not enough stock for ${item.name}. Needed ${formatQtyFromMilli(qtyMilli)} ${item.unit}, in stock ${formatQtyFromMilli(item.stockQtyMilli)} ${item.unit}.`,
      );
    }
  }

  // Expired batches must be written off or held, not sold through POS.
  for (const [itemId, qtyMilli] of qtyByItem) {
    const item = itemById.get(itemId)!;
    if (item.kind === "RETAIL_PRODUCT") {
      await assertSaleBatchesNotExpired(tx, {
        itemId,
        itemName: item.name,
        qtyMilli,
        onDate: adDate,
      });
    }
  }
  for (const [itemId, qtyMilli] of consumableQtyByItem) {
    const item = itemById.get(itemId)!;
    await assertSaleBatchesNotExpired(tx, {
      itemId,
      itemName: item.name,
      qtyMilli,
      onDate: adDate,
    });
  }

  // Cost the stock lines from the item's book value and WAC in line order. This is the
  // same transition applyStockMovement() uses, so COGS on the voucher equals the ledger value.
  const stockSim = new Map<string, StockState>();
  for (const item of itemRows) {
    if (item.kind === "RETAIL_PRODUCT" || item.kind === "SALON_CONSUMABLE") {
      stockSim.set(item.id, stockStateOf(item));
    }
  }
  cogsTotal = 0;
  consumablesCostTotal = 0;
  const retailCostByItem = new Map<string, number>();
  const consumableCostByItem = new Map<string, number>();
  for (const p of prepared) {
    if (p.kind === "RETAIL_PRODUCT") {
      const sim = stockSim.get(p.item.id)!;
      const costPaisa = stockOutValuePaisa(sim, p.qtyMilli);
      p.unitCostPaisa = sim.avgCostPaisa;
      p.costPaisa = costPaisa;
      cogsTotal += costPaisa;
      retailCostByItem.set(p.item.id, (retailCostByItem.get(p.item.id) ?? 0) + costPaisa);
      stockSim.set(p.item.id, nextStockState(sim, -p.qtyMilli, costPaisa));
    }
    for (const c of p.consumables) {
      const sim = stockSim.get(c.item.id)!;
      const costPaisa = stockOutValuePaisa(sim, c.qtyMilli);
      c.unitCostPaisa = sim.avgCostPaisa;
      c.costPaisa = costPaisa;
      consumablesCostTotal += costPaisa;
      consumableCostByItem.set(c.item.id, (consumableCostByItem.get(c.item.id) ?? 0) + costPaisa);
      stockSim.set(c.item.id, nextStockState(sim, -c.qtyMilli, costPaisa));
    }
  }
  if (cogsTotal > MAX_PAISA) throw new Error("Cost of goods is too large.");
  if (consumablesCostTotal > MAX_PAISA) throw new Error("Consumable cost is too large.");

  if (subtotalPaisa > MAX_PAISA) throw new Error("Bill subtotal is too large.");
  const maxBillDiscount = subtotalPaisa - lineDiscountTotal;
  if (discountPaisa > maxBillDiscount) throw new Error("Discount cannot be more than the subtotal.");
  const taxablePaisa = subtotalPaisa - lineDiscountTotal - discountPaisa;
  if (taxablePaisa <= 0) throw new Error("Bill total must be greater than zero.");

  // VAT is added on top of the taxable value (prices before VAT).
  const company = await tx.companyProfile.findUnique({ where: { id: 1 } });
  const vat = vatForTaxable(company, taxablePaisa);
  const vatPaisa = vat.vatPaisa;
  const totalPaisa = taxablePaisa + vatPaisa;
  if (totalPaisa > MAX_PAISA) throw new Error("Bill total is too large.");
  const totalDiscountPaisa = lineDiscountTotal + discountPaisa;

  // ---- Payments ----
  let cashTotal = 0;
  let creditTotal = 0;
  let walletTotal = 0;
  let bankFeeTotal = 0;
  const bankTotals = new Map<string, number>(); // gross amount per bank account
  const bankNetTotals = new Map<string, number>(); // gross minus provider fee per bank account
  type BankPaymentDraft = {
    bankAccountId: string;
    amountPaisa: number;
    feePaisa: number;
    provider: string | null;
    providerTxnId: string | null;
  };
  const bankPayments: BankPaymentDraft[] = [];
  let paymentSum = 0;
  if (!Array.isArray(payments) || payments.length === 0) {
    throw new Error("Add at least one payment.");
  }
  for (const p of payments) {
    if (!Number.isInteger(p.amountPaisa) || p.amountPaisa <= 0) {
      throw new Error("Each payment amount must be greater than zero.");
    }
    paymentSum += p.amountPaisa;
    if (p.mode === "CASH") cashTotal += p.amountPaisa;
    else if (p.mode === "CREDIT") creditTotal += p.amountPaisa;
    else if (p.mode === "WALLET") walletTotal += p.amountPaisa;
    else if (p.mode === "BANK") {
      if (!p.bankAccountId) throw new Error("Choose a bank account for the bank/QR payment.");
      const feePaisa = p.feePaisa ?? 0;
      if (!Number.isInteger(feePaisa) || feePaisa < 0) {
        throw new Error("Provider fee must be zero or more.");
      }
      if (feePaisa >= p.amountPaisa) {
        throw new Error("Provider fee must be less than the payment amount.");
      }
      const providerRaw = (p.provider ?? "").trim();
      if (providerRaw && !isProviderCode(providerRaw)) {
        throw new Error("Choose a valid QR / wallet provider.");
      }
      const provider = providerRaw || null;
      const providerTxnId = (p.providerTxnId ?? "").trim();
      if (providerTxnId.length > 60) {
        throw new Error("Provider transaction id must be at most 60 characters.");
      }
      if (providerTxnId && !provider) {
        throw new Error("Choose the QR / wallet provider for the transaction id.");
      }
      bankTotals.set(p.bankAccountId, (bankTotals.get(p.bankAccountId) ?? 0) + p.amountPaisa);
      bankNetTotals.set(
        p.bankAccountId,
        (bankNetTotals.get(p.bankAccountId) ?? 0) + p.amountPaisa - feePaisa,
      );
      bankFeeTotal += feePaisa;
      bankPayments.push({
        bankAccountId: p.bankAccountId,
        amountPaisa: p.amountPaisa,
        feePaisa,
        provider,
        providerTxnId: providerTxnId || null,
      });
    } else {
      throw new Error("Unknown payment mode.");
    }
  }
  if (paymentSum !== totalPaisa) {
    throw new Error("Payments must add up to the bill total.");
  }
  if (bankFeeTotal > MAX_PAISA) throw new Error("Provider fee is too large.");

  const bankMap = new Map<string, { id: string; name: string; accountId: string }>();
  for (const bankId of bankTotals.keys()) {
    const bank = await tx.bankAccount.findUnique({
      where: { id: bankId },
      include: { account: { select: { active: true } } },
    });
    if (!bank || !bank.active || !bank.account.active) {
      throw new Error("Choose an active bank account for the bank/QR payment.");
    }
    bankMap.set(bankId, { id: bank.id, name: bank.name, accountId: bank.accountId });
  }

  let customer: { id: string; name: string; creditLimitPaisa: number; creditDays: number } | null = null;
  if (customerId || creditTotal > 0 || walletTotal > 0) {
    if (!customerId) {
      throw new Error(
        creditTotal > 0
          ? "Choose a customer for a credit sale."
          : "Choose a customer to pay from wallet.",
      );
    }
    const c = await tx.customer.findUnique({
      where: { id: customerId },
      select: { id: true, name: true, active: true, creditLimitPaisa: true, creditDays: true },
    });
    if (!c) throw new Error("Customer not found.");
    if (!c.active) throw new Error(`${c.name} is inactive.`);
    customer = {
      id: c.id,
      name: c.name,
      creditLimitPaisa: c.creditLimitPaisa,
      creditDays: c.creditDays,
    };
  }
  if (creditTotal > 0 && customer && customer.creditLimitPaisa > 0) {
    const outstanding = await partyBalancePaisa(tx, {
      accountCode: CODES.RECEIVABLE,
      partyType: "CUSTOMER",
      partyId: customer.id,
    });
    if (outstanding + creditTotal > customer.creditLimitPaisa) {
      throw new Error(
        `Credit limit exceeded for ${customer.name}. Outstanding due is ${formatNPR(outstanding)}, limit is ${formatNPR(customer.creditLimitPaisa)}.`,
      );
    }
  }

  // Wallet balance check before any write.
  let walletBalanceBefore = 0;
  if (walletTotal > 0 && customer) {
    const wallet = await tx.customerWallet.findUnique({ where: { customerId: customer.id } });
    walletBalanceBefore = wallet?.balancePaisa ?? 0;
    if (walletTotal > walletBalanceBefore) {
      throw new Error(
        `${customer.name} has only ${formatNPR(walletBalanceBefore)} in wallet balance.`,
      );
    }
  }

  // ---- Discount approval ----
  // A discount above the shop threshold needs sales.discount_approval. The cashier can
  // have it from their role or a per-user grant, or a different user can approve with PIN.
  const cashier = await tx.user.findUnique({
    where: { id: cashierId },
    select: { id: true, role: true, username: true, active: true },
  });
  if (!cashier) throw new Error("Cashier not found.");
  if (!cashier.active) throw new Error("This user is inactive.");
  const discountThresholdPaisa = Math.max(0, company?.discountApprovalThresholdPaisa ?? 0);
  let approver: { id: string; username: string } | null = null;
  if (
    totalDiscountPaisa > discountThresholdPaisa &&
    !(await userHasPermissionWithClient(tx, cashier, "sales.discount_approval"))
  ) {
    const approverName = (input.managerUsername ?? "").trim().toLowerCase();
    const approverPin = (input.managerPin ?? "").trim();
    if (!approverName || !approverPin) {
      throw new DiscountApprovalError(
        "Discounts need approval. Enter the username and PIN of a user whose role can approve discounts.",
        {
          approverUserId: null,
          approverUsername: approverName || null,
          cashierUsername: cashier.username,
          reason: "Missing approver username or PIN",
        },
      );
    }
    const candidate = await tx.user.findUnique({
      where: { username: approverName },
      select: { id: true, username: true, role: true, active: true, pinHash: true },
    });
    if (!candidate || !candidate.active) {
      throw new DiscountApprovalError(
        "Discount approval failed. Check the approver username, PIN and role permission.",
        {
          approverUserId: candidate?.id ?? null,
          approverUsername: approverName,
          cashierUsername: cashier.username,
          reason: candidate ? "Inactive approver" : "Unknown approver username",
        },
      );
    }
    const block = await getDiscountApprovalBlock(tx, candidate.id);
    if (block.blocked) {
      const unit = block.minutesLeft === 1 ? "minute" : "minutes";
      throw new DiscountApprovalError(
        `Too many wrong approval PIN attempts. Try again in ${block.minutesLeft} ${unit}.`,
        {
          approverUserId: candidate.id,
          approverUsername: candidate.username,
          cashierUsername: cashier.username,
          reason: "Temporarily blocked",
        },
      );
    }
    if (!(await userHasPermissionWithClient(tx, candidate, "sales.discount_approval"))) {
      throw new DiscountApprovalError(
        "Discount approval failed. Check the approver username, PIN and role permission.",
        {
          approverUserId: candidate.id,
          approverUsername: candidate.username,
          cashierUsername: cashier.username,
          reason: "No discount approval permission",
        },
      );
    }
    if (!(await verifyPin(approverPin, candidate.pinHash))) {
      throw new DiscountApprovalError(
        "Discount approval failed. Check the approver username, PIN and role permission.",
        {
          approverUserId: candidate.id,
          approverUsername: candidate.username,
          cashierUsername: cashier.username,
          reason: "Wrong PIN",
        },
      );
    }
    approver = { id: candidate.id, username: candidate.username };
  }
  const approverUsername = approver?.username ?? null;

  // ---- Voucher lines ----
  const tillId = await accountIdByCode(tx, CODES.CASH_TILL);
  const arId = await accountIdByCode(tx, CODES.RECEIVABLE);
  const advancesId = await accountIdByCode(tx, CODES.CUSTOMER_ADVANCES);
  const vatId = vatPaisa > 0 ? await accountIdByCode(tx, CODES.TAX_PAYABLE) : null;
  const discountId = await accountIdByCode(tx, CODES.DISCOUNT_ALLOWED);
  const serviceRevId = await accountIdByCode(tx, CODES.SERVICE_REVENUE);
  const productRevId = await accountIdByCode(tx, CODES.PRODUCT_SALES);
  const cogsId = await accountIdByCode(tx, CODES.COGS_RETAIL);
  const inventoryRetailId = await accountIdByCode(tx, CODES.INVENTORY_RETAIL);
  const cogsConsumablesId =
    consumablesCostTotal > 0 ? await accountIdByCode(tx, CODES.COGS_CONSUMABLES) : null;
  const inventoryConsumablesId =
    consumablesCostTotal > 0 ? await accountIdByCode(tx, CODES.INVENTORY_CONSUMABLES) : null;
  const salariesId = commissionTotal > 0 ? await accountIdByCode(tx, CODES.SALARIES) : null;
  const commissionPayableId =
    commissionTotal > 0 ? await accountIdByCode(tx, CODES.COMMISSION_PAYABLE) : null;
  const bankChargesId =
    bankFeeTotal > 0 ? await accountIdByCode(tx, CODES.BANK_CHARGES) : null;

  const lines: VoucherLineInput[] = [];
  if (cashTotal > 0) lines.push({ accountId: tillId, debitPaisa: cashTotal, creditPaisa: 0 });
  for (const [bankId, netAmount] of bankNetTotals) {
    if (netAmount > 0) {
      lines.push({
        accountId: bankMap.get(bankId)!.accountId,
        debitPaisa: netAmount,
        creditPaisa: 0,
      });
    }
  }
  if (bankFeeTotal > 0 && bankChargesId) {
    lines.push({ accountId: bankChargesId, debitPaisa: bankFeeTotal, creditPaisa: 0 });
  }
  if (creditTotal > 0 && customer) {
    lines.push({
      accountId: arId,
      debitPaisa: creditTotal,
      creditPaisa: 0,
      partyType: "CUSTOMER",
      partyId: customer.id,
    });
  }
  if (walletTotal > 0 && customer) {
    lines.push({
      accountId: advancesId,
      debitPaisa: walletTotal,
      creditPaisa: 0,
      partyType: "CUSTOMER",
      partyId: customer.id,
    });
  }
  if (totalDiscountPaisa > 0) {
    lines.push({ accountId: discountId, debitPaisa: totalDiscountPaisa, creditPaisa: 0 });
  }
  if (serviceGross > 0) lines.push({ accountId: serviceRevId, debitPaisa: 0, creditPaisa: serviceGross });
  if (productGross > 0) lines.push({ accountId: productRevId, debitPaisa: 0, creditPaisa: productGross });
  if (vatPaisa > 0 && vatId) lines.push({ accountId: vatId, debitPaisa: 0, creditPaisa: vatPaisa });
  if (cogsTotal > 0) {
    lines.push({ accountId: cogsId, debitPaisa: cogsTotal, creditPaisa: 0 });
    lines.push({ accountId: inventoryRetailId, debitPaisa: 0, creditPaisa: cogsTotal });
  }
  if (consumablesCostTotal > 0 && cogsConsumablesId && inventoryConsumablesId) {
    lines.push({ accountId: cogsConsumablesId, debitPaisa: consumablesCostTotal, creditPaisa: 0 });
    lines.push({
      accountId: inventoryConsumablesId,
      debitPaisa: 0,
      creditPaisa: consumablesCostTotal,
    });
  }
  if (commissionTotal > 0 && salariesId && commissionPayableId) {
    lines.push({ accountId: salariesId, debitPaisa: commissionTotal, creditPaisa: 0 });
    // Credit commission payable per staff member so each person's unpaid commission is known.
    const commissionByStaff = new Map<string, number>();
    for (const p of prepared) {
      if (!p.staffId || p.commissionPaisa <= 0) continue;
      commissionByStaff.set(p.staffId, (commissionByStaff.get(p.staffId) ?? 0) + p.commissionPaisa);
    }
    for (const [staffId, amount] of commissionByStaff) {
      lines.push({
        accountId: commissionPayableId,
        debitPaisa: 0,
        creditPaisa: amount,
        partyType: "STAFF",
        partyId: staffId,
      });
    }
  }

  const dual = dualDate(adDate);
  const due =
    creditTotal > 0 && customer ? creditDueDate(dual.adDate, customer.creditDays) : null;
  const voucher = await postVoucher(tx, {
    type: "SALES",
    adDate: dual.adDate,
    narration: `POS sale - ${customer ? customer.name : "walk-in"}`,
    createdById: cashierId,
    lines,
  });

  const sale = await tx.sale.create({
    data: {
      invoiceNo: voucher.voucherNo,
      adDate: dual.adDate,
      bsDate: dual.bsDate,
      bsFiscalYear: dual.bsFiscalYear,
      dueDate: due?.dueDate ?? null,
      dueBsDate: due?.dueBsDate ?? null,
      customerId: customer?.id ?? null,
      cashierId,
      discountApprovedById: approver?.id ?? null,
      tillSessionId: session.id,
      voucherId: voucher.id,
      subtotalPaisa,
      discountPaisa,
      vatPaisa,
      vatRatePercent: vat.ratePercent,
      totalPaisa,
      costTotalPaisa: cogsTotal + consumablesCostTotal,
      notes: input.notes || null,
      payments: {
        create: [
          ...(cashTotal > 0 ? [{ mode: "CASH", amountPaisa: cashTotal, accountId: tillId }] : []),
          ...bankPayments.map((p) => ({
            mode: "BANK",
            amountPaisa: p.amountPaisa,
            accountId: bankMap.get(p.bankAccountId)!.accountId,
            bankAccountId: p.bankAccountId,
            provider: p.provider,
            providerTxnId: p.providerTxnId,
            feePaisa: p.feePaisa,
          })),
          ...(creditTotal > 0 ? [{ mode: "CREDIT", amountPaisa: creditTotal, accountId: arId }] : []),
          ...(walletTotal > 0
            ? [{ mode: "WALLET", amountPaisa: walletTotal, accountId: advancesId }]
            : []),
        ],
      },
    },
  });

  if (approver) {
    await audit(tx, {
      userId: approver.id,
      action: "DISCOUNT_APPROVAL",
      entity: "Sale",
      entityId: sale.id,
      details: `${approver.username} approved discount ${totalDiscountPaisa} paisa on ${voucher.voucherNo} for cashier ${cashier.username}`,
    });
  }

  for (const p of prepared) {
    const createdItem = await tx.saleItem.create({
      data: {
        saleId: sale.id,
        itemId: p.item.id,
        itemName: p.item.name,
        kind: p.kind,
        unit: p.item.unit,
        qtyMilli: p.qtyMilli,
        unitPricePaisa: p.unitPricePaisa,
        lineTotalPaisa: p.lineTotalPaisa,
        discountPaisa: p.discountPaisa,
        unitCostPaisa: p.unitCostPaisa,
        costPaisa: p.costPaisa,
        staffId: p.staffId,
        staffName: p.staffName,
        commissionRateBp: p.commissionRateBp,
        commissionPaisa: p.commissionPaisa,
      },
    });
    for (const c of p.consumables) {
      await tx.saleConsumable.create({
        data: {
          saleId: sale.id,
          saleItemId: createdItem.id,
          itemId: c.item.id,
          itemName: c.item.name,
          unit: c.item.unit,
          qtyMilli: c.qtyMilli,
          unitCostPaisa: c.unitCostPaisa,
          costPaisa: c.costPaisa,
        },
      });
    }
  }

  for (const [itemId, costPaisa] of retailCostByItem) {
    const qtyMilli = qtyByItem.get(itemId) ?? 0;
    if (qtyMilli <= 0) continue;
    const applied = await applyStockMovement(tx, {
      itemId,
      type: "SALE",
      category: "DELIVERED",
      qtyMilli: -qtyMilli,
      valuePaisa: costPaisa,
      unitCostPaisa: costPaisa === 0 ? 0 : averageCostFromValue(costPaisa, qtyMilli),
      voucherId: voucher.id,
      adDate: voucher.adDate,
      note: `Sale ${voucher.voucherNo}`,
      sourceType: "SALE",
      sourceId: sale.id,
      userId: cashierId,
    });
    await consumeBatchesFifo(tx, {
      itemId,
      qtyMilli,
      stockMovementId: applied.movement.id,
    });
  }
  for (const [itemId, qtyMilli] of consumableQtyByItem) {
    const costPaisa = consumableCostByItem.get(itemId) ?? 0;
    const applied = await applyStockMovement(tx, {
      itemId,
      type: "SALE",
      category: "DELIVERED",
      qtyMilli: -qtyMilli,
      valuePaisa: costPaisa,
      unitCostPaisa: costPaisa === 0 ? 0 : averageCostFromValue(costPaisa, qtyMilli),
      voucherId: voucher.id,
      adDate: voucher.adDate,
      note: `Sale ${voucher.voucherNo} - salon consumable use`,
      sourceType: "SALE",
      sourceId: sale.id,
      userId: cashierId,
    });
    await consumeBatchesFifo(tx, {
      itemId,
      qtyMilli,
      stockMovementId: applied.movement.id,
    });
  }

  if (walletTotal > 0 && customer) {
    const wallet = await tx.customerWallet.upsert({
      where: { customerId: customer.id },
      update: { balancePaisa: { decrement: walletTotal } },
      create: { customerId: customer.id, balancePaisa: -walletTotal },
    });
    await tx.walletTransaction.create({
      data: {
        customerId: customer.id,
        type: "REDEEM",
        amountPaisa: walletTotal,
        balanceAfterPaisa: wallet.balancePaisa,
        mode: "WALLET",
        note: `Paid for sale ${voucher.voucherNo}`,
        voucherId: voucher.id,
        adDate: dual.adDate,
        bsDate: dual.bsDate,
        bsFiscalYear: dual.bsFiscalYear,
        createdById: cashierId,
      },
    });
  }

  if (cashTotal > 0) {
    await tx.tillMovement.create({
      data: {
        tillSessionId: session.id,
        type: "CASH_SALE",
        amountPaisa: cashTotal,
        accountId: tillId,
        voucherId: voucher.id,
        note: `Sale ${voucher.voucherNo}`,
        adDate: dual.adDate,
        bsDate: dual.bsDate,
        bsFiscalYear: dual.bsFiscalYear,
        createdById: cashierId,
      },
    });
  }

  await audit(tx, {
    userId: cashierId,
    action: "SALE_POST",
    entity: "Sale",
    entityId: sale.id,
    details: `${voucher.voucherNo}: total ${totalPaisa} paisa, cash ${cashTotal}, bank ${[...bankTotals.values()].reduce((a, b) => a + b, 0)}, credit ${creditTotal}, wallet ${walletTotal}, discount ${totalDiscountPaisa}${approverUsername ? `, approved by ${approverUsername}` : ""}${vatPaisa > 0 ? `, VAT ${vatPaisa}` : ""}${consumablesCostTotal > 0 ? `, consumables cost ${consumablesCostTotal} paisa` : ""}${bankFeeTotal > 0 ? `, QR fees ${bankFeeTotal} paisa` : ""}${due ? `, due ${due.dueBsDate}` : ""}`,
  });

  return tx.sale.findUniqueOrThrow({
    where: { id: sale.id },
    include: {
      items: true,
      payments: true,
      voucher: { include: { lines: true } },
      customer: true,
      consumables: true,
    },
  });
}

/** Write a failed discount approval attempt outside the rolled-back sale transaction. */
async function recordDiscountApprovalFailure(info: DiscountApprovalFailureInfo) {
  const details = `${info.reason}; cashier @${info.cashierUsername}${
    info.approverUsername && !info.approverUserId ? `; approver username @${info.approverUsername}` : ""
  }`;
  try {
    await prisma.auditLog.create({
      data: {
        userId: info.approverUserId,
        action: "DISCOUNT_APPROVAL_FAILED",
        entity: info.approverUserId ? "User" : "DiscountApproval",
        entityId: info.approverUserId,
        details,
      },
    });
  } catch {
    // Keep the approval error even when the audit write fails.
  }
}

/**
 * Post one POS sale in its own transaction. Failed discount approval attempts are
 * written to the audit log after the sale transaction rolls back, so the wrong-PIN
 * count and the audit trail survive the failed attempt.
 */
export async function postSale(input: CreateSaleInput) {
  try {
    return await prisma.$transaction((tx) => createSale(tx, input));
  } catch (error) {
    if (error instanceof DiscountApprovalError) {
      await recordDiscountApprovalFailure(error.info);
    }
    throw error;
  }
}
