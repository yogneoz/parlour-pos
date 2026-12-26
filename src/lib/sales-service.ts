// POS sale posting. Runs inside the caller's Prisma transaction so stock, voucher,
// sale, payments and till movement commit together or not at all.

import { CODES } from "@/lib/coa";
import { dualDate, nepalToday } from "@/lib/dates";
import { MAX_PAISA, formatNPR } from "@/lib/money";
import { formatQtyFromMilli } from "@/lib/quantity";
import { accountIdByCode, audit, postVoucher, type Tx } from "@/lib/accounting/post";
import { partyBalancePaisa } from "@/lib/accounting/parties";
import { qtyValuePaisa } from "@/lib/accounting/inventory";
import type { VoucherLineInput } from "@/lib/accounting/voucher";

export type SalePaymentInput = {
  mode: "CASH" | "BANK" | "CREDIT";
  amountPaisa: number;
  bankAccountId?: string | null;
};

export type CreateSaleInput = {
  cashierId: string;
  customerId?: string | null;
  items: Array<{ itemId: string; qtyMilli: number }>;
  discountPaisa: number;
  payments: SalePaymentInput[];
  notes?: string | null;
  adDate?: Date;
};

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

  // Merge duplicate item lines from the cart.
  const merged = new Map<string, number>();
  for (const line of rawItems) {
    if (!line.itemId) throw new Error("An item line is missing its item.");
    if (!Number.isInteger(line.qtyMilli) || line.qtyMilli <= 0) {
      throw new Error("Item quantity must be greater than zero.");
    }
    merged.set(line.itemId, (merged.get(line.itemId) ?? 0) + line.qtyMilli);
  }

  const itemRows = await tx.item.findMany({ where: { id: { in: [...merged.keys()] } } });
  const itemById = new Map(itemRows.map((i) => [i.id, i]));

  type Prepared = {
    item: (typeof itemRows)[number];
    kind: "SERVICE" | "RETAIL_PRODUCT";
    qtyMilli: number;
    unitPricePaisa: number;
    lineTotalPaisa: number;
    unitCostPaisa: number;
    costPaisa: number;
  };
  const prepared: Prepared[] = [];
  let subtotalPaisa = 0;
  let serviceGross = 0;
  let productGross = 0;
  let cogsTotal = 0;

  for (const [itemId, qtyMilli] of merged) {
    const item = itemById.get(itemId);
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
    if (item.kind === "RETAIL_PRODUCT" && qtyMilli > item.stockQtyMilli) {
      throw new Error(
        `Not enough stock for ${item.name}. In stock: ${formatQtyFromMilli(item.stockQtyMilli)} ${item.unit}.`,
      );
    }

    const unitPricePaisa = item.salePricePaisa;
    const lineTotalPaisa = qtyValuePaisa(qtyMilli, unitPricePaisa);
    const unitCostPaisa = item.kind === "RETAIL_PRODUCT" ? item.avgCostPaisa : 0;
    const costPaisa = item.kind === "RETAIL_PRODUCT" ? qtyValuePaisa(qtyMilli, unitCostPaisa) : 0;

    prepared.push({
      item,
      kind: item.kind,
      qtyMilli,
      unitPricePaisa,
      lineTotalPaisa,
      unitCostPaisa,
      costPaisa,
    });
    subtotalPaisa += lineTotalPaisa;
    if (item.kind === "SERVICE") serviceGross += lineTotalPaisa;
    else productGross += lineTotalPaisa;
    cogsTotal += costPaisa;
  }

  if (subtotalPaisa > MAX_PAISA) throw new Error("Bill subtotal is too large.");
  if (discountPaisa > subtotalPaisa) throw new Error("Discount cannot be more than the subtotal.");
  const totalPaisa = subtotalPaisa - discountPaisa;
  if (totalPaisa <= 0) throw new Error("Bill total must be greater than zero.");
  if (totalPaisa > MAX_PAISA) throw new Error("Bill total is too large.");

  // ---- Payments ----
  let cashTotal = 0;
  let creditTotal = 0;
  const bankTotals = new Map<string, number>();
  let paymentSum = 0;
  for (const p of payments) {
    if (!Number.isInteger(p.amountPaisa) || p.amountPaisa <= 0) {
      throw new Error("Each payment amount must be greater than zero.");
    }
    paymentSum += p.amountPaisa;
    if (p.mode === "CASH") cashTotal += p.amountPaisa;
    else if (p.mode === "CREDIT") creditTotal += p.amountPaisa;
    else if (p.mode === "BANK") {
      if (!p.bankAccountId) throw new Error("Choose a bank account for the bank/QR payment.");
      bankTotals.set(p.bankAccountId, (bankTotals.get(p.bankAccountId) ?? 0) + p.amountPaisa);
    } else {
      throw new Error("Unknown payment mode.");
    }
  }
  if (paymentSum !== totalPaisa) {
    throw new Error("Payments must add up to the bill total.");
  }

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

  let customer: { id: string; name: string; creditLimitPaisa: number } | null = null;
  if (customerId || creditTotal > 0) {
    if (!customerId) throw new Error("Choose a customer for a credit sale.");
    const c = await tx.customer.findUnique({
      where: { id: customerId },
      select: { id: true, name: true, active: true, creditLimitPaisa: true },
    });
    if (!c) throw new Error("Customer not found.");
    if (!c.active) throw new Error(`${c.name} is inactive.`);
    customer = { id: c.id, name: c.name, creditLimitPaisa: c.creditLimitPaisa };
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

  // ---- Voucher lines ----
  const tillId = await accountIdByCode(tx, CODES.CASH_TILL);
  const arId = await accountIdByCode(tx, CODES.RECEIVABLE);
  const discountId = await accountIdByCode(tx, CODES.DISCOUNT_ALLOWED);
  const serviceRevId = await accountIdByCode(tx, CODES.SERVICE_REVENUE);
  const productRevId = await accountIdByCode(tx, CODES.PRODUCT_SALES);
  const cogsId = await accountIdByCode(tx, CODES.COGS_RETAIL);
  const inventoryRetailId = await accountIdByCode(tx, CODES.INVENTORY_RETAIL);

  const lines: VoucherLineInput[] = [];
  if (cashTotal > 0) lines.push({ accountId: tillId, debitPaisa: cashTotal, creditPaisa: 0 });
  for (const [bankId, amount] of bankTotals) {
    lines.push({ accountId: bankMap.get(bankId)!.accountId, debitPaisa: amount, creditPaisa: 0 });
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
  if (discountPaisa > 0) lines.push({ accountId: discountId, debitPaisa: discountPaisa, creditPaisa: 0 });
  if (serviceGross > 0) lines.push({ accountId: serviceRevId, debitPaisa: 0, creditPaisa: serviceGross });
  if (productGross > 0) lines.push({ accountId: productRevId, debitPaisa: 0, creditPaisa: productGross });
  if (cogsTotal > 0) {
    lines.push({ accountId: cogsId, debitPaisa: cogsTotal, creditPaisa: 0 });
    lines.push({ accountId: inventoryRetailId, debitPaisa: 0, creditPaisa: cogsTotal });
  }

  const dual = dualDate(adDate);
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
      customerId: customer?.id ?? null,
      cashierId,
      tillSessionId: session.id,
      voucherId: voucher.id,
      subtotalPaisa,
      discountPaisa,
      totalPaisa,
      costTotalPaisa: cogsTotal,
      notes: input.notes || null,
      items: {
        create: prepared.map((p) => ({
          itemId: p.item.id,
          itemName: p.item.name,
          kind: p.kind,
          unit: p.item.unit,
          qtyMilli: p.qtyMilli,
          unitPricePaisa: p.unitPricePaisa,
          lineTotalPaisa: p.lineTotalPaisa,
          unitCostPaisa: p.unitCostPaisa,
          costPaisa: p.costPaisa,
        })),
      },
      payments: {
        create: [
          ...(cashTotal > 0 ? [{ mode: "CASH", amountPaisa: cashTotal, accountId: tillId }] : []),
          ...[...bankTotals].map(([bankId, amount]) => ({
            mode: "BANK",
            amountPaisa: amount,
            accountId: bankMap.get(bankId)!.accountId,
            bankAccountId: bankId,
          })),
          ...(creditTotal > 0 ? [{ mode: "CREDIT", amountPaisa: creditTotal, accountId: arId }] : []),
        ],
      },
    },
    include: { items: true, payments: true, voucher: { include: { lines: true } }, customer: true },
  });

  for (const p of prepared) {
    if (p.kind === "RETAIL_PRODUCT") {
      await tx.item.update({
        where: { id: p.item.id },
        data: { stockQtyMilli: { decrement: p.qtyMilli } },
      });
    }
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
    details: `${voucher.voucherNo}: total ${totalPaisa} paisa, cash ${cashTotal}, bank ${[...bankTotals.values()].reduce((a, b) => a + b, 0)}, credit ${creditTotal}`,
  });

  return sale;
}
