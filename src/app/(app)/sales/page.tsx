import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { Plus, Receipt } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatBsReadable } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { paymentModeLabel } from "@/lib/sales";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { RegisterFilterCard } from "@/components/register-filter-card";
import { pageOffset, parsePage } from "@/lib/pagination";
import {
  REGISTER_SEARCH_MAX,
  filterOption,
  filterText,
  registerDateRange,
  type FilterParam,
} from "@/lib/register-filters";
import { parseRegisterDateFilter } from "@/lib/register-date-server";

export const metadata: Metadata = { title: "Sales" };

const SALE_STATUSES = ["POSTED", "REVERSED"] as const;
const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "POSTED", label: "Posted" },
  { value: "REVERSED", label: "Reversed" },
];

export default async function SalesPage({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string;
    q?: FilterParam;
    status?: FilterParam;
    fromBs?: FilterParam;
    toBs?: FilterParam;
    bsMonth?: FilterParam;
    bsQuarter?: FilterParam;
    dateAll?: FilterParam;
  }>;
}) {
  await requirePermission("sales.list");
  const params = await searchParams;
  const { page: pageParam } = params;
  const page = parsePage(pageParam);
  const PAGE_SIZE = 50;
  const q = filterText(params.q);
  const status = filterOption(params.status, SALE_STATUSES);
  const dateFilter = await parseRegisterDateFilter(params, { defaultRange: "fytd" });
  const where: Prisma.SaleWhereInput = {};
  if (q) {
    where.OR = [
      { invoiceNo: { contains: q } },
      { notes: { contains: q } },
      { customer: { is: { name: { contains: q } } } },
    ];
  }
  if (status) where.voucher = { status };
  const adRange = registerDateRange(dateFilter);
  if (adRange) where.adDate = adRange;
  const filterQuery: Record<string, string | undefined> = {
    q: q || undefined,
    status: status || undefined,
    ...dateFilter.query,
  };
  const activeFilterCount = [q, status].filter(Boolean).length + dateFilter.activeCount;

  const [sales, totalSales] = await Promise.all([
    prisma.sale.findMany({
      where,
      orderBy: [{ adDate: "desc" }, { createdAt: "desc" }],
      skip: pageOffset(page, PAGE_SIZE),
      take: PAGE_SIZE,
      include: {
        customer: { select: { name: true } },
        cashier: { select: { name: true } },
        payments: { include: { bankAccount: { select: { name: true } } } },
        voucher: { select: { status: true } },
      },
    }),
    prisma.sale.count({ where }),
  ]);

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Sales &amp; Receipts</h1>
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

      <RegisterFilterCard
        action="/sales"
        dateFilter={dateFilter}
        activeFilterCount={activeFilterCount}
        resultCount={totalSales}
        resultLabel="bills"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: q,
            placeholder: "Bill no., customer or note",
            maxLength: REGISTER_SEARCH_MAX,
          },
          {
            kind: "select",
            name: "status",
            label: "Status",
            value: status,
            options: STATUS_OPTIONS,
          },
        ]}
      />

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Latest bills</CardTitle>
            <Badge variant="secondary">{totalSales}</Badge>
          </div>
          <CardDescription>
            Posted sales cannot be edited. Use{" "}
            <Link href="/returns/sales/new" className="font-medium text-primary hover:underline">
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
              {activeFilterCount > 0 ? (
                <>
                  No sales match these filters.{" "}
                  <Link href="/sales" className="font-medium text-primary hover:underline">
                    Clear filters
                  </Link>
                </>
              ) : dateFilter.isDefault ? (
                "No sales in the current fiscal year. Change the BS date range, month or quarter."
              ) : (
                "No sales yet. Open the till and make your first bill in POS Billing."
              )}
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
                          <Link href={`/returns/sales/new?saleId=${s.id}`} scroll={false}>
                            Return items
                          </Link>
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
                      <th className="px-3 py-1.5 font-medium">Bill no.</th>
                      <th className="px-3 py-1.5 font-medium">Date</th>
                      <th className="px-3 py-1.5 font-medium">Customer</th>
                      <th className="hidden px-3 py-1.5 font-medium md:table-cell">Cashier</th>
                      <th className="hidden px-3 py-1.5 font-medium lg:table-cell">Payment</th>
                      <th className="px-3 py-1.5 text-right font-medium">Total</th>
                      <th className="px-3 py-1.5 text-right font-medium">Receipt</th>
                      <th className="px-3 py-1.5 text-right font-medium">Return</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sales.map((s) => (
                      <tr key={s.id} className="border-t last:border-b-0">
                        <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs font-semibold">
                          {s.invoiceNo}
                          {s.voucher.status === "REVERSED" ? (
                            <Badge variant="muted" className="ml-2 align-middle">
                              Reversed
                            </Badge>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap px-3 py-1.5 text-xs">
                          {formatBsReadable(s.bsDate)} BS
                          <span className="block text-[11px] text-muted-foreground">
                            {s.bsFiscalYear}
                          </span>
                        </td>
                        <td className="px-3 py-1.5 text-xs">{s.customer?.name ?? "Walk-in"}</td>
                        <td className="hidden px-3 py-1.5 text-xs md:table-cell">{s.cashier.name}</td>
                        <td className="hidden px-3 py-1.5 text-xs lg:table-cell">
                          {s.payments
                            .map((p) => paymentModeLabel(p.mode, p.bankAccount?.name))
                            .join(" + ")}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono text-xs font-semibold">
                          {formatNPR(s.totalPaisa)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-1.5 text-right text-xs">
                          <Button asChild variant="ghost" size="sm">
                            <Link href={`/receipt/${s.id}?size=80`}>80mm</Link>
                          </Button>
                          <Button asChild variant="ghost" size="sm">
                            <Link href={`/receipt/${s.id}?size=a4`}>A4</Link>
                          </Button>
                        </td>
                        <td className="whitespace-nowrap px-3 py-1.5 text-right text-xs">
                          {s.voucher.status !== "REVERSED" ? (
                            <Button asChild variant="outline" size="sm">
                              <Link href={`/returns/sales/new?saleId=${s.id}`} scroll={false}>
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
            totalItems={totalSales}
            pageSize={PAGE_SIZE}
            basePath="/sales"
            searchParams={filterQuery}
            itemLabel="bills"
          />
        </CardContent>
      </Card>
    </div>
  );
}
