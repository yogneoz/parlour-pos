import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { BookPlus, CheckCircle2, Plus } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatAdDate, formatAdReadable, formatBsReadable, nepalToday } from "@/lib/dates";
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
  filterText,
  registerDateRange,
  type FilterParam,
} from "@/lib/register-filters";
import { parseRegisterDateFilter } from "@/lib/register-date-server";
import { VoucherEntryForm } from "@/components/voucher-entry-form";
import { MANUAL_VOUCHER_BLOCKED_ACCOUNT_CODES } from "@/lib/manual-voucher-service";
import { createManualVoucherAction } from "./actions";

export const metadata: Metadata = { title: "Journal & Expense" };

export default async function JournalsPage({
  searchParams,
}: {
  searchParams: Promise<{
    posted?: string;
    id?: string;
    page?: string;
    action?: string;
    q?: FilterParam;
    fromBs?: FilterParam;
    toBs?: FilterParam;
    bsMonth?: FilterParam;
    bsQuarter?: FilterParam;
    dateAll?: FilterParam;
  }>;
}) {
  await requirePermission("finance.journals");
  const params = await searchParams;
  const { posted, id, page: pageParam, action } = params;
  const page = parsePage(pageParam);
  const PAGE_SIZE = 20;
  const closeHref = pageParam ? `/journals?page=${pageParam}` : "/journals";
  const newHref = pageParam ? `/journals?page=${pageParam}&action=new` : "/journals?action=new";
  const q = filterText(params.q);
  const dateFilter = await parseRegisterDateFilter(params, { defaultRange: "fytd" });
  const recentWhere: Prisma.VoucherWhereInput = {
    AND: [
      {
        OR: [
          { type: "JOURNAL" },
          {
            type: "PAYMENT",
            vendorPayment: null,
            tillMovement: null,
            handoverTillSession: null,
          },
        ],
      },
      ...(q
        ? [{ OR: [{ voucherNo: { contains: q } }, { narration: { contains: q } }] }]
        : []),
      ...(registerDateRange(dateFilter) ? [{ adDate: registerDateRange(dateFilter) }] : []),
    ],
  };
  const filterQuery: Record<string, string | undefined> = {
    q: q || undefined,
    ...dateFilter.query,
  };
  const activeFilterCount = (q ? 1 : 0) + dateFilter.activeCount;

  const [accountRows, customers, vendors, recent, totalRecent] = await Promise.all([
    prisma.account.findMany({
      where: {
        active: true,
        isGroup: false,
        isTill: false,
        code: { notIn: [...MANUAL_VOUCHER_BLOCKED_ACCOUNT_CODES] },
      },
      orderBy: { code: "asc" },
      select: {
        id: true,
        code: true,
        name: true,
        type: true,
        bankAccount: { select: { type: true } },
      },
    }),
    prisma.customer.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.vendor.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.voucher.findMany({
      where: recentWhere,
      orderBy: [{ adDate: "desc" }, { createdAt: "desc" }],
      skip: pageOffset(page, PAGE_SIZE),
      take: PAGE_SIZE,
      include: {
        lines: { select: { partyType: true, partyId: true } },
        createdBy: { select: { name: true } },
      },
    }),
    prisma.voucher.count({ where: recentWhere }),
  ]);

  const customerIds = [
    ...new Set(
      recent.flatMap((v) =>
        v.lines
          .filter((l) => l.partyType === "CUSTOMER" && l.partyId)
          .map((l) => l.partyId as string),
      ),
    ),
  ];
  const vendorIds = [
    ...new Set(
      recent.flatMap((v) =>
        v.lines.filter((l) => l.partyType === "VENDOR" && l.partyId).map((l) => l.partyId as string),
      ),
    ),
  ];
  const [recentCustomers, recentVendors] = await Promise.all([
    customerIds.length
      ? prisma.customer.findMany({
          where: { id: { in: customerIds } },
          select: { id: true, name: true },
        })
      : [],
    vendorIds.length
      ? prisma.vendor.findMany({
          where: { id: { in: vendorIds } },
          select: { id: true, name: true },
        })
      : [],
  ]);
  const customerNames = new Map(recentCustomers.map((c) => [c.id, c.name]));
  const vendorNames = new Map(recentVendors.map((v) => [v.id, v.name]));
  const accounts = accountRows
    .filter((a) => a.bankAccount?.type !== "QR_SETTLEMENT")
    .map((a) => ({ id: a.id, code: a.code, name: a.name, type: a.type }));

  const postedNo = posted && /^[A-Z]+-\d{4}-\d{4}$/.test(posted) ? posted : null;
  const postedId = id && /^[A-Za-z0-9_-]+$/.test(id) ? id : null;
  const defaultDate = formatAdDate(nepalToday());

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight">
            <BookPlus className="h-5 w-5 text-primary" /> Journal &amp; Expense
          </h1>
          <p className="text-sm text-muted-foreground">
            Post manual journal and expense vouchers with balanced debit and credit lines. A
            customer or vendor party is required when a line uses Accounts Receivable (1100) or
            Accounts Payable (2000). Needs the Journal &amp; Expense permission.
          </p>
        </div>
        <Button asChild>
          <Link href={newHref} scroll={false}>
            <Plus className="h-4 w-4" /> New voucher
          </Link>
        </Button>
      </div>

      {postedNo && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            Voucher {postedNo} posted to the ledger.
          </span>
          {postedId && (
            <Button asChild variant="outline" size="sm">
              <Link href={`/reversals/${postedId}`}>View voucher</Link>
            </Button>
          )}
        </div>
      )}

      <RegisterFilterCard
        action="/journals"
        dateFilter={dateFilter}
        activeFilterCount={activeFilterCount}
        resultCount={totalRecent}
        resultLabel="vouchers"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: q,
            placeholder: "Voucher no. or narration",
            maxLength: REGISTER_SEARCH_MAX,
          },
        ]}
      />

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Recent manual vouchers</CardTitle>
            <Badge variant="secondary">{totalRecent}</Badge>
          </div>
          <CardDescription>
            Newest first. Journal and expense vouchers posted here. Open View to inspect or reverse
            a voucher.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {recent.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-muted-foreground">
              {activeFilterCount > 0 ? (
                <>
                  No manual vouchers match these filters.{" "}
                  <Link href="/journals" className="font-medium text-primary hover:underline">
                    Clear filters
                  </Link>
                </>
              ) : dateFilter.isDefault ? (
                "No manual journal or expense vouchers in the current fiscal year. Change the BS date range, month or quarter."
              ) : (
                "No manual journal or expense vouchers yet."
              )}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Voucher</th>
                    <th className="px-3 py-1.5 font-medium">Date</th>
                    <th className="px-3 py-1.5 font-medium">Kind</th>
                    <th className="hidden px-3 py-1.5 font-medium md:table-cell">Narration</th>
                    <th className="hidden px-3 py-1.5 font-medium lg:table-cell">Party</th>
                    <th className="px-3 py-1.5 text-right font-medium">Amount</th>
                    <th className="px-3 py-1.5 font-medium">Status</th>
                    <th className="px-3 py-1.5 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.map((v) => {
                    const partyLabels = [
                      ...new Set(
                        v.lines
                          .filter((l) => l.partyId && (l.partyType === "CUSTOMER" || l.partyType === "VENDOR"))
                          .map((l) =>
                            l.partyType === "CUSTOMER"
                              ? `${customerNames.get(l.partyId as string) ?? "Customer"} (customer)`
                              : `${vendorNames.get(l.partyId as string) ?? "Vendor"} (vendor)`,
                          ),
                      ),
                    ];
                    return (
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
                        <td className="whitespace-nowrap px-3 py-1.5 text-xs">
                          {v.type === "JOURNAL" ? "Journal" : "Expense"}
                        </td>
                        <td className="hidden max-w-64 px-3 py-1.5 text-xs text-muted-foreground md:table-cell">
                          {v.narration || "—"}
                          <span className="block text-[11px]">by {v.createdBy.name}</span>
                        </td>
                        <td className="hidden px-3 py-1.5 text-xs text-muted-foreground lg:table-cell">
                          {partyLabels.length > 0 ? partyLabels.join(", ") : "—"}
                        </td>
                        <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono text-xs font-semibold">
                          {formatNPR(v.totalPaisa)}
                        </td>
                        <td className="px-3 py-1.5">
                          {v.status === "REVERSED" ? (
                            <Badge variant="muted">Reversed</Badge>
                          ) : (
                            <Badge variant="success">Posted</Badge>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-1.5 text-right">
                          <Button asChild variant="ghost" size="sm">
                            <Link href={`/reversals/${v.id}`}>View</Link>
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            page={page}
            totalItems={totalRecent}
            pageSize={PAGE_SIZE}
            basePath="/journals"
            searchParams={filterQuery}
            itemLabel="vouchers"
          />
        </CardContent>
      </Card>

      {action === "new" && (
        <QuickActionDialog
          title="New voucher"
          description="Journal vouchers (JV) take balanced lines. Expense vouchers (PAY) need an expense or cost debit. Customer party is required for 1100 lines; vendor party is required for 2000 lines. Control accounts and QR settlement accounts are posted from their own screens."
          closeHref={closeHref}
          className="max-w-4xl"
        >
          <VoucherEntryForm
            action={createManualVoucherAction}
            kinds={[
              {
                value: "JOURNAL",
                label: "Journal voucher (JV)",
                button: "Post journal voucher",
                summary: "Posts a balanced JOURNAL voucher (JV).",
              },
              {
                value: "EXPENSE",
                label: "Expense voucher (PAY)",
                button: "Post expense voucher",
                summary:
                  "Posts an expense PAYMENT voucher (PAY) with at least one expense or cost debit.",
              },
            ]}
            defaultKind="JOURNAL"
            kindHint="Journal JV, or Expense PAY"
            accounts={accounts}
            customers={customers}
            vendors={vendors}
            defaultDate={defaultDate}
          />
        </QuickActionDialog>
      )}
    </div>
  );
}
