import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { CheckCircle2, Plus, Wallet } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatAdReadable, formatBsReadable } from "@/lib/dates";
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
import { WalletTopUpForm } from "./wallet-topup-form";

export const metadata: Metadata = { title: "Customer Wallet" };

const TX_LABELS: Record<string, string> = {
  TOPUP: "Top-up",
  REDEEM: "Used on bill",
  REFUND: "Refunded to wallet",
  TOPUP_REVERSAL: "Top-up reversed",
};

const WALLET_TYPES = ["TOPUP", "REDEEM", "REFUND", "TOPUP_REVERSAL"] as const;
const TYPE_OPTIONS = [
  { value: "", label: "All activity types" },
  { value: "TOPUP", label: "Top-up" },
  { value: "REDEEM", label: "Used on bill" },
  { value: "REFUND", label: "Refunded to wallet" },
  { value: "TOPUP_REVERSAL", label: "Top-up reversed" },
];

export default async function WalletPage({
  searchParams,
}: {
  searchParams: Promise<{
    saved?: string;
    page?: string;
    action?: string;
    q?: FilterParam;
    type?: FilterParam;
    fromBs?: FilterParam;
    toBs?: FilterParam;
    bsMonth?: FilterParam;
    bsQuarter?: FilterParam;
    dateAll?: FilterParam;
  }>;
}) {
  await requirePermission("sales.wallet");
  const params = await searchParams;
  const { saved, page: pageParam, action } = params;
  const page = parsePage(pageParam);
  const PAGE_SIZE = 30;
  const closeHref = pageParam ? `/wallet?page=${pageParam}` : "/wallet";
  const topUpHref = pageParam ? `/wallet?page=${pageParam}&action=topup` : "/wallet?action=topup";
  const q = filterText(params.q);
  const type = filterOption(params.type, WALLET_TYPES);
  const dateFilter = await parseRegisterDateFilter(params, { defaultRange: "fytd" });
  const txWhere: Prisma.WalletTransactionWhereInput = {};
  if (q) {
    txWhere.OR = [
      { note: { contains: q } },
      { customer: { is: { name: { contains: q } } } },
      { voucher: { is: { voucherNo: { contains: q } } } },
    ];
  }
  if (type) txWhere.type = type;
  const adRange = registerDateRange(dateFilter);
  if (adRange) txWhere.adDate = adRange;
  const filterQuery: Record<string, string | undefined> = {
    q: q || undefined,
    type: type || undefined,
    ...dateFilter.query,
  };
  const activeFilterCount = [q, type].filter(Boolean).length + dateFilter.activeCount;

  const [customers, transactions, totalTransactions, banks, openTill, totalWallet] = await Promise.all([
    prisma.customer.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, phone: true, wallet: { select: { balancePaisa: true } } },
    }),
    prisma.walletTransaction.findMany({
      where: txWhere,
      orderBy: [{ adDate: "desc" }, { createdAt: "desc" }],
      skip: pageOffset(page, PAGE_SIZE),
      take: PAGE_SIZE,
      include: {
        customer: { select: { name: true } },
        createdBy: { select: { name: true } },
        voucher: { select: { voucherNo: true } },
      },
    }),
    prisma.walletTransaction.count({ where: txWhere }),
    prisma.bankAccount.findMany({
      where: { active: true, account: { active: true }, type: { not: "QR_SETTLEMENT" } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.tillSession.findFirst({ where: { status: "OPEN" }, select: { sessionNo: true } }),
    prisma.customerWallet.aggregate({ _sum: { balancePaisa: true } }),
  ]);

  const customerOptions = customers.map((c) => ({
    id: c.id,
    name: c.name,
    phone: c.phone,
    balancePaisa: c.wallet?.balancePaisa ?? 0,
  }));
  const withBalance = customerOptions.filter((c) => c.balancePaisa > 0);

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Customer Wallet</h1>
          <p className="text-sm text-muted-foreground">
            Prepaid packages, advances and gift credit. Unused balances sit in account 2100
            Customer Advances &amp; Package Liabilities until a bill uses them.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {customers.length > 0 ? (
            <Button asChild>
              <Link href={topUpHref} scroll={false}>
                <Plus className="h-4 w-4" /> Top up wallet
              </Link>
            </Button>
          ) : (
            <Button type="button" disabled title="Add a customer first in Customers.">
              <Plus className="h-4 w-4" /> Top up wallet
            </Button>
          )}
          <Button asChild variant="outline" size="sm">
            <Link href="/pos">
              <Wallet className="h-4 w-4" /> Go to POS
            </Link>
          </Button>
        </div>
      </div>

      {saved === "1" && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" /> Wallet top-up posted. Cash/bank and the liability
          account are updated.
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Wallet liability</p>
            <p className="text-2xl font-bold">{formatNPR(totalWallet._sum.balancePaisa ?? 0)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Customers with balance</p>
            <p className="text-2xl font-bold">{withBalance.length}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Till</p>
            <p className="text-lg font-semibold">{openTill ? openTill.sessionNo : "Closed"}</p>
          </CardContent>
        </Card>
      </div>

      <RegisterFilterCard
        action="/wallet"
        dateFilter={dateFilter}
        activeFilterCount={activeFilterCount}
        resultCount={totalTransactions}
        resultLabel="transactions"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: q,
            placeholder: "Customer, voucher no. or note",
            maxLength: REGISTER_SEARCH_MAX,
          },
          {
            kind: "select",
            name: "type",
            label: "Activity",
            value: type,
            options: TYPE_OPTIONS,
          },
        ]}
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">Wallet balances</CardTitle>
              <Badge variant="secondary">{withBalance.length}</Badge>
            </div>
            <CardDescription>Customers with unused wallet balance.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {withBalance.length === 0 ? (
              <p className="px-6 py-8 text-center text-sm text-muted-foreground">
                No wallet balances yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Customer</th>
                    <th className="px-3 py-1.5 text-right font-medium">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {withBalance.map((c) => (
                    <tr key={c.id} className="border-t last:border-b-0">
                      <td className="px-3 py-1.5 text-sm">
                        {c.name}
                        {c.phone && (
                          <span className="block text-xs text-muted-foreground">{c.phone}</span>
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs font-semibold">
                        {formatNPR(c.balancePaisa)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">Recent wallet activity</CardTitle>
              <Badge variant="secondary">{totalTransactions}</Badge>
            </div>
            <CardDescription>Newest first. Top-ups, uses and refunds.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {transactions.length === 0 ? (
              <p className="px-6 py-8 text-center text-sm text-muted-foreground">
                {activeFilterCount > 0 ? (
                  <>
                    No wallet activity matches these filters.{" "}
                    <Link href="/wallet" className="font-medium text-primary hover:underline">
                      Clear filters
                    </Link>
                  </>
                ) : dateFilter.isDefault ? (
                  "No wallet activity in the current fiscal year. Change the BS date range, month or quarter."
                ) : (
                  "No wallet activity yet."
                )}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="px-3 py-1.5 font-medium">Customer</th>
                      <th className="px-3 py-1.5 font-medium">Date</th>
                      <th className="px-3 py-1.5 font-medium">Type</th>
                      <th className="px-3 py-1.5 text-right font-medium">Amount</th>
                      <th className="px-3 py-1.5 text-right font-medium">Balance after</th>
                    </tr>
                  </thead>
                  <tbody>
                    {transactions.map((t) => (
                      <tr key={t.id} className="border-t last:border-b-0">
                        <td className="px-3 py-1.5 text-xs">{t.customer.name}</td>
                        <td className="whitespace-nowrap px-3 py-1.5 text-xs">
                          {formatBsReadable(t.bsDate)} BS
                          <span className="block text-[11px] text-muted-foreground">
                            {formatAdReadable(t.adDate)}
                          </span>
                        </td>
                        <td className="px-3 py-1.5 text-xs">
                          {TX_LABELS[t.type] ?? t.type}
                          {t.voucher && (
                            <span className="block font-mono text-[11px] text-muted-foreground">
                              {t.voucher.voucherNo}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono text-xs">
                          {t.type === "TOPUP" || t.type === "REFUND" ? "+" : "-"}
                          {formatNPR(t.amountPaisa)}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono text-xs">
                          {formatNPR(t.balanceAfterPaisa)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pagination
              page={page}
              totalItems={totalTransactions}
              pageSize={PAGE_SIZE}
              basePath="/wallet"
              searchParams={filterQuery}
              itemLabel="transactions"
            />
          </CardContent>
        </Card>
      </div>

      {action === "topup" && (
        <QuickActionDialog
          title="Top up a wallet"
          description="Take an advance or package payment now; the customer can spend it later with the Customer wallet payment mode at the counter."
          closeHref={closeHref}
        >
          {customers.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Add a customer first in{" "}
              <Link href="/masters/customers" className="text-primary hover:underline">
                Customers
              </Link>
              .
            </p>
          ) : (
            <WalletTopUpForm customers={customerOptions} banks={banks} openTill={Boolean(openTill)} />
          )}
        </QuickActionDialog>
      )}
    </div>
  );
}
