import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { CheckCircle2, Plus, Truck } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { CODES } from "@/lib/coa";
import { formatBsReadable } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { QuickActionDialog } from "@/components/ui/quick-action-dialog";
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
import { VendorPaymentForm } from "./payment-form";

export const metadata: Metadata = { title: "Vendor Payments" };

const PAYMENT_MODES = ["CASH", "BANK"] as const;
const MODE_OPTIONS = [
  { value: "", label: "All modes" },
  { value: "CASH", label: "Cash" },
  { value: "BANK", label: "Bank" },
];

export default async function VendorPaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{
    vendor?: string;
    paid?: string;
    page?: string;
    action?: string;
    q?: FilterParam;
    mode?: FilterParam;
    fromBs?: FilterParam;
    toBs?: FilterParam;
    bsMonth?: FilterParam;
    bsQuarter?: FilterParam;
    dateAll?: FilterParam;
  }>;
}) {
  await requirePermission("purchases.vendor_payments");
  const params = await searchParams;
  const { vendor, paid, page: pageParam, action } = params;
  const page = parsePage(pageParam);
  const PAGE_SIZE = 10;
  const closeHref = pageParam ? `/vendor-payments?page=${pageParam}` : "/vendor-payments";
  const q = filterText(params.q);
  const mode = filterOption(params.mode, PAYMENT_MODES);
  const dateFilter = await parseRegisterDateFilter(params, { defaultRange: "fytd" });
  const paymentWhere: Prisma.VendorPaymentWhereInput = {};
  if (q) {
    paymentWhere.OR = [
      { paymentNo: { contains: q } },
      { note: { contains: q } },
      { vendor: { is: { name: { contains: q } } } },
    ];
  }
  if (mode) paymentWhere.mode = mode;
  const adRange = registerDateRange(dateFilter);
  if (adRange) paymentWhere.adDate = adRange;
  const filterQuery: Record<string, string | undefined> = {
    q: q || undefined,
    mode: mode || undefined,
    ...dateFilter.query,
  };
  const activeFilterCount = [q, mode].filter(Boolean).length + dateFilter.activeCount;
  const payHref = (vendorId?: string) => {
    const params = new URLSearchParams();
    if (pageParam) params.set("page", pageParam);
    params.set("action", "pay");
    if (vendorId) params.set("vendor", vendorId);
    return `/vendor-payments?${params.toString()}`;
  };

  const [apLines, vendorRows, banks, payments, totalPayments] = await Promise.all([
    prisma.voucherLine.findMany({
      where: { partyType: "VENDOR", account: { code: CODES.PAYABLE } },
      select: { partyId: true, debitPaisa: true, creditPaisa: true },
    }),
    prisma.vendor.findMany({ orderBy: { name: "asc" } }),
    prisma.bankAccount.findMany({
      where: { active: true, account: { active: true }, type: { not: "QR_SETTLEMENT" } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.vendorPayment.findMany({
      where: paymentWhere,
      orderBy: [{ adDate: "desc" }, { createdAt: "desc" }],
      skip: pageOffset(page, PAGE_SIZE),
      take: PAGE_SIZE,
      include: {
        vendor: { select: { name: true } },
        bankAccount: { select: { name: true } },
        createdBy: { select: { name: true } },
      },
    }),
    prisma.vendorPayment.count({ where: paymentWhere }),
  ]);

  const payableByVendor = new Map<string, number>();
  for (const l of apLines) {
    if (!l.partyId) continue;
    payableByVendor.set(l.partyId, (payableByVendor.get(l.partyId) ?? 0) + l.creditPaisa - l.debitPaisa);
  }
  const withPayable = vendorRows
    .map((v) => ({ ...v, payablePaisa: payableByVendor.get(v.id) ?? 0 }))
    .filter((v) => v.payablePaisa > 0 && v.active)
    .sort((a, b) => b.payablePaisa - a.payablePaisa);
  const totalPayable = withPayable.reduce((s, v) => s + v.payablePaisa, 0);
  const payables = withPayable.map((v) => ({ id: v.id, name: v.name, payablePaisa: v.payablePaisa }));

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Vendor Payments</h1>
          <p className="text-sm text-muted-foreground">
            Pay vendor dues by bank or cash. Total payable:{" "}
            <span className="font-semibold text-foreground">{formatNPR(totalPayable)}</span>
          </p>
        </div>
        {payables.length > 0 ? (
          <Button asChild>
            <Link href={payHref()} scroll={false}>
              <Plus className="h-4 w-4" /> Pay vendor
            </Link>
          </Button>
        ) : (
          <Button type="button" disabled title="Nothing to pay right now.">
            <Plus className="h-4 w-4" /> Pay vendor
          </Button>
        )}
      </div>

      {paid && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" />
          Payment {paid} posted. Vendor payable is updated.
        </div>
      )}

      <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">Vendors with outstanding payables</CardTitle>
              <Badge variant="secondary">{withPayable.length}</Badge>
            </div>
            <CardDescription>Payables come from credit purchases and reduce with payment vouchers.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {withPayable.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
                <Truck className="h-8 w-8 text-muted-foreground/50" />
                No outstanding vendor payables. Credit purchases will appear here.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="px-3 py-1.5 font-medium">Vendor</th>
                      <th className="px-3 py-1.5 font-medium">Phone</th>
                      <th className="px-3 py-1.5 text-right font-medium">Payable</th>
                      <th className="px-3 py-1.5 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {withPayable.map((v) => (
                      <tr key={v.id} className="border-t last:border-b-0">
                        <td className="px-3 py-1.5 font-medium">{v.name}</td>
                        <td className="px-3 py-1.5 text-xs">{v.phone || "—"}</td>
                        <td className="px-3 py-1.5 text-right font-mono text-xs font-semibold text-primary">
                          {formatNPR(v.payablePaisa)}
                        </td>
                        <td className="px-3 py-1.5 text-right">
                          <Button asChild variant="outline" size="sm">
                            <Link href={payHref(v.id)} scroll={false}>Pay</Link>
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

      <RegisterFilterCard
        action="/vendor-payments"
        dateFilter={dateFilter}
        activeFilterCount={activeFilterCount}
        resultCount={totalPayments}
        resultLabel="vendor payments"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: q,
            placeholder: "Payment no., vendor or note",
            maxLength: REGISTER_SEARCH_MAX,
          },
          {
            kind: "select",
            name: "mode",
            label: "Mode",
            value: mode,
            options: MODE_OPTIONS,
          },
        ]}
      />

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Recent vendor payments</CardTitle>
            <Badge variant="secondary">{totalPayments}</Badge>
          </div>
          <CardDescription>Each payment is a posted PAYMENT voucher.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {payments.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-muted-foreground">
              {activeFilterCount > 0 ? (
                <>
                  No vendor payments match these filters.{" "}
                  <Link href="/vendor-payments" className="font-medium text-primary hover:underline">
                    Clear filters
                  </Link>
                </>
              ) : dateFilter.isDefault ? (
                "No vendor payments in the current fiscal year. Change the BS date range, month or quarter."
              ) : (
                "No vendor payments yet."
              )}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Payment no.</th>
                    <th className="px-3 py-1.5 font-medium">Date</th>
                    <th className="px-3 py-1.5 font-medium">Vendor</th>
                    <th className="px-3 py-1.5 font-medium">Mode</th>
                    <th className="hidden px-3 py-1.5 font-medium md:table-cell">Paid by</th>
                    <th className="px-3 py-1.5 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.map((p) => (
                    <tr key={p.id} className="border-t last:border-b-0">
                      <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs">{p.paymentNo}</td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-xs">{formatBsReadable(p.bsDate)} BS</td>
                      <td className="px-3 py-1.5 text-xs">{p.vendor.name}</td>
                      <td className="px-3 py-1.5 text-xs">
                        {p.mode === "CASH" ? "Cash" : `Bank${p.bankAccount ? ` - ${p.bankAccount.name}` : ""}`}
                      </td>
                      <td className="hidden px-3 py-1.5 text-xs md:table-cell">{p.createdBy.name}</td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs font-semibold">
                        {formatNPR(p.amountPaisa)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            page={page}
            totalItems={totalPayments}
            pageSize={PAGE_SIZE}
            basePath="/vendor-payments"
            searchParams={filterQuery}
            itemLabel="payments"
          />
        </CardContent>
      </Card>

      {action === "pay" && payables.length > 0 && (
        <QuickActionDialog
          title="Pay vendor"
          description="Partial or full payment. The payable balance updates at once."
          closeHref={closeHref}
        >
          <VendorPaymentForm vendors={payables} banks={banks} defaultVendorId={vendor} />
        </QuickActionDialog>
      )}
    </div>
  );
}
