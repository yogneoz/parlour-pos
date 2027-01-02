import type { Metadata } from "next";
import Link from "next/link";
import { CreditCard, Receipt } from "lucide-react";
import { requirePermission, userHasPermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatDualDate, nepalToday } from "@/lib/dates";
import { isExpiredOn } from "@/lib/expiry";
import { vatSettingsFromCompany } from "@/lib/tax";
import { listUsersWithPermission } from "@/lib/permission-service";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type {
  PosApprover,
  PosBank,
  PosBatch,
  PosConsumable,
  PosConsumableDefault,
  PosCustomer,
  PosItem,
  PosStaff,
} from "@/lib/pos-types";
import { PosTerminal } from "./pos-terminal";

export const metadata: Metadata = { title: "POS Billing" };

export default async function PosPage() {
  const user = await requirePermission("sales.pos");
  const today = nepalToday();

  const [
    openTill,
    itemRows,
    consumableRows,
    serviceLinkRows,
    customerRows,
    bankRows,
    staffRows,
    walletRows,
    company,
    batchRows,
    approverRows,
  ] = await Promise.all([
    prisma.tillSession.findFirst({ where: { status: "OPEN" }, select: { sessionNo: true } }),
    prisma.item.findMany({
      where: { active: true, kind: { in: ["SERVICE", "RETAIL_PRODUCT"] } },
      orderBy: [{ kind: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        kind: true,
        unit: true,
        salePricePaisa: true,
        stockQtyMilli: true,
        sku: true,
        barcode: true,
        supplierItemCode: true,
        skuHistory: { select: { sku: true }, orderBy: { changedAt: "desc" } },
        category: { select: { id: true, name: true } },
      },
    }),
    prisma.item.findMany({
      where: { active: true, kind: "SALON_CONSUMABLE" },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        sku: true,
        barcode: true,
        supplierItemCode: true,
        skuHistory: { select: { sku: true }, orderBy: { changedAt: "desc" } },
        unit: true,
        stockQtyMilli: true,
      },
    }),
    prisma.serviceConsumable.findMany({
      where: {
        serviceItem: { active: true, kind: "SERVICE" },
        consumableItem: { active: true, kind: "SALON_CONSUMABLE" },
      },
      orderBy: [{ createdAt: "asc" }],
      select: { serviceItemId: true, consumableItemId: true, defaultQtyMilli: true },
    }),
    prisma.customer.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, phone: true, creditLimitPaisa: true, creditDays: true },
    }),
    prisma.bankAccount.findMany({
      where: { active: true, account: { active: true } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, bankName: true },
    }),
    prisma.staff.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, commissionRateBp: true },
    }),
    prisma.customerWallet.findMany({ select: { customerId: true, balancePaisa: true } }),
    prisma.companyProfile.findUnique({
      where: { id: 1 },
      select: {
        billingType: true,
        vatEnabled: true,
        vatRatePercent: true,
        discountApprovalThresholdPaisa: true,
      },
    }),
    prisma.itemBatch.findMany({
      where: { remainingQtyMilli: { gt: 0 } },
      orderBy: [{ createdAt: "asc" }],
    }),
    listUsersWithPermission("sales.discount_approval"),
  ]);

  const batchesByItem = new Map<string, PosBatch[]>();
  for (const b of batchRows) {
    const list = batchesByItem.get(b.itemId) ?? [];
    list.push({
      id: b.id,
      batchNo: b.batchNo,
      expiryDate: b.expiryDate ? b.expiryDate.toISOString() : null,
      expiryBsDate: b.expiryBsDate,
      remainingQtyMilli: b.remainingQtyMilli,
      expired: isExpiredOn(b.expiryDate, today),
    });
    batchesByItem.set(b.itemId, list);
  }

  const consumables: PosConsumable[] = consumableRows.map((c) => ({
    id: c.id,
    name: c.name,
    sku: c.sku,
    oldSkus: c.skuHistory.map((h) => h.sku),
    supplierItemCode: c.supplierItemCode,
    barcode: c.barcode,
    unit: c.unit,
    stockQtyMilli: c.stockQtyMilli,
    batches: batchesByItem.get(c.id) ?? [],
  }));

  const linksByService = new Map<string, PosConsumableDefault[]>();
  for (const link of serviceLinkRows) {
    const list = linksByService.get(link.serviceItemId) ?? [];
    list.push({ consumableItemId: link.consumableItemId, defaultQtyMilli: link.defaultQtyMilli });
    linksByService.set(link.serviceItemId, list);
  }
  const items: PosItem[] = itemRows.map((i) => {
    const kind = i.kind === "RETAIL_PRODUCT" ? "RETAIL_PRODUCT" : "SERVICE";
    return {
      id: i.id,
      name: i.name,
      kind,
      unit: i.unit,
      salePricePaisa: i.salePricePaisa,
      stockQtyMilli: i.stockQtyMilli,
      sku: i.sku,
      oldSkus: i.skuHistory.map((h) => h.sku),
      supplierItemCode: i.supplierItemCode,
      barcode: i.barcode,
      categoryId: i.category?.id ?? null,
      categoryName: i.category?.name ?? null,
      consumables: kind === "SERVICE" ? (linksByService.get(i.id) ?? []) : [],
      batches: kind === "RETAIL_PRODUCT" ? (batchesByItem.get(i.id) ?? []) : [],
    };
  });
  const walletByCustomer = new Map(walletRows.map((w) => [w.customerId, w.balancePaisa]));
  const customers: PosCustomer[] = customerRows.map((c) => ({
    ...c,
    walletBalancePaisa: walletByCustomer.get(c.id) ?? 0,
  }));
  const banks: PosBank[] = bankRows;
  const staff: PosStaff[] = staffRows;
  const approvers: PosApprover[] = approverRows;
  const discountThresholdPaisa = Math.max(0, company?.discountApprovalThresholdPaisa ?? 0);
  const vat = vatSettingsFromCompany(company);

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">POS Billing</h1>
          <p className="text-sm text-muted-foreground">
            {formatDualDate(today)} · Services and retail products, with cash, bank/QR,
            credit, wallet or split payments.
            {vat.enabled
              ? ` Prices are before VAT (${vat.ratePercent}%).`
              : " Billing type: PAN — no VAT is added."}
          </p>
        </div>
        <Button asChild variant="outline">
          <Link href="/sales">
            <Receipt className="h-4 w-4" />
            Sales &amp; receipts
          </Link>
        </Button>
      </div>

      {!openTill ? (
        <Card className="border-dashed">
          <CardHeader className="items-center text-center">
            <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-lg bg-accent text-primary">
              <CreditCard className="h-6 w-6" />
            </div>
            <CardTitle>Open the till to start billing</CardTitle>
            <CardDescription>
              No till session is open. Enter the opening cash float on the Till &amp; Day page, then
              come back to bill.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center">
            <Button asChild>
              <Link href="/till">Go to Till &amp; Day</Link>
            </Button>
          </CardContent>
        </Card>
      ) : items.length === 0 ? (
        <Card className="border-dashed">
          <CardHeader className="items-center text-center">
            <CardTitle>No items to sell yet</CardTitle>
            <CardDescription>
              Add services and retail products in Items &amp; Services. Retail products also need a
              purchase entry so they have stock.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center gap-2">
            <Button asChild>
              <Link href="/masters/items?edit=new">Add item</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/purchases/new">New purchase</Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <PosTerminal
          tillSessionNo={openTill.sessionNo}
          items={items}
          consumables={consumables}
          customers={customers}
          banks={banks}
          staff={staff}
          vat={vat}
          canApproveDiscounts={await userHasPermission(user, "sales.discount_approval")}
          discountThresholdPaisa={discountThresholdPaisa}
          approvers={approvers}
        />
      )}
    </div>
  );
}
