// Verification for service consumable tracking: base units, service links, POS usage,
// stock and cost deduction, partial returns, return reversal and sale reversal.
// All business checks run inside one transaction that is rolled back.

import { loadEnvFile } from "node:process";

try {
  loadEnvFile(".env");
} catch {
  // .env may already be loaded.
}

import { prisma, ensureWal } from "../src/lib/db";
import { CODES } from "../src/lib/coa";
import { BASE_UNITS, isBaseUnit } from "../src/lib/items";
import { syncServiceConsumables } from "../src/lib/service-consumables";
import { openTill } from "../src/lib/till-service";
import { createPurchase } from "../src/lib/purchases-service";
import { createSale } from "../src/lib/sales-service";
import { createSalesReturn } from "../src/lib/returns-service";
import { reversePostedVoucher } from "../src/lib/reversal-service";
import { importItemsCsv } from "../src/lib/setup-service";

let passed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

async function rejects(fn: () => Promise<unknown>, contains?: string): Promise<boolean> {
  try {
    await fn();
    return false;
  } catch (err) {
    if (!contains) return true;
    return err instanceof Error && err.message.toLowerCase().includes(contains.toLowerCase());
  }
}

class Rollback extends Error {}

async function main() {
  await ensureWal();

  section("Base units and validation helpers");
  check("base units are ml, g and pcs", BASE_UNITS.join(",") === "ml,g,pcs");
  check("ml is a base unit (case-insensitive)", isBaseUnit("ml") && isBaseUnit("ML"));
  check("g and pcs are base units", isBaseUnit("g") && isBaseUnit("pcs"));
  check("bottle and pack are not base units", !isBaseUnit("bottle") && !isBaseUnit("pack"));

  const before = {
    items: await prisma.item.count(),
    purchases: await prisma.purchase.count(),
    sales: await prisma.sale.count(),
    saleItems: await prisma.saleItem.count(),
    saleConsumables: await prisma.saleConsumable.count(),
    serviceConsumables: await prisma.serviceConsumable.count(),
    salesReturns: await prisma.salesReturn.count(),
    salesReturnConsumables: await prisma.salesReturnConsumable.count(),
    vouchers: await prisma.voucher.count(),
    voucherLines: await prisma.voucherLine.count(),
    tillSessions: await prisma.tillSession.count(),
    tillMovements: await prisma.tillMovement.count(),
    audits: await prisma.auditLog.count(),
    batches: await prisma.itemBatch.count(),
  };

  let rollbackError: unknown = null;
  try {
    await prisma.$transaction(
      async (tx) => {
        const admin = await tx.user.findUniqueOrThrow({ where: { username: "admin" } });
        const byCode = new Map((await tx.account.findMany()).map((a) => [a.code, a.id]));
        const acc = (code: string) => byCode.get(code)!;
        const voucherWithLines = (id: string) =>
          tx.voucher.findUniqueOrThrow({ where: { id }, include: { lines: true } });
        const balanced = (v: { lines: { debitPaisa: number; creditPaisa: number }[] }) =>
          v.lines.reduce((s, l) => s + l.debitPaisa, 0) ===
            v.lines.reduce((s, l) => s + l.creditPaisa, 0) &&
          v.lines.length >= 2;
        const hasLine = (
          v: { lines: { accountId: string; debitPaisa: number; creditPaisa: number }[] },
          accountId: string,
          debitPaisa: number,
          creditPaisa: number,
        ) =>
          v.lines.some(
            (l) =>
              l.accountId === accountId && l.debitPaisa === debitPaisa && l.creditPaisa === creditPaisa,
          );
        const accountNet = async (code: string) => {
          const rows = await tx.voucherLine.findMany({
            where: { account: { code } },
            select: { debitPaisa: true, creditPaisa: true },
          });
          return rows.reduce((s, l) => s + l.debitPaisa - l.creditPaisa, 0);
        };
        const itemRow = (id: string) => tx.item.findUniqueOrThrow({ where: { id } });

        // Keep these checks independent of the shop VAT setting and any open live till.
        await tx.companyProfile.update({ where: { id: 1 }, data: { billingType: "PAN", vatEnabled: false } });
        const existingOpen = await tx.tillSession.findFirst({ where: { status: "OPEN" } });
        if (!existingOpen) {
          await openTill(tx, { openingFloatPaisa: 0, openingDenomsJson: null, userId: admin.id });
        }

        // ---- Fixtures ----
        const vendor = await tx.vendor.create({ data: { name: "Consumable Test Vendor" } });
        const customer = await tx.customer.create({
          data: { name: "Consumable Test Customer", phone: "9800000099" },
        });
        const service = await tx.item.create({
          data: {
            kind: "SERVICE",
            name: "Verify Straightening",
            unit: "service",
            salePricePaisa: 200_000,
          },
        });
        const product = await tx.item.create({
          data: {
            kind: "RETAIL_PRODUCT",
            name: "Verify Retail Shampoo",
            unit: "pcs",
            salePricePaisa: 30_000,
            purchasePricePaisa: 10_000,
          },
        });
        const chemical = await tx.item.create({
          data: {
            kind: "SALON_CONSUMABLE",
            name: "Verify Chemical",
            unit: "ml",
            salePricePaisa: 0,
            purchasePricePaisa: 250,
          },
        });
        const salonShampoo = await tx.item.create({
          data: {
            kind: "SALON_CONSUMABLE",
            name: "Verify Salon Shampoo",
            unit: "ml",
            salePricePaisa: 0,
            purchasePricePaisa: 50,
          },
        });
        const badUnitConsumable = await tx.item.create({
          data: {
            kind: "SALON_CONSUMABLE",
            name: "Verify Bad Pack",
            unit: "bottle",
            salePricePaisa: 0,
            purchasePricePaisa: 100,
          },
        });

        // ---- Service links ----
        const savedLinks = await syncServiceConsumables(tx, {
          serviceItemId: service.id,
          links: [{ consumableItemId: chemical.id, defaultQtyMilli: 150_000 }],
          userId: admin.id,
        });
        const linkRows = await tx.serviceConsumable.findMany({ where: { serviceItemId: service.id } });
        check(
          "service link saves with default quantity",
          savedLinks.length === 1 &&
            linkRows.length === 1 &&
            linkRows[0].consumableItemId === chemical.id &&
            linkRows[0].defaultQtyMilli === 150_000,
        );
        check(
          "link change writes SERVICE_CONSUMABLE_UPDATE audit",
          (await tx.auditLog.count({
            where: {
              action: "SERVICE_CONSUMABLE_UPDATE",
              entityId: service.id,
              details: { contains: "Verify Chemical 150 ml" },
            },
          })) === 1,
        );
        check(
          "duplicate consumable link is rejected",
          await rejects(
            () =>
              syncServiceConsumables(tx, {
                serviceItemId: service.id,
                links: [
                  { consumableItemId: chemical.id, defaultQtyMilli: 1000 },
                  { consumableItemId: chemical.id, defaultQtyMilli: 2000 },
                ],
                userId: admin.id,
              }),
            "only once",
          ),
        );
        check(
          "retail product cannot be linked as a consumable",
          await rejects(
            () =>
              syncServiceConsumables(tx, {
                serviceItemId: service.id,
                links: [{ consumableItemId: product.id, defaultQtyMilli: 1000 }],
                userId: admin.id,
              }),
            "not a salon consumable",
          ),
        );
        check(
          "negative default quantity is rejected",
          await rejects(
            () =>
              syncServiceConsumables(tx, {
                serviceItemId: service.id,
                links: [{ consumableItemId: chemical.id, defaultQtyMilli: -1 }],
                userId: admin.id,
              }),
            "zero or more",
          ),
        );
        check(
          "consumables can be linked only to a service",
          await rejects(
            () =>
              syncServiceConsumables(tx, {
                serviceItemId: product.id,
                links: [{ consumableItemId: chemical.id, defaultQtyMilli: 1000 }],
                userId: admin.id,
              }),
            "only to a service item",
          ),
        );

        // ---- Base-unit guard on purchase and CSV import ----
        check(
          "purchase rejects a consumable with a non-base unit",
          await rejects(
            () =>
              createPurchase(tx, {
                vendorId: vendor.id,
                paymentMode: "CREDIT",
                lines: [{ itemId: badUnitConsumable.id, qtyMilli: 1000, unitCostPaisa: 100 }],
                userId: admin.id,
              }),
            "base unit",
          ),
        );
        const badCsv =
          "kind,name,unit,saleprice,purchaseprice\nSalon Consumable,Verify CSV Pack,bottle,0,10\n";
        check(
          "CSV item import rejects a non-base consumable unit",
          await rejects(() => importItemsCsv(tx, badCsv, admin.id), "base unit"),
        );

        // ---- Purchase stock ----
        await createPurchase(tx, {
          vendorId: vendor.id,
          supplierBillNo: "CON-1",
          paymentMode: "CREDIT",
          lines: [
            { itemId: product.id, qtyMilli: 10_000, unitCostPaisa: 10_000 }, // 10 pcs @ Rs 100
            { itemId: chemical.id, qtyMilli: 600_000, unitCostPaisa: 250 }, // 600 ml @ Rs 2.50
            { itemId: salonShampoo.id, qtyMilli: 1_000_000, unitCostPaisa: 50 }, // 1000 ml @ Rs 0.50
          ],
          userId: admin.id,
        });
        const chemAfterPurchase = await itemRow(chemical.id);
        const shampooAfterPurchase = await itemRow(salonShampoo.id);
        check(
          "purchase sets base-unit stock and per-ml cost (600 ml @ 250, 1000 ml @ 50)",
          chemAfterPurchase.stockQtyMilli === 600_000 &&
            chemAfterPurchase.avgCostPaisa === 250 &&
            shampooAfterPurchase.stockQtyMilli === 1_000_000 &&
            shampooAfterPurchase.avgCostPaisa === 50,
        );

        // ---- POS sale: service with actual usage + retail product in one bill ----
        const net5100BeforeSale = await accountNet(CODES.COGS_CONSUMABLES);
        const net1210BeforeSale = await accountNet(CODES.INVENTORY_CONSUMABLES);

        const sale1 = await createSale(tx, {
          cashierId: admin.id,
          customerId: customer.id,
          items: [
            {
              itemId: service.id,
              qtyMilli: 2000,
              consumables: [
                { itemId: chemical.id, qtyMilli: 250_000 }, // actual 250 ml
                { itemId: salonShampoo.id, qtyMilli: 100_000 }, // extra consumable, 100 ml
              ],
            },
            { itemId: product.id, qtyMilli: 1000 },
          ],
          discountPaisa: 0,
          payments: [{ mode: "CASH", amountPaisa: 430_000 }],
          notes: "Verify consumable sale",
        });
        const serviceLine1 = sale1.items.find((i) => i.kind === "SERVICE")!;
        const chemUsage = sale1.consumables.find((c) => c.itemId === chemical.id)!;
        const shampooUsage = sale1.consumables.find((c) => c.itemId === salonShampoo.id)!;
        check(
          "sale total and COGS include retail 10000 + consumables 67500",
          sale1.subtotalPaisa === 430_000 &&
            sale1.totalPaisa === 430_000 &&
            sale1.vatPaisa === 0 &&
            sale1.costTotalPaisa === 77_500,
          `${sale1.subtotalPaisa}/${sale1.totalPaisa}/${sale1.costTotalPaisa}`,
        );
        check(
          "service usage rows save item, ml quantity, unit cost, cost and service line link",
          sale1.consumables.length === 2 &&
            Boolean(chemUsage) &&
            Boolean(shampooUsage) &&
            chemUsage.saleItemId === serviceLine1.id &&
            chemUsage.itemName === "Verify Chemical" &&
            chemUsage.unit === "ml" &&
            chemUsage.qtyMilli === 250_000 &&
            chemUsage.unitCostPaisa === 250 &&
            chemUsage.costPaisa === 62_500 &&
            shampooUsage.saleItemId === serviceLine1.id &&
            shampooUsage.qtyMilli === 100_000 &&
            shampooUsage.unitCostPaisa === 50 &&
            shampooUsage.costPaisa === 5_000,
        );
        const saleVoucher = await voucherWithLines(sale1.voucherId);
        check("sale voucher is balanced", balanced(saleVoucher));
        check(
          "sale posts Dr 5100 / Cr 1210 67500 and retail COGS 5000/1200 10000",
          hasLine(saleVoucher, acc(CODES.COGS_CONSUMABLES), 67_500, 0) &&
            hasLine(saleVoucher, acc(CODES.INVENTORY_CONSUMABLES), 0, 67_500) &&
            hasLine(saleVoucher, acc(CODES.COGS_RETAIL), 10_000, 0) &&
            hasLine(saleVoucher, acc(CODES.INVENTORY_RETAIL), 0, 10_000) &&
            hasLine(saleVoucher, acc(CODES.SERVICE_REVENUE), 0, 400_000) &&
            hasLine(saleVoucher, acc(CODES.PRODUCT_SALES), 0, 30_000) &&
            hasLine(saleVoucher, acc(CODES.CASH_TILL), 430_000, 0),
        );
        const chemAfterSale = await itemRow(chemical.id);
        const shampooAfterSale = await itemRow(salonShampoo.id);
        const productAfterSale = await itemRow(product.id);
        check(
          "sale deducts exact stock: chemical 350 ml, salon shampoo 900 ml, product 9",
          chemAfterSale.stockQtyMilli === 350_000 &&
            shampooAfterSale.stockQtyMilli === 900_000 &&
            productAfterSale.stockQtyMilli === 9000,
          `${chemAfterSale.stockQtyMilli}/${shampooAfterSale.stockQtyMilli}/${productAfterSale.stockQtyMilli}`,
        );
        check(
          "5100 increases 67500 and 1210 decreases 67500 from the sale",
          (await accountNet(CODES.COGS_CONSUMABLES)) - net5100BeforeSale === 67_500 &&
            (await accountNet(CODES.INVENTORY_CONSUMABLES)) - net1210BeforeSale === -67_500,
        );
        check(
          "service itself still has no direct unit cost; revenue and commission fields stay normal",
          serviceLine1.unitCostPaisa === 0 &&
            serviceLine1.costPaisa === 0 &&
            serviceLine1.lineTotalPaisa === 400_000,
        );

        // ---- Sale validation errors ----
        check(
          "product line cannot carry consumables",
          await rejects(
            () =>
              createSale(tx, {
                cashierId: admin.id,
                items: [
                  {
                    itemId: product.id,
                    qtyMilli: 1000,
                    consumables: [{ itemId: chemical.id, qtyMilli: 1000 }],
                  },
                ],
                discountPaisa: 0,
                payments: [{ mode: "CASH", amountPaisa: 30_000 }],
              }),
            "only on service lines",
          ),
        );
        check(
          "retail product cannot be entered as a used consumable",
          await rejects(
            () =>
              createSale(tx, {
                cashierId: admin.id,
                items: [
                  {
                    itemId: service.id,
                    qtyMilli: 1000,
                    consumables: [{ itemId: product.id, qtyMilli: 1000 }],
                  },
                ],
                discountPaisa: 0,
                payments: [{ mode: "CASH", amountPaisa: 200_000 }],
              }),
            "not a salon consumable",
          ),
        );
        check(
          "zero used quantity is rejected",
          await rejects(
            () =>
              createSale(tx, {
                cashierId: admin.id,
                items: [
                  {
                    itemId: service.id,
                    qtyMilli: 1000,
                    consumables: [{ itemId: chemical.id, qtyMilli: 0 }],
                  },
                ],
                discountPaisa: 0,
                payments: [{ mode: "CASH", amountPaisa: 200_000 }],
              }),
            "greater than zero",
          ),
        );
        check(
          "duplicate consumable on one service line is rejected",
          await rejects(
            () =>
              createSale(tx, {
                cashierId: admin.id,
                items: [
                  {
                    itemId: service.id,
                    qtyMilli: 1000,
                    consumables: [
                      { itemId: chemical.id, qtyMilli: 1000 },
                      { itemId: chemical.id, qtyMilli: 2000 },
                    ],
                  },
                ],
                discountPaisa: 0,
                payments: [{ mode: "CASH", amountPaisa: 200_000 }],
              }),
            "twice",
          ),
        );
        check(
          "sale is rejected when consumable stock is short (needs 400 ml, has 350 ml)",
          await rejects(
            () =>
              createSale(tx, {
                cashierId: admin.id,
                items: [
                  {
                    itemId: service.id,
                    qtyMilli: 1000,
                    consumables: [{ itemId: chemical.id, qtyMilli: 400_000 }],
                  },
                ],
                discountPaisa: 0,
                payments: [{ mode: "CASH", amountPaisa: 200_000 }],
              }),
            "not enough stock",
          ),
        );

        // ---- Partial return 1 of 2 services ----
        const return1 = await createSalesReturn(tx, {
          saleId: sale1.id,
          lines: [{ saleItemId: serviceLine1.id, qtyMilli: 1000 }],
          refundMode: "CASH",
          userId: admin.id,
        });
        const return1Chem = return1.restoredConsumables.find((c) => c.itemId === chemical.id)!;
        const return1Shampoo = return1.restoredConsumables.find(
          (c) => c.itemId === salonShampoo.id,
        )!;
        check(
          "partial return 1 restores half usage: chemical 125 ml (31250), shampoo 50 ml (2500)",
          return1.restoredConsumables.length === 2 &&
            return1Chem.qtyMilli === 125_000 &&
            return1Chem.costPaisa === 31_250 &&
            return1Chem.unitCostPaisa === 250 &&
            return1Shampoo.qtyMilli === 50_000 &&
            return1Shampoo.costPaisa === 2_500 &&
            return1.restoredConsumables.reduce((s, c) => s + c.costPaisa, 0) === 33_750,
          JSON.stringify(return1.restoredConsumables),
        );
        check(
          "partial return 1 totals: refund 200000, restock cost 33750",
          return1.totalPaisa === 200_000 && return1.restockCostPaisa === 33_750,
          `${return1.totalPaisa}/${return1.restockCostPaisa}`,
        );
        const return1Voucher = await voucherWithLines(return1.voucherId);
        check(
          "return 1 voucher balanced; Dr 1210 / Cr 5100 33750; Dr 4000 / Cr 1000 200000",
          balanced(return1Voucher) &&
            hasLine(return1Voucher, acc(CODES.INVENTORY_CONSUMABLES), 33_750, 0) &&
            hasLine(return1Voucher, acc(CODES.COGS_CONSUMABLES), 0, 33_750) &&
            hasLine(return1Voucher, acc(CODES.SERVICE_REVENUE), 200_000, 0) &&
            hasLine(return1Voucher, acc(CODES.CASH_TILL), 0, 200_000),
        );
        const chemAfterReturn1 = await itemRow(chemical.id);
        const shampooAfterReturn1 = await itemRow(salonShampoo.id);
        check(
          "return 1 raises stock to chemical 475 ml and shampoo 950 ml; WAC stays 250/50",
          chemAfterReturn1.stockQtyMilli === 475_000 &&
            chemAfterReturn1.avgCostPaisa === 250 &&
            shampooAfterReturn1.stockQtyMilli === 950_000 &&
            shampooAfterReturn1.avgCostPaisa === 50,
          `${chemAfterReturn1.stockQtyMilli}/${chemAfterReturn1.avgCostPaisa}/${shampooAfterReturn1.stockQtyMilli}/${shampooAfterReturn1.avgCostPaisa}`,
        );

        // ---- Partial return 2 (remaining service) ----
        const return2 = await createSalesReturn(tx, {
          saleId: sale1.id,
          lines: [{ saleItemId: serviceLine1.id, qtyMilli: 1000 }],
          refundMode: "CASH",
          userId: admin.id,
        });
        const restoredChemTotal =
          return1Chem.qtyMilli +
          return2.restoredConsumables.find((c) => c.itemId === chemical.id)!.qtyMilli;
        const restoredChemCost =
          return1Chem.costPaisa +
          return2.restoredConsumables.find((c) => c.itemId === chemical.id)!.costPaisa;
        const restoredShampooTotal =
          return1Shampoo.qtyMilli +
          return2.restoredConsumables.find((c) => c.itemId === salonShampoo.id)!.qtyMilli;
        const restoredShampooCost =
          return1Shampoo.costPaisa +
          return2.restoredConsumables.find((c) => c.itemId === salonShampoo.id)!.costPaisa;
        check(
          "full return across two partials restores exact recorded usage and cost",
          restoredChemTotal === 250_000 &&
            restoredChemCost === 62_500 &&
            restoredShampooTotal === 100_000 &&
            restoredShampooCost === 5_000,
          `${restoredChemTotal}/${restoredChemCost}/${restoredShampooTotal}/${restoredShampooCost}`,
        );
        const chemAfterReturn2 = await itemRow(chemical.id);
        const shampooAfterReturn2 = await itemRow(salonShampoo.id);
        check(
          "stock and WAC back to purchase levels after full return",
          chemAfterReturn2.stockQtyMilli === 600_000 &&
            chemAfterReturn2.avgCostPaisa === 250 &&
            shampooAfterReturn2.stockQtyMilli === 1_000_000 &&
            shampooAfterReturn2.avgCostPaisa === 50,
          `${chemAfterReturn2.stockQtyMilli}/${shampooAfterReturn2.stockQtyMilli}`,
        );
        const return2Voucher = await voucherWithLines(return2.voucherId);
        check(
          "return 2 voucher balanced and 5100/1210 net back to pre-sale levels",
          balanced(return2Voucher) &&
            (await accountNet(CODES.COGS_CONSUMABLES)) === net5100BeforeSale &&
            (await accountNet(CODES.INVENTORY_CONSUMABLES)) === net1210BeforeSale,
        );
        check(
          "over-return of a service is rejected",
          await rejects(
            () =>
              createSalesReturn(tx, {
                saleId: sale1.id,
                lines: [{ saleItemId: serviceLine1.id, qtyMilli: 1000 }],
                refundMode: "CASH",
                userId: admin.id,
              }),
            "still be returned",
          ),
        );
        check(
          "sale return lines and restored usage rows are saved",
          return1.lines.length === 1 &&
            return2.lines.length === 1 &&
            (await tx.salesReturnConsumable.count({ where: { salesReturnId: return1.id } })) === 2 &&
            (await tx.salesReturnConsumable.count({ where: { salesReturnId: return2.id } })) === 2,
        );

        // ---- Reverse a return, then return again ----
        const sale3 = await createSale(tx, {
          cashierId: admin.id,
          items: [
            {
              itemId: service.id,
              qtyMilli: 1000,
              consumables: [{ itemId: chemical.id, qtyMilli: 100_000 }],
            },
          ],
          discountPaisa: 0,
          payments: [{ mode: "CASH", amountPaisa: 200_000 }],
        });
        const sale3Line = sale3.items[0];
        const return3 = await createSalesReturn(tx, {
          saleId: sale3.id,
          lines: [{ saleItemId: sale3Line.id, qtyMilli: 1000 }],
          refundMode: "CASH",
          userId: admin.id,
        });
        check(
          "sale 3 full return restores 100 ml at recorded cost 25000",
          return3.restoredConsumables.length === 1 &&
            return3.restoredConsumables[0].qtyMilli === 100_000 &&
            return3.restoredConsumables[0].costPaisa === 25_000 &&
            (await itemRow(chemical.id)).stockQtyMilli === 600_000,
        );
        const net5100AfterSale3 = await accountNet(CODES.COGS_CONSUMABLES);
        await reversePostedVoucher(tx, { voucherId: return3.voucherId, userId: admin.id });
        const chemAfterReturnReversal = await itemRow(chemical.id);
        check(
          "reversing a sales return removes restored consumables and restores cost",
          chemAfterReturnReversal.stockQtyMilli === 500_000 &&
            chemAfterReturnReversal.avgCostPaisa === 250 &&
            (await accountNet(CODES.COGS_CONSUMABLES)) === net5100AfterSale3 + 25_000,
          `${chemAfterReturnReversal.stockQtyMilli}/${await accountNet(CODES.COGS_CONSUMABLES)}/${net5100AfterSale3}`,
        );
        const return3Again = await createSalesReturn(tx, {
          saleId: sale3.id,
          lines: [{ saleItemId: sale3Line.id, qtyMilli: 1000 }],
          refundMode: "CASH",
          userId: admin.id,
        });
        check(
          "return can be posted again after its voucher is reversed",
          return3Again.restoredConsumables.length === 1 &&
            return3Again.restoredConsumables[0].qtyMilli === 100_000 &&
            (await itemRow(chemical.id)).stockQtyMilli === 600_000,
        );

        // ---- Reverse a sale with consumables ----
        const net5100BeforeSale4 = await accountNet(CODES.COGS_CONSUMABLES);
        const sale4 = await createSale(tx, {
          cashierId: admin.id,
          items: [
            {
              itemId: service.id,
              qtyMilli: 1000,
              consumables: [{ itemId: chemical.id, qtyMilli: 80_000 }],
            },
          ],
          discountPaisa: 0,
          payments: [{ mode: "CASH", amountPaisa: 200_000 }],
        });
        const chemAfterSale4 = await itemRow(chemical.id);
        check(
          "sale 4 deducts 80 ml at cost 20000",
          chemAfterSale4.stockQtyMilli === 520_000 &&
            (await accountNet(CODES.COGS_CONSUMABLES)) - net5100BeforeSale4 === 20_000,
        );
        const reversedSale4 = await reversePostedVoucher(tx, {
          voucherId: sale4.voucherId,
          userId: admin.id,
        });
        const chemAfterSaleReversal = await itemRow(chemical.id);
        const reversalVoucher = await voucherWithLines(reversedSale4.reversal.id);
        check(
          "reversing a sale puts consumables back and reverses 5100/1210",
          chemAfterSaleReversal.stockQtyMilli === 600_000 &&
            chemAfterSaleReversal.avgCostPaisa === 250 &&
            (await accountNet(CODES.COGS_CONSUMABLES)) === net5100BeforeSale4 &&
            balanced(reversalVoucher) &&
            hasLine(reversalVoucher, acc(CODES.INVENTORY_CONSUMABLES), 20_000, 0) &&
            hasLine(reversalVoucher, acc(CODES.COGS_CONSUMABLES), 0, 20_000),
          `${chemAfterSaleReversal.stockQtyMilli}/${await accountNet(CODES.COGS_CONSUMABLES)}/${net5100BeforeSale4}`,
        );

        throw new Rollback();
      },
      { timeout: 30_000 },
    );
  } catch (err) {
    if (!(err instanceof Rollback)) rollbackError = err;
  }
  if (rollbackError) throw rollbackError;

  section("Rollback and audit checks");
  const after = {
    items: await prisma.item.count(),
    purchases: await prisma.purchase.count(),
    sales: await prisma.sale.count(),
    saleItems: await prisma.saleItem.count(),
    saleConsumables: await prisma.saleConsumable.count(),
    serviceConsumables: await prisma.serviceConsumable.count(),
    salesReturns: await prisma.salesReturn.count(),
    salesReturnConsumables: await prisma.salesReturnConsumable.count(),
    vouchers: await prisma.voucher.count(),
    voucherLines: await prisma.voucherLine.count(),
    tillSessions: await prisma.tillSession.count(),
    tillMovements: await prisma.tillMovement.count(),
    audits: await prisma.auditLog.count(),
    batches: await prisma.itemBatch.count(),
  };
  check(
    "database is back at baseline after rollback",
    JSON.stringify(after) === JSON.stringify(before),
    `${JSON.stringify(before)} vs ${JSON.stringify(after)}`,
  );

  console.log(`\n${passed} checks passed, ${failures.length} failed.`);
  if (failures.length > 0) {
    console.error("Failures:");
    for (const f of failures) console.error(`  - ${f}`);
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
