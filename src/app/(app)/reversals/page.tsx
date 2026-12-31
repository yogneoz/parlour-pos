import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { RotateCcw, Search, Undo2 } from "lucide-react";
import { requireAdmin } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatAdReadable, formatBsReadable } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { voucherTypeLabel } from "@/lib/reports/types";
import { isReversibleVoucher } from "@/lib/reversal-service";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { pageOffset, parsePage } from "@/lib/pagination";

export const metadata: Metadata = { title: "Voucher Reversal" };

export default async function ReversalsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  await requireAdmin();
  const { q, page: pageParam } = await searchParams;
  const query = (q ?? "").trim().slice(0, 60);
  const page = parsePage(pageParam);
  const PAGE_SIZE = 50;
  const where: Prisma.VoucherWhereInput = query
    ? {
        OR: [{ voucherNo: { contains: query } }, { narration: { contains: query } }],
      }
    : {};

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
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Undo2 className="h-6 w-6 text-primary" /> Voucher Reversal
          </h1>
          <p className="text-sm text-muted-foreground">
            Reverse a posted voucher with a new REVERSAL voucher. The original is marked Reversed
            and is never deleted. Both stay in reports and net to zero. Admin only.
          </p>
        </div>
        <form method="get" action="/reversals" className="flex items-center gap-2">
          <Input
            name="q"
            defaultValue={query}
            placeholder="Voucher no. or narration"
            className="h-9 w-56"
            aria-label="Search vouchers"
          />
          <Button type="submit" variant="outline" size="sm">
            <Search className="h-3.5 w-3.5" /> Search
          </Button>
        </form>
      </div>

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
              {query
                ? `No vouchers match "${query}".`
                : "No vouchers yet. Sales, purchases, receipts, payments and other posted entries appear here."}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Voucher</th>
                    <th className="px-4 py-2 font-medium">Date</th>
                    <th className="px-4 py-2 font-medium">Type</th>
                    <th className="hidden px-4 py-2 font-medium md:table-cell">Narration</th>
                    <th className="px-4 py-2 text-right font-medium">Amount</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {vouchers.map((v) => (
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
                      <td className="whitespace-nowrap px-4 py-2 text-xs">{voucherTypeLabel(v.type)}</td>
                      <td className="hidden px-4 py-2 text-xs text-muted-foreground md:table-cell">
                        {v.narration || "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 text-right font-mono text-xs font-semibold">
                        {formatNPR(v.totalPaisa)}
                      </td>
                      <td className="px-4 py-2">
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
                      <td className="whitespace-nowrap px-4 py-2 text-right">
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
            searchParams={{ q: query || undefined }}
            itemLabel="vouchers"
          />
        </CardContent>
      </Card>
    </div>
  );
}
