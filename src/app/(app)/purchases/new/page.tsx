import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatAdDate, nepalToday } from "@/lib/dates";
import { vatSettingsFromCompany } from "@/lib/tax";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PurchaseForm } from "../purchase-form";

export const metadata: Metadata = { title: "New Purchase" };

export default async function NewPurchasePage() {
  await requirePermission("purchases.entry");

  const [vendors, items, banks, company] = await Promise.all([
    prisma.vendor.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, phone: true, creditDays: true },
    }),
    prisma.item.findMany({
      where: { active: true, kind: { in: ["RETAIL_PRODUCT", "SALON_CONSUMABLE"] } },
      orderBy: [{ kind: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        sku: true,
        barcode: true,
        kind: true,
        unit: true,
        purchasePricePaisa: true,
        stockQtyMilli: true,
        avgCostPaisa: true,
        requireBatchExpiry: true,
        shelfLifeDays: true,
        supplierItemCode: true,
        skuHistory: { select: { sku: true }, orderBy: { changedAt: "desc" } },
      },
    }),
    prisma.bankAccount.findMany({
      where: { active: true, account: { active: true }, type: { not: "QR_SETTLEMENT" } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.companyProfile.findUnique({
      where: { id: 1 },
      select: { billingType: true, vatEnabled: true, vatRatePercent: true },
    }),
  ]);

  const vat = vatSettingsFromCompany(company);

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">New Purchase</h1>
          <p className="text-sm text-muted-foreground">
            Record a vendor bill. Stock and weighted average cost update for products and salon consumables. Buy consumables in their base unit (ml, g or pcs).
            {vat.enabled
              ? ` Input VAT (${vat.ratePercent}%) is added on top of the bill.`
              : " Billing type: PAN — no input VAT is added."}
          </p>
        </div>
        <Button asChild variant="outline">
          <Link href="/purchases">
            <ArrowLeft className="h-4 w-4" />
            Back to purchases
          </Link>
        </Button>
      </div>

      {vendors.length === 0 ? (
        <Card className="border-dashed">
          <CardHeader className="items-center text-center">
            <CardTitle>Add a vendor first</CardTitle>
            <CardDescription>A purchase bill needs a vendor from the vendor directory.</CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center">
            <Button asChild>
              <Link href="/masters/vendors?edit=new">Add vendor</Link>
            </Button>
          </CardContent>
        </Card>
      ) : items.length === 0 ? (
        <Card className="border-dashed">
          <CardHeader className="items-center text-center">
            <CardTitle>Add a product or salon consumable first</CardTitle>
            <CardDescription>Services are not purchased into stock. Add a retail product or consumable item.</CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center">
            <Button asChild>
              <Link href="/masters/items?edit=new">Add item</Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Purchase bill</CardTitle>
            <CardDescription>
              Credit adds to Accounts Payable (vendor). Cash needs an open till and appears as cash out.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <PurchaseForm
              vendors={vendors}
              items={items}
              banks={banks}
              defaultDate={formatAdDate(nepalToday())}
              vat={vat}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
