import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { CheckCircle2, HandCoins } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { staffAdvanceBalancePaisa } from "@/lib/accounting/control-accounts";
import { prisma } from "@/lib/db";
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
import { GiveAdvanceForm, RepayAdvanceForm } from "./advance-forms";

export const metadata: Metadata = { title: "Staff Advances" };

const PAYMENT_MODES = ["CASH", "BANK"] as const;
const STATUSES = ["POSTED", "REVERSED"] as const;
const MODE_OPTIONS = [
  { value: "", label: "All modes" },
  { value: "CASH", label: "Cash" },
  { value: "BANK", label: "Bank" },
];
const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "POSTED", label: "Posted" },
  { value: "REVERSED", label: "Reversed" },
];

export default async function StaffAdvancesPage({
  searchParams,
}: {
  searchParams: Promise<{
    given?: string;
    repaid?: string;
    apage?: string;
    rpage?: string;
    action?: string;
    q?: FilterParam;
    mode?: FilterParam;
    status?: FilterParam;
    fromBs?: FilterParam;
    toBs?: FilterParam;
    bsMonth?: FilterParam;
    bsQuarter?: FilterParam;
    dateAll?: FilterParam;
  }>;
}) {
  await requirePermission("payroll.advances");
  const params = await searchParams;
  const { given, repaid, apage, rpage, action } = params;
  const advancePage = parsePage(apage);
  const repaymentPage = parsePage(rpage);
  const PAGE_SIZE = 20;
  const q = filterText(params.q);
  const mode = filterOption(params.mode, PAYMENT_MODES);
  const status = filterOption(params.status, STATUSES);
  const dateFilter = await parseRegisterDateFilter(params, { defaultRange: "fytd" });
  const adRange = registerDateRange(dateFilter);
  const advanceWhere: Prisma.StaffAdvanceWhereInput = {};
  if (q) {
    advanceWhere.OR = [
      { advanceNo: { contains: q } },
      { note: { contains: q } },
      { staff: { is: { name: { contains: q } } } },
    ];
  }
  if (mode) advanceWhere.mode = mode;
  if (status) advanceWhere.voucher = { status };
  if (adRange) advanceWhere.adDate = adRange;
  const repaymentWhere: Prisma.StaffAdvanceRepaymentWhereInput = {};
  if (q) {
    repaymentWhere.OR = [
      { receiptNo: { contains: q } },
      { note: { contains: q } },
      { staff: { is: { name: { contains: q } } } },
    ];
  }
  if (mode) repaymentWhere.mode = mode;
  if (status) repaymentWhere.voucher = { status };
  if (adRange) repaymentWhere.adDate = adRange;
  const filterQuery: Record<string, string | undefined> = {
    q: q || undefined,
    mode: mode || undefined,
    status: status || undefined,
    ...dateFilter.query,
  };
  const activeFilterCount =
    [q, mode, status].filter(Boolean).length + dateFilter.activeCount;
  const listSearch = {
    ...filterQuery,
    apage: apage || undefined,
    rpage: rpage || undefined,
  };
  const closeParams = new URLSearchParams();
  if (apage) closeParams.set("apage", apage);
  if (rpage) closeParams.set("rpage", rpage);
  for (const [key, value] of Object.entries(filterQuery)) {
    if (value) closeParams.set(key, value);
  }
  const closeHref = closeParams.size > 0 ? `/payroll/advances?${closeParams.toString()}` : "/payroll/advances";
  const advanceHref = `${closeHref}${closeParams.size > 0 ? "&" : "?"}action=advance`;
  const repayHref = `${closeHref}${closeParams.size > 0 ? "&" : "?"}action=repay`;

  const [staffRows, banks, advances, totalAdvances, repayments, totalRepayments] = await Promise.all([
    prisma.staff.findMany({ orderBy: [{ active: "desc" }, { name: "asc" }] }),
    prisma.bankAccount.findMany({
      where: { active: true, account: { active: true }, type: { not: "QR_SETTLEMENT" } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.staffAdvance.findMany({
      where: advanceWhere,
      orderBy: [{ adDate: "desc" }, { createdAt: "desc" }],
      skip: pageOffset(advancePage, PAGE_SIZE),
      take: PAGE_SIZE,
      include: {
        staff: { select: { name: true } },
        bankAccount: { select: { name: true } },
        voucher: { select: { status: true } },
      },
    }),
    prisma.staffAdvance.count({ where: advanceWhere }),
    prisma.staffAdvanceRepayment.findMany({
      where: repaymentWhere,
      orderBy: [{ adDate: "desc" }, { createdAt: "desc" }],
      skip: pageOffset(repaymentPage, PAGE_SIZE),
      take: PAGE_SIZE,
      include: {
        staff: { select: { name: true } },
        bankAccount: { select: { name: true } },
        voucher: { select: { status: true } },
      },
    }),
    prisma.staffAdvanceRepayment.count({ where: repaymentWhere }),
  ]);

  const balances = await prisma.$transaction(async (tx) => {
    const out = [];
    for (const s of staffRows) {
      out.push({
        id: s.id,
        name: s.name,
        staffCode: s.staffCode ?? "",
        active: s.active,
        payType: s.payType,
        advancePaisa: Math.max(0, await staffAdvanceBalancePaisa(tx, s.id)),
      });
    }
    return out;
  });

  const activeStaff = balances.filter((b) => b.active);
  const withAdvance = balances.filter((b) => b.advancePaisa > 0);
  const totalAdvance = withAdvance.reduce((s, b) => s + b.advancePaisa, 0);

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Staff Advances</h1>
          <p className="text-sm text-muted-foreground">
            Advances paid to staff and recovered from payroll or cash repayment. Outstanding total:{" "}
            <span className="font-semibold text-foreground">{formatNPR(totalAdvance)}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {activeStaff.length > 0 ? (
            <Button asChild>
              <Link href={advanceHref} scroll={false}>
                <HandCoins className="h-4 w-4" /> Give advance
              </Link>
            </Button>
          ) : (
            <Button type="button" disabled title="Add active staff first">
              <HandCoins className="h-4 w-4" /> Give advance
            </Button>
          )}
          {withAdvance.length > 0 ? (
            <Button asChild variant="outline">
              <Link href={repayHref} scroll={false}>
                <HandCoins className="h-4 w-4" /> Record repayment
              </Link>
            </Button>
          ) : (
            <Button type="button" variant="outline" disabled title="No advance balance to repay">
              <HandCoins className="h-4 w-4" /> Record repayment
            </Button>
          )}
          <Button asChild variant="outline" size="sm">
            <Link href="/payroll">Payroll runs</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/payroll/payments">Staff payments</Link>
          </Button>
        </div>
      </div>

      {given && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" /> Advance {given} posted. Staff advance balance is updated.
        </div>
      )}
      {repaid && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" /> Repayment {repaid} posted. Advance balance is updated.
        </div>
      )}

      <RegisterFilterCard
        action="/payroll/advances"
        dateFilter={dateFilter}
        activeFilterCount={activeFilterCount}
        resultCount={totalAdvances + totalRepayments}
        resultLabel="advance records"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: q,
            placeholder: "Voucher no., staff or note",
            maxLength: REGISTER_SEARCH_MAX,
          },
          {
            kind: "select",
            name: "mode",
            label: "Mode",
            value: mode,
            options: MODE_OPTIONS,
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
            <CardTitle className="text-base">Outstanding advances</CardTitle>
            <Badge variant="secondary">{withAdvance.length}</Badge>
          </div>
          <CardDescription>Staff with an advance balance. Recover it from a payroll run or a repayment.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {withAdvance.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-muted-foreground">
              No outstanding advances. Use the Give advance button above.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Staff</th>
                    <th className="px-3 py-1.5 text-right font-medium">Advance balance</th>
                    <th className="px-3 py-1.5 text-right font-medium">Statement</th>
                  </tr>
                </thead>
                <tbody>
                  {withAdvance.map((b) => (
                    <tr key={b.id} className="border-t last:border-b-0">
                      <td className="px-3 py-1.5">
                        <p className="font-medium">{b.name}</p>
                        <p className="font-mono text-xs text-muted-foreground">{b.staffCode || "—"}</p>
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs font-semibold">
                        {formatNPR(b.advancePaisa)}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <Button asChild variant="outline" size="sm">
                          <Link href={`/payroll/staff/${b.id}`}>Statement</Link>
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

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">Recent advances</CardTitle>
              <Badge variant="secondary">{totalAdvances}</Badge>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {advances.length === 0 ? (
              <p className="px-6 py-6 text-center text-sm text-muted-foreground">
                {activeFilterCount > 0 ? (
                  <>
                    No advances match these filters.{" "}
                    <Link href="/payroll/advances" className="font-medium text-primary hover:underline">
                      Clear filters
                    </Link>
                  </>
                ) : (
                  "No advances yet."
                )}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="px-3 py-1.5 font-medium">Voucher</th>
                      <th className="px-3 py-1.5 font-medium">Staff</th>
                      <th className="px-3 py-1.5 text-right font-medium">Amount</th>
                      <th className="px-3 py-1.5 font-medium">Paid by</th>
                      <th className="px-3 py-1.5 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {advances.map((a) => (
                      <tr key={a.id} className="border-t last:border-b-0">
                        <td className="px-3 py-1.5 text-xs">
                          <p className="font-mono">{a.advanceNo}</p>
                          <p className="text-muted-foreground">{formatBsReadable(a.bsDate)}</p>
                        </td>
                        <td className="px-3 py-1.5 text-sm">{a.staff.name}</td>
                        <td className="px-3 py-1.5 text-right font-mono text-xs">{formatNPR(a.amountPaisa)}</td>
                        <td className="px-3 py-1.5 text-xs">
                          {a.mode === "BANK" ? a.bankAccount?.name ?? "Bank" : "Cash"}
                        </td>
                        <td className="px-3 py-1.5">
                          <Badge variant={a.voucher.status === "REVERSED" ? "warning" : "success"}>
                            {a.voucher.status === "REVERSED" ? "Reversed" : "Posted"}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pagination
              page={advancePage}
              totalItems={totalAdvances}
              pageSize={PAGE_SIZE}
              basePath="/payroll/advances"
              searchParams={listSearch}
              pageParam="apage"
              itemLabel="advances"
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">Recent repayments</CardTitle>
              <Badge variant="secondary">{totalRepayments}</Badge>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {repayments.length === 0 ? (
              <p className="px-6 py-6 text-center text-sm text-muted-foreground">
                {activeFilterCount > 0 ? (
                  <>
                    No repayments match these filters.{" "}
                    <Link href="/payroll/advances" className="font-medium text-primary hover:underline">
                      Clear filters
                    </Link>
                  </>
                ) : (
                  "No repayments yet."
                )}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="px-3 py-1.5 font-medium">Voucher</th>
                      <th className="px-3 py-1.5 font-medium">Staff</th>
                      <th className="px-3 py-1.5 text-right font-medium">Amount</th>
                      <th className="px-3 py-1.5 font-medium">Received in</th>
                      <th className="px-3 py-1.5 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {repayments.map((r) => (
                      <tr key={r.id} className="border-t last:border-b-0">
                        <td className="px-3 py-1.5 text-xs">
                          <p className="font-mono">{r.receiptNo}</p>
                          <p className="text-muted-foreground">{formatBsReadable(r.bsDate)}</p>
                        </td>
                        <td className="px-3 py-1.5 text-sm">{r.staff.name}</td>
                        <td className="px-3 py-1.5 text-right font-mono text-xs">{formatNPR(r.amountPaisa)}</td>
                        <td className="px-3 py-1.5 text-xs">
                          {r.mode === "BANK" ? r.bankAccount?.name ?? "Bank" : "Cash"}
                        </td>
                        <td className="px-3 py-1.5">
                          <Badge variant={r.voucher.status === "REVERSED" ? "warning" : "success"}>
                            {r.voucher.status === "REVERSED" ? "Reversed" : "Posted"}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pagination
              page={repaymentPage}
              totalItems={totalRepayments}
              pageSize={PAGE_SIZE}
              basePath="/payroll/advances"
              searchParams={listSearch}
              pageParam="rpage"
              itemLabel="repayments"
            />
          </CardContent>
        </Card>
      </div>

      {activeStaff.length > 0 && action === "advance" && (
        <QuickActionDialog
          title="Give advance"
          description="Dr 1300 Staff Advances / Cr Cash or Bank."
          closeHref={closeHref}
        >
          <GiveAdvanceForm staff={activeStaff.map((s) => ({ id: s.id, name: s.name }))} banks={banks} />
        </QuickActionDialog>
      )}
      {withAdvance.length > 0 && action === "repay" && (
        <QuickActionDialog
          title="Advance repayment"
          description="Dr Cash or Bank / Cr 1300 Staff Advances."
          closeHref={closeHref}
        >
          <RepayAdvanceForm
            staff={withAdvance.map((s) => ({ id: s.id, name: s.name, balancePaisa: s.advancePaisa }))}
            banks={banks}
          />
        </QuickActionDialog>
      )}
    </div>
  );
}
