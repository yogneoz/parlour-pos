import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { CheckCircle2, RotateCcw } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatBsReadable } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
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

export const metadata: Metadata = { title: "Sales Return" };

const SALES_STATUSES = ["POSTED", "REVERSED"] as const;
const SALES_CONDITIONS = ["RESTOCK", "HOLD", "WRITE_OFF"] as const;
const SALES_REFUND_MODES = ["CASH", "BANK", "DUE"] as const;

const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "POSTED", label: "Posted" },
  { value: "REVERSED", label: "Reversed" },
];
const CONDITION_OPTIONS = [
  { value: "", label: "All conditions" },
  { value: "RESTOCK", label: "Restock" },
  { value: "HOLD", label: "Hold aside" },
  { value: "WRITE_OFF", label: "Write off" },
];
const REFUND_OPTIONS = [
  { value: "", label: "All refund modes" },
  { value: "CASH", label: "Cash" },
  { value: "BANK", label: "Bank" },
  { value: "DUE", label: "Customer due" },
];

export default async function SalesReturnsPage({
  searchParams,
}: {
  searchParams: Promise<{
    created?: string;
    page?: string;
    q?: FilterParam;
    status?: FilterParam;
    condition?: FilterParam;
    mode?: FilterParam;
    fromBs?: FilterParam;
    toBs?: FilterParam;
    bsMonth?: FilterParam;
    bsQuarter?: FilterParam;
    dateAll?: FilterParam;
  }>;
}) {
  await requirePermission("sales.returns");
  const params = await searchParams;
  const { created, page: pageParam } = params;
  const salesPage = parsePage(pageParam);
  const PAGE_SIZE = 30;

  const q = filterText(params.q);
  const status = filterOption(params.status, SALES_STATUSES);
  const condition = filterOption(params.condition, SALES_CONDITIONS);
  const mode = filterOption(params.mode, SALES_REFUND_MODES);
  const dateFilter = await parseRegisterDateFilter(params, { defaultRange: "fytd" });

  const where: Prisma.SalesReturnWhereInput = {};
  if (q) {
    where.OR = [
      { returnNo: { contains: q } },
      { note: { contains: q } },
      { sale: { invoiceNo: { contains: q } } },
      { customer: { is: { name: { contains: q } } } },
    ];
  }
  if (status) where.voucher = { status };
  if (condition) where.condition = condition;
  if (mode) where.refundMode = mode;
  const adRange = registerDateRange(dateFilter);
  if (adRange) where.adDate = adRange;

  const filterQuery: Record<string, string | undefined> = {
    q: q || undefined,
    status: status || undefined,
    condition: condition || undefined,
    mode: mode || undefined,
    ...dateFilter.query,
  };
  const activeFilterCount =
    [q, status, condition, mode].filter(Boolean).length + dateFilter.activeCount;

  const [salesReturns, totalSalesReturns] = await Promise.all([
    prisma.salesReturn.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: pageOffset(salesPage, PAGE_SIZE),
      take: PAGE_SIZE,
      include: {
        sale: { select: { invoiceNo: true } },
        customer: { select: { name: true } },
        voucher: { select: { status: true } },
        _count: { select: { lines: true } },
      },
    }),
    prisma.salesReturn.count({ where }),
  ]);

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Sales Return</h1>
          <p className="text-sm text-muted-foreground">
            Partial sales returns refund cash, bank or customer due. Only good stock marked
            Restock goes back to batches; Hold aside and Write off do not add stock.
          </p>
        </div>
        <Button asChild>
          <Link href="/returns/sales/new">
            <RotateCcw className="h-4 w-4" /> Sales return
          </Link>
        </Button>
      </div>

      {created && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" />
          Sales return {created} posted. Stock, VAT and ledger are updated.
        </div>
      )}

      <RegisterFilterCard
        action="/returns"
        dateFilter={dateFilter}
        activeFilterCount={activeFilterCount}
        resultCount={totalSalesReturns}
        resultLabel="sales returns"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: q,
            placeholder: "SRN, bill, customer or note",
            maxLength: REGISTER_SEARCH_MAX,
          },
          {
            kind: "select",
            name: "status",
            label: "Status",
            value: status,
            options: STATUS_OPTIONS,
          },
          {
            kind: "select",
            name: "condition",
            label: "Condition",
            value: condition,
            options: CONDITION_OPTIONS,
          },
          {
            kind: "select",
            name: "mode",
            label: "Refund",
            value: mode,
            options: REFUND_OPTIONS,
          },
        ]}
      />

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Sales returns</CardTitle>
            <Badge variant="secondary">{totalSalesReturns}</Badge>
          </div>
          <CardDescription>Refunds against customer bills (SRN vouchers).</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {salesReturns.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-muted-foreground">
              {activeFilterCount > 0 ? (
                <>
                  No sales returns match these filters.{" "}
                  <Link href="/returns" className="font-medium text-primary hover:underline">
                    Clear filters
                  </Link>
                </>
              ) : dateFilter.isDefault ? (
                "No sales returns in the current fiscal year. Change the BS date range, month or quarter."
              ) : (
                "No sales returns yet. Open a bill from Sales & Receipts and choose Return items."
              )}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Return no.</th>
                    <th className="px-3 py-1.5 font-medium">Date</th>
                    <th className="px-3 py-1.5 font-medium">Bill</th>
                    <th className="px-3 py-1.5 font-medium">Customer</th>
                    <th className="px-3 py-1.5 font-medium">Condition</th>
                    <th className="px-3 py-1.5 font-medium">Refund</th>
                    <th className="px-3 py-1.5 text-right font-medium">VAT</th>
                    <th className="px-3 py-1.5 text-right font-medium">Refund total</th>
                  </tr>
                </thead>
                <tbody>
                  {salesReturns.map((r) => (
                    <tr key={r.id} className="border-t last:border-b-0">
                      <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs font-semibold">
                        {r.returnNo}
                        {r.voucher.status === "REVERSED" ? (
                          <Badge variant="muted" className="ml-2 align-middle">
                            Reversed
                          </Badge>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-xs">
                        {formatBsReadable(r.bsDate)} BS
                      </td>
                      <td className="px-3 py-1.5 font-mono text-xs">{r.sale.invoiceNo}</td>
                      <td className="px-3 py-1.5 text-xs">{r.customer?.name ?? "Walk-in"}</td>
                      <td className="px-3 py-1.5 text-xs">
                        <Badge
                          variant={
                            r.condition === "RESTOCK"
                              ? "success"
                              : r.condition === "WRITE_OFF"
                                ? "destructive"
                                : "warning"
                          }
                        >
                          {r.condition === "RESTOCK"
                            ? "Restock"
                            : r.condition === "WRITE_OFF"
                              ? "Write off"
                              : "Hold aside"}
                        </Badge>
                      </td>
                      <td className="px-3 py-1.5 text-xs">
                        {r.refundMode === "DUE" ? "Customer due" : r.refundMode === "BANK" ? "Bank" : "Cash"}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">{formatNPR(r.vatPaisa)}</td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs font-semibold">
                        {formatNPR(r.totalPaisa)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            page={salesPage}
            totalItems={totalSalesReturns}
            pageSize={PAGE_SIZE}
            basePath="/returns"
            searchParams={filterQuery}
            itemLabel="sales returns"
          />
        </CardContent>
      </Card>
    </div>
  );
}
