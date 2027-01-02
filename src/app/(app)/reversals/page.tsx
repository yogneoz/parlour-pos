import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { RotateCcw, Undo2 } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatAdReadable, formatBsReadable } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { voucherTypeLabel } from "@/lib/reports/types";
import { isReversibleVoucher } from "@/lib/reversal-service";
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

export const metadata: Metadata = { title: "Voucher Reversal" };

const VOUCHER_STATUSES = ["POSTED", "REVERSED"] as const;
const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "POSTED", label: "Posted" },
  { value: "REVERSED", label: "Reversed" },
];

export default async function ReversalsPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: FilterParam;
    status?: FilterParam;
    page?: string;
    fromBs?: FilterParam;
    toBs?: FilterParam;
    bsMonth?: FilterParam;
    bsQuarter?: FilterParam;
    dateAll?: FilterParam;
  }>;
}) {
  await requirePermission("finance.reversals");
  const params = await searchParams;
  const { page: pageParam } = params;
  const query = filterText(params.q);
  const status = filterOption(params.status, VOUCHER_STATUSES);
  const dateFilter = await parseRegisterDateFilter(params, { defaultRange: "fytd" });
  const page = parsePage(pageParam);
  const PAGE_SIZE = 50;
  const where: Prisma.VoucherWhereInput = {};
  if (query) {
    where.OR = [{ voucherNo: { contains: query } }, { narration: { contains: query } }];
  }
  if (status) where.status = status;
  const adRange = registerDateRange(dateFilter);
  if (adRange) where.adDate = adRange;
  const filterQuery: Record<string, string | undefined> = {
    q: query || undefined,
    status: status || undefined,
    ...dateFilter.query,
  };
  const activeFilterCount = [query, status].filter(Boolean).length + dateFilter.activeCount;

  const [vouchers, totalVouchers] = await Promise.all([
    prisma.voucher.findMany({
      where,
      orderBy: [{ adDate: "desc" }, { createdAt: "desc" }],
      skip: pageOffset(page, PAGE_SIZE),
      take: PAGE_SIZE,
      include: {
        reversedBy: { select: { id: true, voucherNo: true } },
        tillSession: { select: { id: true } },
        openingTillSession: { select: { id: true } },
        handoverTillSession: { select: { id: true } },
        paymentSettlement: { select: { id: true } },
      },
    }),
    prisma.voucher.count({ where }),
  ]);

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight">
            <Undo2 className="h-5 w-5 text-primary" /> Voucher Reversal
          </h1>
          <p className="text-sm text-muted-foreground">
            Reverse a posted voucher with a new REVERSAL voucher. The original is marked Reversed
            and is never deleted. Both stay in reports and net to zero. Needs the Voucher Reversal
            permission.
          </p>
        </div>
      </div>

      <RegisterFilterCard
        action="/reversals"
        dateFilter={dateFilter}
        activeFilterCount={activeFilterCount}
        resultCount={totalVouchers}
        resultLabel="vouchers"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: query,
            placeholder: "Voucher no. or narration",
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
            <CardTitle className="text-base">Posted vouchers</CardTitle>
            <Badge variant="secondary">{totalVouchers}</Badge>
          </div>
          <CardDescription>
            Newest first. Reverse opens the voucher with its ledger lines. Reversing a sale
            puts retail stock back, reversing a purchase takes stock out (if enough is on hand) and
            sets the average cost again, and any till cash is reversed in the open till. Till close,
            opening float and cash handover vouchers cannot be reversed.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {vouchers.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-12 text-center text-sm text-muted-foreground">
              <Undo2 className="h-8 w-8 text-muted-foreground/50" />
              {activeFilterCount > 0 ? (
                <>
                  No vouchers match these filters.{" "}
                  <Link href="/reversals" className="font-medium text-primary hover:underline">
                    Clear filters
                  </Link>
                </>
              ) : dateFilter.isDefault ? (
                "No vouchers in the current fiscal year. Change the BS date range, month or quarter."
              ) : (
                "No vouchers yet. Sales, purchases, receipts, payments and other posted entries appear here."
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Voucher</th>
                    <th className="px-3 py-1.5 font-medium">Date</th>
                    <th className="px-3 py-1.5 font-medium">Type</th>
                    <th className="hidden px-3 py-1.5 font-medium md:table-cell">Narration</th>
                    <th className="px-3 py-1.5 text-right font-medium">Amount</th>
                    <th className="px-3 py-1.5 font-medium">Status</th>
                    <th className="px-3 py-1.5 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {vouchers.map((v) => (
                    <tr key={v.id} className="border-t last:border-b-0">
                      <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs font-semibold">
                        <Link href={`/reversals/${v.id}`} className="hover:underline">
                          {v.voucherNo}
                        </Link>
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-xs">
                        {formatBsReadable(v.bsDate)} BS
                        <span className="block text-[11px] text-muted-foreground">
                          {formatAdReadable(v.adDate)}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-xs">{voucherTypeLabel(v.type)}</td>
                      <td className="hidden px-3 py-1.5 text-xs text-muted-foreground md:table-cell">
                        {v.narration || "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono text-xs font-semibold">
                        {formatNPR(v.totalPaisa)}
                      </td>
                      <td className="px-3 py-1.5">
                        {v.type === "REVERSAL" ? (
                          <Badge variant="warning">Reversal</Badge>
                        ) : v.status === "REVERSED" ? (
                          <Badge variant="muted">Reversed</Badge>
                        ) : (
                          <Badge variant="success">Posted</Badge>
                        )}
                        {v.reversedBy && (
                          <Link
                            href={`/reversals/${v.reversedBy.id}`}
                            className="mt-1 block font-mono text-[11px] text-muted-foreground hover:underline"
                          >
                            {v.reversedBy.voucherNo}
                          </Link>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-right">
                        {isReversibleVoucher(v) ? (
                          <Button asChild variant="outline" size="sm">
                            <Link href={`/reversals/${v.id}`}>
                              <RotateCcw className="h-3.5 w-3.5" /> Reverse
                            </Link>
                          </Button>
                        ) : (
                          <Button asChild variant="ghost" size="sm">
                            <Link href={`/reversals/${v.id}`}>View</Link>
                          </Button>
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
            totalItems={totalVouchers}
            pageSize={PAGE_SIZE}
            basePath="/reversals"
            searchParams={filterQuery}
            itemLabel="vouchers"
          />
        </CardContent>
      </Card>
    </div>
  );
}
