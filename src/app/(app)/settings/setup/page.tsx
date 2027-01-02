import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, FileUp } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatBsReadable } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CsvImportForm, OpeningBalancesForm } from "./setup-forms";

export const metadata: Metadata = { title: "Setup & Opening Balances" };

export default async function SetupPage({
  searchParams,
}: {
  searchParams: Promise<{
    saved?: string;
    kind?: string;
    created?: string;
    skipped?: string;
    action?: string;
  }>;
}) {
  await requirePermission("admin.settings");
  const { saved, kind, created, skipped, action } = await searchParams;

  const [customers, vendors, items, openingVouchers, counts] = await Promise.all([
    prisma.customer.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, phone: true },
    }),
    prisma.vendor.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, phone: true },
    }),
    prisma.item.findMany({
      where: { active: true, kind: { in: ["RETAIL_PRODUCT", "SALON_CONSUMABLE"] } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, sku: true, unit: true, stockQtyMilli: true, avgCostPaisa: true },
    }),
    prisma.voucher.findMany({
      where: { type: "OPENING" },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { id: true, voucherNo: true, bsDate: true, totalPaisa: true, narration: true },
    }),
    Promise.all([prisma.customer.count(), prisma.vendor.count(), prisma.item.count()]),
  ]);

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Setup &amp; Opening Balances</h1>
          <p className="max-w-3xl text-sm text-muted-foreground">
            Import master lists from CSV and load opening dues, payables and stock once so
            statements, aging, credit limits and stock value start correct.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/settings/setup?action=opening" scroll={false}>
              Opening balances
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/settings/setup?action=import&kind=customers" scroll={false}>
              <FileUp className="h-4 w-4" /> Import customers
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/settings/setup?action=import&kind=vendors" scroll={false}>
              <FileUp className="h-4 w-4" /> Import vendors
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/settings/setup?action=import&kind=items" scroll={false}>
              <FileUp className="h-4 w-4" /> Import items
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/settings/year-end">Year-end close</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/settings">Back to settings</Link>
          </Button>
        </div>
      </div>

      {saved === "opening" && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> Opening balances posted. One OPENING
          voucher moved dues, payables, stock and Owner&apos;s Capital.
        </div>
      )}
      {saved === "import" && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> Imported {created ?? "0"} {kind ?? "rows"}
          {Number(skipped ?? 0) > 0 ? `, skipped ${skipped} existing row(s)` : ""}.
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Customers</p>
            <p className="text-2xl font-bold">{counts[0]}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Vendors</p>
            <p className="text-2xl font-bold">{counts[1]}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Items</p>
            <p className="text-2xl font-bold">{counts[2]}</p>
          </CardContent>
        </Card>
      </div>

      <OpeningBalancesForm
        customers={customers}
        vendors={vendors}
        items={items}
        open={action === "opening"}
      />
      <CsvImportForm
        kind="customers"
        title="Customers"
        description="Name and phone are required. Credit limit is in rupees."
        columns="name,phone,address,creditlimit,notes"
        sample="Sita Rai,9800000000,Kathmandu,5000,Regular"
        open={action === "import" && kind === "customers"}
      />
      <CsvImportForm
        kind="vendors"
        title="Vendors"
        description="Name is required. Contact person and phone are optional."
        columns="name,contactperson,phone,address,notes"
        sample="Himalaya Beauty Supply,Ramesh,9811111111,Kathmandu,"
        open={action === "import" && kind === "vendors"}
      />
      <CsvImportForm
        kind="items"
        title="Items & services"
        description="Kind: Service, Retail Product or Salon Consumable. Prices in rupees. Blank SKU is generated (SRV-, PRD- or CON-)."
        columns="kind,name,unit,saleprice,purchaseprice,sku,barcode,reorderlevel,notes"
        sample="Retail Product,Facial Cleanser,pcs,850,600,FC-01,,5,"
        open={action === "import" && kind === "items"}
      />

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Opening vouchers posted</CardTitle>
            <Badge variant="secondary">{openingVouchers.length}</Badge>
          </div>
          <CardDescription>
            Opening balances are posted as OPENING vouchers (prefix OPN) and cannot be edited; use a
            journal or reversal for corrections.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {openingVouchers.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-muted-foreground">
              No opening voucher has been posted yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Voucher</th>
                    <th className="px-3 py-1.5 font-medium">Date</th>
                    <th className="px-3 py-1.5 font-medium">Narration</th>
                    <th className="px-3 py-1.5 text-right font-medium">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {openingVouchers.map((v) => (
                    <tr key={v.id} className="border-t last:border-b-0">
                      <td className="px-3 py-1.5 font-mono text-xs font-semibold">{v.voucherNo}</td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-xs">
                        {formatBsReadable(v.bsDate)} BS
                      </td>
                      <td className="px-3 py-1.5 text-xs">{v.narration ?? "—"}</td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">{formatNPR(v.totalPaisa)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
