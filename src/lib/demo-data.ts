// Practice / demo data helpers. These functions take the caller's transaction.
// - clearPracticeData: remove all business data and practice history. Keep users, shop profile,
//   chart of accounts (system accounts only), and backup configuration.
// - seedDemoData: load the small salon demo set (services, consumables, product, parties, staff,
//   purchase, service links and an open till). Refuses to run on a non-empty database.
// - resetDemoData: clear, then seed fresh demo data.

import { nepalToday } from "@/lib/dates";
import { accountIdByCode, audit, type Tx } from "@/lib/accounting/post";
import { CODES } from "@/lib/coa";
import { createPurchase } from "@/lib/purchases-service";
import { syncServiceConsumables } from "@/lib/service-consumables";
import { createStaff } from "@/lib/staff-service";
import { openTill } from "@/lib/till-service";

export const DEMO_SKUS = [
  "SRV-HS",
  "SRV-HC",
  "PRD-SH200",
  "CON-HS",
  "CON-SS",
] as const;

export type ClearSummary = {
  sales: number;
  purchases: number;
  returns: number;
  vouchers: number;
  items: number;
  customers: number;
  vendors: number;
  staff: number;
  tills: number;
  accountsRemoved: number;
  auditsRemoved: number;
};

export type DemoSeedSummary = {
  items: number;
  links: number;
  purchaseNo: string;
  tillSessionNo: string;
  ids: {
    serviceHairStraightening: string;
    serviceHairCut: string;
    productShampoo: string;
    consumableChemical: string;
    consumableShampooRefill: string;
    customer: string;
    vendor: string;
    staff: string;
  };
};

/**
 * Delete all business records and practice history in dependency order.
 * Keeps users, the shop profile, backup settings, and system accounts. Non-system accounts are
 * removed and the remaining system accounts get their opening balances reset to zero.
 */
export async function clearPracticeData(
  tx: Tx,
  input: { userId: string; backupName?: string | null },
): Promise<ClearSummary> {
  // Returns and sale consumables first: they point at sale lines, sale consumables and items.
  await tx.salesReturnConsumable.deleteMany();
  await tx.salesReturnLine.deleteMany();
  const returnsOut = await tx.salesReturn.deleteMany();
  await tx.saleConsumable.deleteMany();
  await tx.salePayment.deleteMany();
  await tx.saleItem.deleteMany();
  const sales = await tx.sale.deleteMany();

  // Purchase returns point at purchase lines and purchases.
  await tx.purchaseReturnLine.deleteMany();
  const purchaseReturns = await tx.purchaseReturn.deleteMany();
  await tx.purchaseLine.deleteMany();
  const purchases = await tx.purchase.deleteMany();

  // Payroll and academy documents reference staff, students, batches and vouchers.
  await tx.feeAdjustment.deleteMany();
  await tx.studentFeeReceipt.deleteMany();
  await tx.enrollment.deleteMany();
  await tx.batch.deleteMany();
  await tx.course.deleteMany();
  await tx.student.deleteMany();
  await tx.payrollLine.deleteMany();
  await tx.payrollRun.deleteMany();
  await tx.staffPayment.deleteMany();
  await tx.staffAdvanceRepayment.deleteMany();
  await tx.staffAdvance.deleteMany();
  await tx.staffSalaryRevision.deleteMany();

  // Stock ledger rows reference items, vouchers and users.
  await tx.stockBatchMovement.deleteMany();
  await tx.stockMovement.deleteMany();

  // Other documents that reference vouchers, parties, items, staff or tills.
  await tx.dueReceipt.deleteMany();
  await tx.vendorPayment.deleteMany();
  await tx.stockAdjustment.deleteMany();
  await tx.stocktakeLine.deleteMany();
  await tx.stocktake.deleteMany();
  await tx.walletTransaction.deleteMany();
  await tx.customerWallet.deleteMany();
  await tx.appointment.deleteMany();
  await tx.itemBatch.deleteMany();
  await tx.fiscalYearClose.deleteMany();
  await tx.fiscalYear.updateMany({ data: { status: "OPEN", closedAt: null } });
  await tx.serviceConsumable.deleteMany();
  await tx.paymentSettlement.deleteMany();
  await tx.vatReturn.deleteMany();
  await tx.itemPriceHistory.deleteMany();
  await tx.itemSkuHistory.deleteMany();
  await tx.tillMovement.deleteMany();
  const tills = await tx.tillSession.deleteMany();

  // Vouchers are immutable in normal use. This is the practice reset path, so clear the
  // reversal links first, then lines, then the vouchers themselves.
  await tx.voucher.updateMany({ data: { reversedById: null } });
  await tx.voucherLine.deleteMany();
  const vouchers = await tx.voucher.deleteMany();

  // Masters and accounts.
  await tx.bankAccount.deleteMany();
  const customers = await tx.customer.deleteMany();
  const vendors = await tx.vendor.deleteMany();
  const staff = await tx.staff.deleteMany();
  const items = await tx.item.deleteMany();
  await tx.category.deleteMany();
  const accountsRemoved = await tx.account.deleteMany({ where: { isSystem: false } });
  await tx.account.updateMany({ where: { isSystem: true }, data: { openingBalancePaisa: 0 } });

  // Practice audit history.
  const audits = await tx.auditLog.deleteMany();

  const summary: ClearSummary = {
    sales: sales.count,
    purchases: purchases.count,
    returns: returnsOut.count + purchaseReturns.count,
    vouchers: vouchers.count,
    items: items.count,
    customers: customers.count,
    vendors: vendors.count,
    staff: staff.count,
    tills: tills.count,
    accountsRemoved: accountsRemoved.count,
    auditsRemoved: audits.count,
  };

  await audit(tx, {
    userId: input.userId,
    action: "DEMO_CLEAR",
    entity: "Database",
    details:
      `Cleared practice data: ${summary.sales} sales, ${summary.purchases} purchases, ` +
      `${summary.returns} returns, ${summary.items} items, ${summary.customers} customers, ` +
      `${summary.vendors} vendors, ${summary.staff} staff, ${summary.tills} tills, ` +
      `${summary.vouchers} vouchers (safety backup: ${input.backupName ?? "none"})`,
  });

  return summary;
}

