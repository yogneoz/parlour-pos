import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { CheckCircle2, FileMinus } from "lucide-react";
import { requireAdmin } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatAdDate, formatAdReadable, formatBsReadable, nepalToday } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { voucherTypeLabel } from "@/lib/reports/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { pageOffset, parsePage } from "@/lib/pagination";
import { VoucherEntryForm } from "@/components/voucher-entry-form";
import { createNoteAction } from "./actions";

export const metadata: Metadata = { title: "Credit & Debit Notes" };

export default async function NotesPage({
  searchParams,
}: {
  searchParams: Promise<{ posted?: string; id?: string; page?: string }>;
}) {
  await requireAdmin();
  const { posted, id, page: pageParam } = await searchParams;
  const page = parsePage(pageParam);
  const PAGE_SIZE = 20;
  const recentWhere: Prisma.VoucherWhereInput = {
    type: { in: ["CREDIT_NOTE", "DEBIT_NOTE"] },
  };

  const [accounts, customers, vendors, recent, totalRecent] = await Promise.all([
    prisma.account.findMany({
      where: { active: true, isGroup: false, isTill: false },
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true, type: true },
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

  const postedNo =
    posted && /^(CRN|DBN)-\d{4}-\d{4}$/.test(posted) ? posted : null;
  const postedId = id && /^[A-Za-z0-9_-]+$/.test(id) ? id : null;
  const defaultDate = formatAdDate(nepalToday());

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-1">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <FileMinus className="h-6 w-6 text-primary" /> Credit &amp; Debit Notes
        </h1>
        <p className="text-sm text-muted-foreground">
          Post credit notes (CRN) and debit notes (DBN) for returns and adjustments with balanced
          debit and credit lines and an optional customer or vendor party. Admin only.
        </p>
      </div>

      {postedNo && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            Note {postedNo} posted to the ledger.
          </span>
          {postedId && (
            <Button asChild variant="outline" size="sm">
              <Link href={`/reversals/${postedId}`}>View note</Link>
            </Button>
          )}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">New credit / debit note</CardTitle>
          <CardDescription>
            Credit notes (CRN) record customer returns, allowances or reductions, for example Dr
            revenue / Cr receivable (customer) or Cr petty cash / bank. Debit notes (DBN) record
            vendor returns, claims or adjustments, for example Dr payable (vendor) / Cr inventory
            or expense. Notes do not change stock quantities: use Voucher Reversal for a full
            sale or purchase return, or Stock &amp; Inventory for quantity adjustments.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <VoucherEntryForm
            action={createNoteAction}
            kinds={[
              {
                value: "CREDIT_NOTE",
                label: "Credit note (CRN)",
                button: "Post credit note",
                summary:
                  "Posts a balanced CREDIT_NOTE voucher (CRN), for example Dr revenue / Cr receivable (customer) or Cr petty cash / bank.",
              },
              {
                value: "DEBIT_NOTE",
                label: "Debit note (DBN)",
                button: "Post debit note",
                summary:
                  "Posts a balanced DEBIT_NOTE voucher (DBN), for example Dr payable (vendor) / Cr inventory or expense.",
              },
            ]}
            defaultKind="CREDIT_NOTE"
            kindHint="Credit note CRN, or debit note DBN"
            accounts={accounts}
            customers={customers}
            vendors={vendors}
            defaultDate={defaultDate}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Recent credit and debit notes</CardTitle>
            <Badge variant="secondary">{totalRecent}</Badge>
          </div>
          <CardDescription>
            Newest first. Open View to inspect or reverse a credit or debit note.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {recent.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-muted-foreground">
              No credit or debit notes yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Note</th>
                    <th className="px-4 py-2 font-medium">Date</th>
                    <th className="px-4 py-2 font-medium">Kind</th>
                    <th className="hidden px-4 py-2 font-medium md:table-cell">Narration</th>
                    <th className="hidden px-4 py-2 font-medium lg:table-cell">Party</th>
                    <th className="px-4 py-2 text-right font-medium">Amount</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 text-right font-medium">Action</th>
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
                        <td className="whitespace-nowrap px-4 py-2 font-mono text-xs font-semibold">
                          <Link href={`/reversals/${v.id}`} className="hover:underline">
                            {v.voucherNo}
                          </Link>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2 text-xs">
                          {formatBsReadable(v.bsDate)} BS
                          <span className="block text-[11px] text-muted-foreground">
                            {formatAdReadable(v.adDate)}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2 text-xs">
                          {voucherTypeLabel(v.type)}
                        </td>
                        <td className="hidden max-w-64 px-4 py-2 text-xs text-muted-foreground md:table-cell">
                          {v.narration || "—"}
                          <span className="block text-[11px]">by {v.createdBy.name}</span>
                        </td>
                        <td className="hidden px-4 py-2 text-xs text-muted-foreground lg:table-cell">
                          {partyLabels.length > 0 ? partyLabels.join(", ") : "—"}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2 text-right font-mono text-xs font-semibold">
                          {formatNPR(v.totalPaisa)}
                        </td>
                        <td className="px-4 py-2">
                          {v.status === "REVERSED" ? (
                            <Badge variant="muted">Reversed</Badge>
                          ) : (
                            <Badge variant="success">Posted</Badge>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2 text-right">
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
            basePath="/notes"
            itemLabel="notes"
          />
        </CardContent>
      </Card>
    </div>
  );
}
