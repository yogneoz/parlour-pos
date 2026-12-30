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
            <div className="overflow-x-auto">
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
                        <span className="block text-[11px] text-muted-foreground">{formatAdReadable(p.adDate)}</span>
                      </td>
                      <td className="px-4 py-2 text-xs">{p.vendor.name}</td>
                      <td className="px-4 py-2 text-xs">
                        {p.paymentMode === "BANK" && p.bankAccount
                          ? `${MODE_LABEL.BANK} - ${p.bankAccount.name}`
                          : (MODE_LABEL[p.paymentMode] ?? p.paymentMode)}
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
                      <td className="hidden px-4 py-2 text-right text-xs sm:table-cell">{p._count.lines}</td>
                      <td className="px-4 py-2 text-right font-mono text-xs font-semibold">{formatNPR(p.totalPaisa)}</td>
                      <td className="whitespace-nowrap px-4 py-2 text-right text-xs">
                        {p.voucher.status !== "REVERSED" ? (
                          <Button asChild variant="outline" size="sm">
                            <Link href={`/returns/purchases/new?purchaseId=${p.id}`}>Return items</Link>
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