/**
 * Load the demo set. Runs only on an empty business database so a reset or a fresh install
 * always gets the same clean starting point.
 */
export async function seedDemoData(
  tx: Tx,
  input: { userId: string },
): Promise<DemoSeedSummary> {
  const { userId } = input;

  const [
    existingDemo,
    itemCount,
    customerCount,
    vendorCount,
    staffCount,
    purchaseCount,
    saleCount,
    voucherCount,
    courseCount,
    batchCount,
    studentCount,
    payrollCount,
  ] = await Promise.all([
    tx.item.findFirst({ where: { sku: { in: [...DEMO_SKUS] } }, select: { name: true } }),
    tx.item.count(),
    tx.customer.count(),
    tx.vendor.count(),
    tx.staff.count(),
    tx.purchase.count(),
    tx.sale.count(),
    tx.voucher.count(),
    tx.course.count(),
    tx.batch.count(),
    tx.student.count(),
    tx.payrollRun.count(),
  ]);
  if (existingDemo) {
    throw new Error(`Demo data is already present (${existingDemo.name}). Use reset to replace it.`);
  }
  if (
    itemCount +
      customerCount +
      vendorCount +
      staffCount +
      purchaseCount +
      saleCount +
      voucherCount +
      courseCount +
      batchCount +
      studentCount +
      payrollCount >
    0
  ) {
    throw new Error("The database is not empty. Use reset to clear practice data and load fresh demo data.");
  }

  // Demo posts a purchase and an opening till voucher dated today. A user-created open
  // fiscal year must cover today; demo never creates one from the calendar.
  const today = nepalToday();
  const fy = await tx.fiscalYear.findFirst({
    where: { startAdDate: { lte: today }, endAdDate: { gte: today } },
    orderBy: { startAdDate: "asc" },
    select: { name: true, status: true },
  });
  if (!fy) {
    throw new Error(
      "No fiscal year covers today. Create the fiscal year in Settings → Fiscal years before loading demo data.",
    );
  }
  if (fy.status === "CLOSED") {
    throw new Error(`Fiscal year ${fy.name} is closed. Create or open a fiscal year for today first.`);
  }

  // ---- Items ----
  const hs = await tx.item.create({
    data: {
      kind: "SERVICE",
      name: "Hair Straightening",
      sku: "SRV-HS",
      unit: "service",
      salePricePaisa: 250_000,
      notes: "Demo service. Uses straightening chemical and salon shampoo.",
    },
  });
  await audit(tx, {
    userId,
    action: "DEMO_SEED",
    entity: "Item",
    entityId: hs.id,
    details: "SERVICE Hair Straightening",
  });

  const hc = await tx.item.create({
    data: {
      kind: "SERVICE",
      name: "Hair Cut",
      sku: "SRV-HC",
      unit: "service",
      salePricePaisa: 50_000,
      notes: "Demo service.",
    },
  });
  await audit(tx, {
    userId,
    action: "DEMO_SEED",
    entity: "Item",
    entityId: hc.id,
    details: "SERVICE Hair Cut",
  });

  const product = await tx.item.create({
    data: {
      kind: "RETAIL_PRODUCT",
      name: "Shampoo 200 ml",
      sku: "PRD-SH200",
      unit: "bottle",
      salePricePaisa: 65_000,
      purchasePricePaisa: 40_000,
      reorderLevelMilli: 3_000,
      notes: "Demo retail product for resale.",
    },
  });
  await audit(tx, {
    userId,
    action: "DEMO_SEED",
    entity: "Item",
    entityId: product.id,
    details: "RETAIL_PRODUCT Shampoo 200 ml",
  });

  const chemical = await tx.item.create({
    data: {
      kind: "SALON_CONSUMABLE",
      name: "Straightening chemical",
      sku: "CON-HS",
      unit: "ml",
      purchasePricePaisa: 250,
      reorderLevelMilli: 100_000,
      notes: "Demo salon consumable, base unit ml. One 600 ml pack costs Rs 1,500.",
    },
  });
  await audit(tx, {
    userId,
    action: "DEMO_SEED",
    entity: "Item",
    entityId: chemical.id,
    details: "SALON_CONSUMABLE Straightening chemical (ml)",
  });

  const shampooRefill = await tx.item.create({
    data: {
      kind: "SALON_CONSUMABLE",
      name: "Salon shampoo refill",
      sku: "CON-SS",
      unit: "ml",
      purchasePricePaisa: 50,
      reorderLevelMilli: 200_000,
      notes: "Demo salon consumable, base unit ml. One 1,000 ml refill costs Rs 500.",
    },
  });
  await audit(tx, {
    userId,
    action: "DEMO_SEED",
    entity: "Item",
    entityId: shampooRefill.id,
    details: "SALON_CONSUMABLE Salon shampoo refill (ml)",
  });

  // ---- Parties and staff ----
  const vendor = await tx.vendor.create({
    data: {
      name: "Demo Suppliers",
      contactPerson: "Ramesh",
      phone: "9800000002",
      address: "Kathmandu",
      notes: "Demo vendor.",
    },
  });
  await audit(tx, {
    userId,
    action: "DEMO_SEED",
    entity: "Vendor",
    entityId: vendor.id,
    details: "Demo Suppliers",
  });

  const customer = await tx.customer.create({
    data: {
      name: "Demo Customer",
      phone: "9800000001",
      address: "Kathmandu",
      notes: "Demo customer.",
    },
  });
  await audit(tx, {
    userId,
    action: "DEMO_SEED",
    entity: "Customer",
    entityId: customer.id,
    details: "Demo Customer",
  });

  const staff = await createStaff(tx, {
    name: "Sita Sharma",
    phone: "9800000003",
    commissionRateBp: 1_000,
    userId,
  });

  // ---- Service links: Hair Straightening uses 150 ml chemical and 50 ml shampoo ----
  await syncServiceConsumables(tx, {
    serviceItemId: hs.id,
    links: [
      { consumableItemId: chemical.id, defaultQtyMilli: 150_000 },
      { consumableItemId: shampooRefill.id, defaultQtyMilli: 50_000 },
    ],
    userId,
  });

  // ---- Opening stock purchase on credit ----
  const purchaseResult = await createPurchase(tx, {
    vendorId: vendor.id,
    supplierBillNo: "DEMO-BILL-1",
    paymentMode: "CREDIT",
    lines: [
      { itemId: product.id, qtyMilli: 5_000, unitCostPaisa: 40_000 },
      { itemId: chemical.id, qtyMilli: 600_000, unitCostPaisa: 250 },
      { itemId: shampooRefill.id, qtyMilli: 1_000_000, unitCostPaisa: 50 },
    ],
    notes: "Demo stock: shampoo bottles, straightening chemical 600 ml, salon shampoo 1000 ml",
    userId,
  });

  // ---- Open till with a Rs 2,000 float from Owner's Capital ----
  const capitalId = await accountIdByCode(tx, CODES.CAPITAL);
  const till = await openTill(tx, {
    openingFloatPaisa: 200_000,
    openingDenomsJson: null,
    sourceAccountId: capitalId,
    userId,
  });

  await audit(tx, {
    userId,
    action: "DEMO_SEED",
    entity: "Database",
    details:
      `Demo data loaded: 5 items, 2 service links, 1 customer, 1 vendor, 1 staff, ` +
      `purchase ${purchaseResult.purchase.purchaseNo}, open till ${till.sessionNo}`,
  });

  return {
    items: 5,
    links: 2,
    purchaseNo: purchaseResult.purchase.purchaseNo,
    tillSessionNo: till.sessionNo,
    ids: {
      serviceHairStraightening: hs.id,
      serviceHairCut: hc.id,
      productShampoo: product.id,
      consumableChemical: chemical.id,
      consumableShampooRefill: shampooRefill.id,
      customer: customer.id,
      vendor: vendor.id,
      staff: staff.id,
    },
  };
}

/** Clear all practice data and load fresh demo data in the same transaction. */
export async function resetDemoData(
  tx: Tx,
  input: { userId: string; backupName?: string | null },
): Promise<{ cleared: ClearSummary; demo: DemoSeedSummary }> {
  const cleared = await clearPracticeData(tx, input);
  const demo = await seedDemoData(tx, { userId: input.userId });
  await audit(tx, {
    userId: input.userId,
    action: "DEMO_RESET",
    entity: "Database",
    details:
      `Reset to demo data: ${demo.items} items, ${demo.links} service links, ` +
      `purchase ${demo.purchaseNo}, open till ${demo.tillSessionNo} ` +
      `(safety backup: ${input.backupName ?? "none"})`,
  });
  return { cleared, demo };
}
