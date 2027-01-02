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

export const metadata: Metadata = { title: "Purchase Return" };

const PURCHASE_STATUSES = ["POSTED", "REVERSED"] as const;
const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "POSTED", label: "Posted" },
  { value: "REVERSED", label: "Reversed" },
];

export default async function PurchaseReturnsPage({
  searchParams,
}: {
  searchParams: Promise<{
    created?: string;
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
  await requirePermission("purchases.returns");
  const params = await searchParams;
  const { created, page: pageParam } = params;
  const purchasePage = parsePage(pageParam);
  const PAGE_SIZE = 30;

  const q = filterText(params.q);
  const status = filterOption(params.status, PURCHASE_STATUSES);
  const dateFilter = await parseRegisterDateFilter(params, { defaultRange: "fytd" });

  const where: Prisma.PurchaseReturnWhereInput = {};
  if (q) {
    where.OR = [
      { returnNo: { contains: q } },
      { claimReason: { contains: q } },
      { note: { contains: q } },
      { purchase: { purchaseNo: { contains: q } } },
      { vendor: { name: { contains: q } } },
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

  const [purchaseReturns, totalPurchaseReturns] = await Promise.all([
    prisma.purchaseReturn.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: pageOffset(purchasePage, PAGE_SIZE),
      take: PAGE_SIZE,
      include: {
        purchase: { select: { purchaseNo: true } },
        vendor: { select: { name: true } },
        voucher: { select: { status: true } },
        _count: { select: { lines: true } },
      },
    }),
    prisma.purchaseReturn.count({ where }),
  ]);

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Purchase Return</h1>
          <p className="text-sm text-muted-foreground">
            Items sent back to vendors. Stock leaves the original purchase batch, weighted
            average cost is restated, input VAT is reversed, vendor payable is reduced, and the
            return is logged in the vendor statement.
          </p>
        </div>
        <Button asChild>
          <Link href="/returns/purchases/new">
            <RotateCcw className="h-4 w-4" /> Purchase return
          </Link>
        </Button>
      </div>

      {created && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" />
          Purchase return {created} posted. Stock, VAT, payable and vendor statement are updated.
        </div>
      )}

      <RegisterFilterCard
        action="/returns/purchases"
        dateFilter={dateFilter}
        activeFilterCount={activeFilterCount}
        resultCount={totalPurchaseReturns}
        resultLabel="purchase returns"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: q,
            placeholder: "PRN, bill, vendor or claim",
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
            <CardTitle className="text-base">Purchase returns</CardTitle>
            <Badge variant="secondary">{totalPurchaseReturns}</Badge>
          </div>
          <CardDescription>Items sent back to vendors (PRN vouchers).</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {purchaseReturns.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-muted-foreground">
              {activeFilterCount > 0 ? (
                <>
                  No purchase returns match these filters.{" "}
                  <Link href="/returns/purchases" className="font-medium text-primary hover:underline">
                    Clear filters
                  </Link>
                </>
              ) : dateFilter.isDefault ? (
                "No purchase returns in the current fiscal year. Change the BS date range, month or quarter."
              ) : (
                "No purchase returns yet. Open Purchases and choose Return items on a bill."
              )}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Return no.</th>
                    <th className="px-3 py-1.5 font-medium">Date</th>
                    <th className="px-3 py-1.5 font-medium">Purchase</th>
                    <th className="px-3 py-1.5 font-medium">Vendor</th>
                    <th className="px-3 py-1.5 font-medium">Claim reason</th>
                    <th className="px-3 py-1.5 text-right font-medium">Net</th>
                    <th className="px-3 py-1.5 text-right font-medium">VAT</th>
                    <th className="px-3 py-1.5 text-right font-medium">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {purchaseReturns.map((r) => (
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
                      <td className="px-3 py-1.5 font-mono text-xs">{r.purchase.purchaseNo}</td>
                      <td className="px-3 py-1.5 text-xs">{r.vendor.name}</td>
                      <td className="px-3 py-1.5 text-xs">{r.claimReason || "—"}</td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">{formatNPR(r.netPaisa)}</td>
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
            page={purchasePage}
            totalItems={totalPurchaseReturns}
            pageSize={PAGE_SIZE}
            basePath="/returns/purchases"
            searchParams={filterQuery}
            itemLabel="purchase returns"
          />
        </CardContent>
      </Card>
    </div>
  );
}
