import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, Plus, ShoppingBag } from "lucide-react";
import { requireUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatAdReadable, formatBsReadable, nepalToday } from "@/lib/dates";
import { overdueDays } from "@/lib/credit";
import { formatNPR } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { pageOffset, parsePage } from "@/lib/pagination";

export const metadata: Metadata = { title: "Purchases" };

const MODE_LABEL: Record<string, string> = {
  CREDIT: "Credit (payable)",
  CASH: "Cash",
  BANK: "Bank / QR",
};

function paymentLabel(paymentMode: string, bankName?: string | null) {
  return paymentMode === "BANK" && bankName
    ? `${MODE_LABEL.BANK} - ${bankName}`
    : (MODE_LABEL[paymentMode] ?? paymentMode);
}

export default async function PurchasesPage({
  searchParams,
}: {
  searchParams: Promise<{ created?: string; page?: string }>;
}) {
  await requireUser();
  const { created, page: pageParam } = await searchParams;
  const today = nepalToday();
  const page = parsePage(pageParam);
  const PAGE_SIZE = 40;

  const [purchases, totalPurchases] = await Promise.all([
    prisma.purchase.findMany({
    orderBy: { createdAt: "desc" },
    skip: pageOffset(page, PAGE_SIZE),
    take: PAGE_SIZE,
    include: {
      vendor: { select: { name: true } },
      bankAccount: { select: { name: true } },
      createdBy: { select: { name: true } },
      voucher: { select: { status: true } },
      _count: { select: { lines: true } },
    },
    }),
    prisma.purchase.count(),
  ]);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">Purchases</h1>
          <p className="text-sm text-muted-foreground">
            Vendor purchase bills. Credit bills create vendor payables; cash and bank bills settle at once.
          </p>
        </div>
        <Button asChild>
          <Link href="/purchases/new">
            <Plus className="h-4 w-4" />
            New purchase
          </Link>
        </Button>
      </div>

      {created && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" />
          Purchase {created} posted. Stock and weighted average cost are updated.
        </div>
      )}

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Purchase bills</CardTitle>
            <Badge variant="secondary">{totalPurchases}</Badge>
          </div>
          <CardDescription>Newest first. Each one has a balanced PURCHASE voucher.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {purchases.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-12 text-center text-sm text-muted-foreground">
              <ShoppingBag className="h-8 w-8 text-muted-foreground/50" />
              No purchases yet. Record your first vendor bill to add stock.
            </div>
          ) : (
            <>
              <div className="divide-y xl:hidden">
                {purchases.map((p) => (
                  <div key={p.id} className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-1.5 font-mono text-xs font-semibold">
                          <span className="break-all">{p.purchaseNo}</span>
                          {p.voucher.status === "REVERSED" ? (
                            <Badge variant="muted">Reversed</Badge>
                          ) : null}
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {formatBsReadable(p.bsDate)} BS · {formatAdReadable(p.adDate)}
                        </p>
                      </div>
                      <p className="shrink-0 font-mono text-sm font-semibold">
                        {formatNPR(p.totalPaisa)}
                      </p>
                    </div>
                    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
                      <dt className="text-muted-foreground">Vendor</dt>
                      <dd className="break-words">{p.vendor.name}</dd>
                      <dt className="text-muted-foreground">Payment</dt>
                      <dd className="break-words">
                        {paymentLabel(p.paymentMode, p.bankAccount?.name)}
                      </dd>
                    </dl>
                    {p.voucher.status !== "REVERSED" ? (
                      <Button asChild variant="outline" size="sm" className="w-full sm:w-auto">
                        <Link href={`/returns/purchases/new?purchaseId=${p.id}`}>Return items</Link>
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
              <div className="hidden overflow-x-auto xl:block">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="px-4 py-2 font-medium">Purchase no.</th>
                      <th className="hidden px-4 py-2 font-medium md:table-cell">Supplier bill</th>
                      <th className="px-4 py-2 font-medium">Date</th>
                      <th className="px-4 py-2 font-medium">Vendor</th>
                      <th className="px-4 py-2 font-medium">Payment</th>
                      <th className="hidden px-4 py-2 font-medium md:table-cell">Due date</th>
                      <th className="hidden px-4 py-2 text-right font-medium sm:table-cell">Lines</th>
                      <th className="px-4 py-2 text-right font-medium">Total</th>
                      <th className="px-4 py-2 text-right font-medium">Return</th>
                    </tr>
                  </thead>
                  <tbody>
                    {purchases.map((p) => (
                      <tr key={p.id} className="border-t last:border-b-0">
                        <td className="whitespace-nowrap px-4 py-2 font-mono text-xs font-semibold">
                          {p.purchaseNo}
                          {p.voucher.status === "REVERSED" ? (
                            <Badge variant="muted" className="ml-2 align-middle">
                              Reversed
                            </Badge>
                          ) : null}
                        </td>
                        <td className="hidden px-4 py-2 text-xs text-muted-foreground md:table-cell">
                          {p.supplierBillNo || "—"}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2 text-xs">
                          {formatBsReadable(p.bsDate)} BS
                          <span className="block text-[11px] text-muted-foreground">
                            {formatAdReadable(p.adDate)}
                          </span>
                        </td>
                        <td className="px-4 py-2 text-xs">{p.vendor.name}</td>
                        <td className="px-4 py-2 text-xs">
                          {paymentLabel(p.paymentMode, p.bankAccount?.name)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2 text-xs">
                          {p.paymentMode === "CREDIT" && p.dueBsDate ? (
                            <>
                              {formatBsReadable(p.dueBsDate)} BS
                              {p.dueDate && p.voucher.status !== "REVERSED" && overdueDays(p.dueDate, today) > 0 ? (
                                <Badge variant="destructive" className="ml-1.5 align-middle">
                                  Overdue {overdueDays(p.dueDate, today)}d
                                </Badge>
                              ) : null}
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="hidden px-4 py-2 text-right text-xs sm:table-cell">
                          {p._count.lines}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-xs font-semibold">
                          {formatNPR(p.totalPaisa)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2 text-right text-xs">
                          {p.voucher.status !== "REVERSED" ? (
                            <Button asChild variant="outline" size="sm">
                              <Link href={`/returns/purchases/new?purchaseId=${p.id}`}>
                                Return items
                              </Link>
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
            totalItems={totalPurchases}
            pageSize={PAGE_SIZE}
            basePath="/purchases"
            itemLabel="bills"
          />
        </CardContent>
      </Card>
    </div>
  );
}
