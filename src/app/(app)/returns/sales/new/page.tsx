import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatBsReadable } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SalesReturnForm } from "../../return-forms";

export const metadata: Metadata = { title: "New Sales Return" };

export default async function NewSalesReturnPage({
  searchParams,
}: {
  searchParams: Promise<{ saleId?: string }>;
}) {
  await requireUser();
  const { saleId } = await searchParams;

  if (!saleId) {
    const sales = await prisma.sale.findMany({
      where: { voucher: { status: { not: "REVERSED" } } },
      orderBy: { createdAt: "desc" },
      take: 30,
      include: {
        customer: { select: { name: true } },
        _count: { select: { items: true } },
      },
    });
    return (
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">New sales return</h1>
          <p className="text-sm text-muted-foreground">Choose the bill that has items coming back.</p>
        </div>
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Recent bills</CardTitle>
            <CardDescription>Only posted, non-reversed bills are listed.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {sales.length === 0 ? (
              <p className="px-6 py-10 text-center text-sm text-muted-foreground">
                No bills available for return.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="px-4 py-2 font-medium">Bill no.</th>
                      <th className="px-4 py-2 font-medium">Date</th>
                      <th className="px-4 py-2 font-medium">Customer</th>
                      <th className="px-4 py-2 text-right font-medium">Total</th>
                      <th className="px-4 py-2 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sales.map((s) => (
                      <tr key={s.id} className="border-t last:border-b-0">
                        <td className="whitespace-nowrap px-4 py-2 font-mono text-xs font-semibold">
                          {s.invoiceNo}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2 text-xs">{formatBsReadable(s.bsDate)} BS</td>
                        <td className="px-4 py-2 text-xs">{s.customer?.name ?? "Walk-in"}</td>
                        <td className="px-4 py-2 text-right font-mono text-xs">{formatNPR(s.totalPaisa)}</td>
                        <td className="px-4 py-2 text-right">
                          <Button asChild size="sm" variant="outline">
                            <Link href={`/returns/sales/new?saleId=${s.id}`}>Return items</Link>
                          </Button>
                        </td>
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

  const sale = await prisma.sale.findUnique({
    where: { id: saleId },
    include: {
      customer: { select: { name: true } },
      voucher: { select: { status: true } },
      items: { orderBy: { id: "asc" }, include: { consumables: true } },
      salesReturns: {
        where: { voucher: { status: { not: "REVERSED" } } },
        include: { lines: true },
      },
    },
  });

  const banks = await prisma.bankAccount.findMany({
    where: { active: true, account: { active: true } },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">Sales return</h1>
          <p className="text-sm text-muted-foreground">Partial or full return against one bill.</p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/returns">All returns</Link>
        </Button>
      </div>
      {!sale ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            Bill not found.{" "}
            <Link href="/returns/sales/new" className="text-primary hover:underline">
              Choose another bill
            </Link>
          </CardContent>
        </Card>
      ) : sale.voucher.status === "REVERSED" ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            Bill {sale.invoiceNo} is reversed. Returns cannot be posted against a reversed bill.
          </CardContent>
        </Card>
      ) : (
        <>
          <SalesReturnForm
            sale={{
              id: sale.id,
              invoiceNo: sale.invoiceNo,
              bsDate: formatBsReadable(sale.bsDate),
              totalPaisa: sale.totalPaisa,
              customerName: sale.customer?.name ?? null,
            }}
            hasCustomer={Boolean(sale.customerId)}
            banks={banks}
            lines={sale.items.map((item) => {
              const returned = sale.salesReturns
                .flatMap((r) => r.lines)
                .filter((l) => l.saleItemId === item.id)
                .reduce((s, l) => s + l.qtyMilli, 0);
              return {
                id: item.id,
                itemName: item.itemName,
                kind: item.kind,
                unit: item.unit,
                qtyMilli: item.qtyMilli,
                returnableMilli: Math.max(0, item.qtyMilli - returned),
                unitPricePaisa: item.unitPricePaisa,
                lineTotalPaisa: item.lineTotalPaisa,
                discountPaisa: item.discountPaisa,
                consumables: item.consumables.map((c) => ({
                  itemName: c.itemName,
                  unit: c.unit,
                  qtyMilli: c.qtyMilli,
                  costPaisa: c.costPaisa,
                })),
              };
            })}
          />
          <p className="text-xs text-muted-foreground">
            <Badge variant="secondary">Accounting</Badge> Only Restock returns put products and
            consumables back into stock at their recorded cost. Hold aside and Write off returns
            refund the customer but do not add stock. VAT and discounts are reversed in proportion
            to the returned quantity.
          </p>
        </>
      )}
    </div>
  );
}
