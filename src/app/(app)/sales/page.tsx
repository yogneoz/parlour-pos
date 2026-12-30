import type { Metadata } from "next";
import Link from "next/link";
import { Plus, Receipt } from "lucide-react";
import { requireUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatBsReadable } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { paymentModeLabel } from "@/lib/sales";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { pageOffset, parsePage } from "@/lib/pagination";

export const metadata: Metadata = { title: "Sales" };

export default async function SalesPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  await requireUser();
  const { page: pageParam } = await searchParams;
  const page = parsePage(pageParam);
  const PAGE_SIZE = 50;

  const [sales, totalSales] = await Promise.all([
    prisma.sale.findMany({
    orderBy: { createdAt: "desc" },
    skip: pageOffset(page, PAGE_SIZE),
    take: PAGE_SIZE,
    include: {
      customer: { select: { name: true } },
      cashier: { select: { name: true } },
      payments: { include: { bankAccount: { select: { name: true } } } },
      voucher: { select: { status: true } },
    },
    }),
    prisma.sale.count(),
  ]);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">Sales &amp; Receipts</h1>
          <p className="text-sm text-muted-foreground">
            Recent POS bills. Reprint any bill on 80mm thermal or A4 paper.
          </p>
        </div>
        <Button asChild>
          <Link href="/pos">
            <Plus className="h-4 w-4" />
            New sale (POS)
          </Link>
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Latest bills</CardTitle>
            <Badge variant="secondary">{totalSales}</Badge>
          </div>
          <CardDescription>
            Posted sales cannot be edited. Use{" "}
            <Link href="/returns" className="font-medium text-primary hover:underline">
              Return items
            </Link>{" "}
            for a partial or full return, or{" "}
            <Link href="/reversals" className="font-medium text-primary hover:underline">
              Voucher Reversal
            </Link>{" "}
            to cancel a whole bill.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {sales.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-12 text-center text-sm text-muted-foreground">
              <Receipt className="h-8 w-8 text-muted-foreground/50" />
              No sales yet. Open the till and make your first bill in POS Billing.
            </div>
          ) : (
            <>
              <div className="divide-y xl:hidden">
                {sales.map((s) => (
                  <div key={s.id} className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-1.5 font-mono text-xs font-semibold">
                          <span className="break-all">{s.invoiceNo}</span>
                          {s.voucher.status === "REVERSED" ? (
                            <Badge variant="muted">Reversed</Badge>
                          ) : null}
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {formatBsReadable(s.bsDate)} BS · {s.bsFiscalYear}
                        </p>
                      </div>
                      <p className="shrink-0 font-mono text-sm font-semibold">
                        {formatNPR(s.totalPaisa)}
                      </p>
                    </div>
                    <p className="text-xs">
                      <span className="text-muted-foreground">Customer: </span>
                      <span className="break-words">{s.customer?.name ?? "Walk-in"}</span>
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button asChild variant="outline" size="sm">
                        <Link href={`/receipt/${s.id}?size=80`}>80mm</Link>
                      </Button>
                      <Button asChild variant="outline" size="sm">
                        <Link href={`/receipt/${s.id}?size=a4`}>A4</Link>
                      </Button>
                      {s.voucher.status !== "REVERSED" ? (
                        <Button asChild variant="outline" size="sm">
                          <Link href={`/returns/sales/new?saleId=${s.id}`}>Return items</Link>
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
              <div className="hidden overflow-x-auto xl:block">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="px-4 py-2 font-medium">Bill no.</th>
                      <th className="px-4 py-2 font-medium">Date</th>
                      <th className="px-4 py-2 font-medium">Customer</th>
                      <th className="hidden px-4 py-2 font-medium md:table-cell">Cashier</th>
                      <th className="hidden px-4 py-2 font-medium lg:table-cell">Payment</th>
                      <th className="px-4 py-2 text-right font-medium">Total</th>
                      <th className="px-4 py-2 text-right font-medium">Receipt</th>
                      <th className="px-4 py-2 text-right font-medium">Return</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sales.map((s) => (
                      <tr key={s.id} className="border-t last:border-b-0">
                        <td className="whitespace-nowrap px-4 py-2 font-mono text-xs font-semibold">
                          {s.invoiceNo}
                          {s.voucher.status === "REVERSED" ? (
                            <Badge variant="muted" className="ml-2 align-middle">
                              Reversed
                            </Badge>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2 text-xs">
                          {formatBsReadable(s.bsDate)} BS
                          <span className="block text-[11px] text-muted-foreground">
                            {s.bsFiscalYear}
                          </span>
                        </td>
                        <td className="px-4 py-2 text-xs">{s.customer?.name ?? "Walk-in"}</td>
                        <td className="hidden px-4 py-2 text-xs md:table-cell">{s.cashier.name}</td>
                        <td className="hidden px-4 py-2 text-xs lg:table-cell">
                          {s.payments
                            .map((p) => paymentModeLabel(p.mode, p.bankAccount?.name))
                            .join(" + ")}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-xs font-semibold">
                          {formatNPR(s.totalPaisa)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2 text-right text-xs">
                          <Button asChild variant="ghost" size="sm">
                            <Link href={`/receipt/${s.id}?size=80`}>80mm</Link>
                          </Button>
                          <Button asChild variant="ghost" size="sm">
                            <Link href={`/receipt/${s.id}?size=a4`}>A4</Link>
                          </Button>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2 text-right text-xs">
                          {s.voucher.status !== "REVERSED" ? (
                            <Button asChild variant="outline" size="sm">
                              <Link href={`/returns/sales/new?saleId=${s.id}`}>Return items</Link>
                            </Button>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          <Pagination
            page={page}
            totalItems={totalSales}
            pageSize={PAGE_SIZE}
            basePath="/sales"
            itemLabel="bills"
          />
        </CardContent>
      </Card>
    </div>
  );
}
