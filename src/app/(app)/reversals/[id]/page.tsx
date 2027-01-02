import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ArrowLeft, CheckCircle2, Info, Lock, RotateCcw } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatAdDate, formatAdReadable, formatBsReadable, nepalToday } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { voucherTypeLabel } from "@/lib/reports/types";
import { isReversibleVoucher } from "@/lib/reversal-service";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { QuickActionDialog } from "@/components/ui/quick-action-dialog";
import { ReversalForm } from "./reversal-form";

export const metadata: Metadata = { title: "Reverse Voucher" };

export default async function VoucherDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ done?: string; action?: string }>;
}) {
  await requirePermission("finance.reversals");
  const { id } = await params;
  const { done, action } = await searchParams;

  const voucher = await prisma.voucher.findUnique({
    where: { id },
    include: {
      lines: { include: { account: { select: { code: true, name: true } } } },
      createdBy: { select: { name: true } },
      reversedBy: { select: { id: true, voucherNo: true, adDate: true, bsDate: true } },
      reverses: { select: { id: true, voucherNo: true } },
      tillMovement: { select: { type: true, amountPaisa: true } },
      tillSession: { select: { sessionNo: true } },
      openingTillSession: { select: { sessionNo: true } },
      handoverTillSession: { select: { sessionNo: true } },
      sale: { select: { items: { select: { kind: true } } } },
      purchase: { select: { id: true } },
      stockAdjustment: { select: { qtyMilli: true } },
      paymentSettlement: { select: { settlementNo: true } },
    },
  });
  if (!voucher) notFound();

  const customerIds = [
    ...new Set(
      voucher.lines
        .filter((l) => l.partyType === "CUSTOMER" && l.partyId)
        .map((l) => l.partyId as string),
    ),
  ];
  const vendorIds = [
    ...new Set(
      voucher.lines
        .filter((l) => l.partyType === "VENDOR" && l.partyId)
        .map((l) => l.partyId as string),
    ),
  ];
  const [customers, vendors] = await Promise.all([
    customerIds.length
      ? prisma.customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, name: true } })
      : [],
    vendorIds.length
      ? prisma.vendor.findMany({ where: { id: { in: vendorIds } }, select: { id: true, name: true } })
      : [],
  ]);
  const customerName = new Map(customers.map((c) => [c.id, c.name]));
  const vendorName = new Map(vendors.map((v) => [v.id, v.name]));

  const totalDebit = voucher.lines.reduce((s, l) => s + l.debitPaisa, 0);
  const totalCredit = voucher.lines.reduce((s, l) => s + l.creditPaisa, 0);
  const reversible = isReversibleVoucher(voucher);
  const tillLockedSessionNo =
    voucher.tillSession?.sessionNo ??
    voucher.openingTillSession?.sessionNo ??
    voucher.handoverTillSession?.sessionNo ??
    null;
  const tillLocked = tillLockedSessionNo !== null;

  const partyText = (line: (typeof voucher.lines)[number]) => {
    if (line.partyType === "CUSTOMER" && line.partyId) {
      return `${customerName.get(line.partyId) ?? "Customer"} (customer)`;
    }
    if (line.partyType === "VENDOR" && line.partyId) {
      return `${vendorName.get(line.partyId) ?? "Vendor"} (vendor)`;
    }
    return "—";
  };

  const effectNotes: string[] = [];
  if (voucher.sale) {
    if (voucher.sale.items.some((i) => i.kind === "RETAIL_PRODUCT")) {
      effectNotes.push("The retail products on this bill go back into stock.");
    }
    if (voucher.tillMovement) {
      effectNotes.push("The cash part goes out of the open till as a Cash refund entry.");
    }
  } else if (voucher.purchase) {
    effectNotes.push(
      "The purchased quantity is taken out of stock and the average cost is set again. Enough stock must be on hand.",
    );
    if (voucher.tillMovement) {
      effectNotes.push("The cash paid for this bill comes back into the open till as Cash in.");
    }
  } else if (voucher.stockAdjustment) {
    effectNotes.push("The adjusted quantity goes back into stock.");
  } else if (voucher.tillMovement) {
    effectNotes.push(
      voucher.tillMovement.type === "CASH_OUT" || voucher.tillMovement.type === "REFUND"
        ? "The cash that left the till comes back into the open till as Cash in."
        : "The cash that came into the till goes out of the open till as a Cash refund.",
    );
  }

  return (
    <div className="mx-auto w-full max-w-7xl space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-bold tracking-tight">
            {voucher.voucherNo}
            {voucher.type === "REVERSAL" ? (
              <Badge variant="warning">Reversal</Badge>
            ) : voucher.status === "REVERSED" ? (
              <Badge variant="muted">Reversed</Badge>
            ) : (
              <Badge variant="success">Posted</Badge>
            )}
          </h1>
          <p className="text-sm text-muted-foreground">
            {voucherTypeLabel(voucher.type)} · {formatBsReadable(voucher.bsDate)} BS (
            {formatAdReadable(voucher.adDate)})
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {reversible && (
            <Button asChild>
              <Link href={`/reversals/${voucher.id}?action=reverse`} scroll={false}>
                <RotateCcw className="h-4 w-4" /> Reverse voucher
              </Link>
            </Button>
          )}
          <Button asChild variant="ghost" size="sm">
            <Link href="/reversals">
              <ArrowLeft className="h-4 w-4" /> All vouchers
            </Link>
          </Button>
        </div>
      </div>

      {done && voucher.type === "REVERSAL" && voucher.reverses && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          Reversal {voucher.voucherNo} posted. {voucher.reverses.voucherNo} is marked Reversed. Both
          vouchers stay in reports and net to zero.
        </div>
      )}

      {voucher.reversedBy && (
        <Card className="border-slate-200 bg-muted/40">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
            <div className="flex items-start gap-2">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              <div>
                <p className="font-medium">
                  This voucher is reversed by {voucher.reversedBy.voucherNo}.
                </p>
                <p className="text-xs text-muted-foreground">
                  Reversal posted on {formatBsReadable(voucher.reversedBy.bsDate)} BS (
                  {formatAdReadable(voucher.reversedBy.adDate)}). Both vouchers stay in reports and
                  net to zero.
                </p>
              </div>
            </div>
            <Button asChild variant="outline" size="sm">
              <Link href={`/reversals/${voucher.reversedBy.id}`}>View reversal voucher</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {voucher.reverses && (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
            <div className="flex items-start gap-2">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              <p>
                This is a reversal voucher for {voucher.reverses.voucherNo}. A reversal voucher
                cannot be reversed.
              </p>
            </div>
            <Button asChild variant="outline" size="sm">
              <Link href={`/reversals/${voucher.reverses.id}`}>View original voucher</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Voucher details</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="text-xs uppercase tracking-wide text-muted-foreground">Type</dt>
              <dd className="mt-0.5 font-medium">{voucherTypeLabel(voucher.type)}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-muted-foreground">Date (BS)</dt>
              <dd className="mt-0.5 font-medium">
                {formatBsReadable(voucher.bsDate)} BS{" "}
                <span className="text-xs text-muted-foreground">· FY {voucher.bsFiscalYear}</span>
              </dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-muted-foreground">Date (AD)</dt>
              <dd className="mt-0.5 font-medium">{formatAdReadable(voucher.adDate)}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-muted-foreground">Posted by</dt>
              <dd className="mt-0.5 font-medium">{voucher.createdBy.name}</dd>
            </div>
          </dl>
          <div className="rounded-lg bg-muted/60 px-3 py-2 text-sm">
            <span className="text-muted-foreground">Narration: </span>
            {voucher.narration || "—"}
          </div>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="px-3 py-1.5 font-medium">Ledger</th>
                  <th className="hidden px-3 py-1.5 font-medium sm:table-cell">Party</th>
                  <th className="px-3 py-1.5 text-right font-medium">Debit</th>
                  <th className="px-3 py-1.5 text-right font-medium">Credit</th>
                </tr>
              </thead>
              <tbody>
                {voucher.lines.map((l) => (
                  <tr key={l.id} className="border-t">
                    <td className="px-3 py-1.5 text-xs">
                      {l.account.code} {l.account.name}
                    </td>
                    <td className="hidden px-3 py-1.5 text-xs text-muted-foreground sm:table-cell">
                      {partyText(l)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono text-xs">
                      {l.debitPaisa > 0 ? formatNPR(l.debitPaisa) : "—"}
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono text-xs">
                      {l.creditPaisa > 0 ? formatNPR(l.creditPaisa) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t bg-muted/30 font-semibold">
                  <td className="px-3 py-1.5 text-xs" colSpan={2}>
                    Total
                  </td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono text-xs">
                    {formatNPR(totalDebit)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono text-xs">
                    {formatNPR(totalCredit)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </CardContent>
      </Card>

      {tillLocked && (
        <Card className="border-amber-200 bg-amber-50/60">
          <CardContent className="flex items-start gap-3 p-4 text-sm">
            <Lock className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
            <div>
              <p className="font-medium text-amber-900">Till vouchers cannot be reversed.</p>
              <p className="mt-1 text-xs text-amber-900/80">
                This voucher belongs to till session {tillLockedSessionNo}. The opening float, cash
                handover and over/short entries are locked with the till session so the books keep
                matching the cash drawer. Post a journal or expense correction if something needs
                a fix.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {!tillLocked && !reversible && !voucher.reversedBy && !voucher.reverses && (
        <Card>
          <CardContent className="flex items-start gap-3 p-4 text-sm">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            <p>This voucher cannot be reversed.</p>
          </CardContent>
        </Card>
      )}

      {reversible && action === "reverse" && (
        <QuickActionDialog
          title="Reverse this voucher"
          description="Choose the reversal date and add an optional reason. The reversal posts at once and updates stock, dues and the till in the same transaction."
          closeHref={`/reversals/${voucher.id}`}
        >
          <div className="space-y-4">
            <ul className="list-disc space-y-1 pl-5 text-xs leading-relaxed text-muted-foreground">
              <li>A new REVERSAL voucher swaps every debit and credit line.</li>
              <li>The original voucher is marked Reversed. Neither voucher is deleted or edited.</li>
              <li>Both vouchers stay in the day book, ledger and other reports and net to zero.</li>
              {effectNotes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
            <ReversalForm
              voucherId={voucher.id}
              voucherNo={voucher.voucherNo}
              totalText={formatNPR(voucher.totalPaisa)}
              defaultDate={formatAdDate(nepalToday())}
              needsTill={Boolean(voucher.tillMovement)}
            />
          </div>
        </QuickActionDialog>
      )}
    </div>
  );
}
