import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, Landmark, Smartphone } from "lucide-react";
import { requireAdmin } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatAdDate, formatBsReadable, nepalToday } from "@/lib/dates";
import { formatNPR, paisaToInput } from "@/lib/money";
import { providerLabel } from "@/lib/payments";
import { listPendingQrCollections, type PendingQrCollectionGroup } from "@/lib/settlement-service";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  SettlementForm,
  UseSettlementLink,
  type SettlementFormGroup,
  type SettlementFormInitial,
} from "./settlement-form";

export const metadata: Metadata = { title: "QR & Wallet Settlements" };

function settlementUseHref(group: PendingQrCollectionGroup): string {
  const q = new URLSearchParams({
    source: group.sourceBankAccountId,
    groupDate: group.bsDate,
    provider: group.provider ?? "",
  });
  return `/settlements?${q.toString()}`;
}

export default async function SettlementsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; source?: string; groupDate?: string; provider?: string }>;
}) {
  await requireAdmin();
  const params = await searchParams;

  const [pending, banks, settlements] = await Promise.all([
    listPendingQrCollections(prisma),
    prisma.bankAccount.findMany({
      where: {
        active: true,
        account: { active: true },
        type: { in: ["CURRENT", "SAVINGS"] },
      },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.paymentSettlement.findMany({
      orderBy: { adDate: "desc" },
      take: 100,
      include: {
        sourceBankAccount: { select: { name: true } },
        bankAccount: { select: { name: true } },
        voucher: { select: { id: true, voucherNo: true } },
        createdBy: { select: { name: true } },
      },
    }),
  ]);

  const pendingGross = pending.reduce((s, g) => s + g.grossPaisa, 0);
  const pendingFee = pending.reduce((s, g) => s + g.postedFeePaisa, 0);
  const pendingNet = pending.reduce((s, g) => s + g.netPaisa, 0);

  const groups: SettlementFormGroup[] = pending.map((g) => ({
    key: g.key,
    label: `${formatBsReadable(g.bsDate)} BS · ${g.sourceBankAccountName} · ${
      g.provider ? providerLabel(g.provider) : "Provider chosen at settlement"
    } · ${g.count} collection${g.count === 1 ? "" : "s"} · net ${formatNPR(g.netPaisa)}`,
    sourceBankAccountId: g.sourceBankAccountId,
    collectionBsDate: g.bsDate,
    collectionProvider: g.provider ?? "",
    provider: g.provider ?? "",
    grossPaisa: g.grossPaisa,
    postedFeePaisa: g.postedFeePaisa,
  }));

  const selected =
    params.source && params.groupDate
      ? pending.find(
          (g) =>
            g.sourceBankAccountId === params.source &&
            g.bsDate === params.groupDate &&
            (g.provider ?? "") === (params.provider ?? ""),
        )
      : undefined;

  const initial: SettlementFormInitial = {
    provider: selected?.provider ?? "",
    groupKey: selected?.key ?? "",
    sourceBankAccountId: selected?.sourceBankAccountId ?? "",
    collectionBsDate: selected?.bsDate ?? "",
    collectionProvider: selected?.provider ?? "",
    bankAccountId: "",
    adDate: formatAdDate(nepalToday()),
    gross: selected ? paisaToInput(selected.grossPaisa) : "",
    fee: selected ? paisaToInput(selected.postedFeePaisa) : "",
    reference: "",
    note: "",
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Smartphone className="h-6 w-6 text-primary" /> QR &amp; Wallet Settlements
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Money collected into QR settlement accounts is pending until the provider pays it into
          your bank. Record each payout to post the settlement voucher and clear the pending
          collections.
        </p>
      </div>

      {params.saved && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          Settlement posted. The voucher is recorded and the collections are marked settled.
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Pending QR collections (gross)</CardDescription>
            <CardTitle className="text-2xl">{formatNPR(pendingGross)}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {pending.length} pending group{pending.length === 1 ? "" : "s"} from sales and due
            receipts
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Provider fees already posted</CardDescription>
            <CardTitle className="text-2xl">{formatNPR(pendingFee)}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Recorded on sales into QR settlement accounts
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Pending net in QR accounts</CardDescription>
            <CardTitle className="text-2xl">{formatNPR(pendingNet)}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Expected from the provider after fees
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Pending QR collections</CardTitle>
          <CardDescription>
            Sales payments and due receipts paid into QR settlement accounts, grouped by account,
            collection date and provider. Click Use to fill the settlement form.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {pending.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No pending QR collections. Sales and due receipts paid into a QR settlement account
              appear here until settled.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-2 font-medium">Collected (BS)</th>
                    <th className="px-3 py-2 font-medium">QR settlement account</th>
                    <th className="px-3 py-2 font-medium">Provider</th>
                    <th className="px-3 py-2 text-right font-medium">Sales</th>
                    <th className="px-3 py-2 text-right font-medium">Receipts</th>
                    <th className="px-3 py-2 text-right font-medium">Gross</th>
                    <th className="px-3 py-2 text-right font-medium">Fee posted</th>
                    <th className="px-3 py-2 text-right font-medium">Net in QR</th>
                    <th className="px-3 py-2 font-medium" />
                  </tr>
                </thead>
                <tbody>
                  {pending.map((g) => (
                    <tr key={g.key} className="border-t">
                      <td className="whitespace-nowrap px-3 py-2">
                        {formatBsReadable(g.bsDate)} BS
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-medium">{g.sourceBankAccountName}</div>
                        <Badge variant="warning" className="mt-1">
                          Pending
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        {g.provider ? (
                          providerLabel(g.provider)
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            Choose at settlement
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-xs">
                        {g.salesCount}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-xs">
                        {g.receiptsCount}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-xs">
                        {formatNPR(g.grossPaisa)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-xs">
                        {formatNPR(g.postedFeePaisa)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-xs font-semibold">
                        {formatNPR(g.netPaisa)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        <UseSettlementLink href={settlementUseHref(g)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            When a settlement is recorded, the QR settlement account is credited and the actual bank
            account is debited. Any new provider fee is debited to Bank Charges.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Landmark className="h-4 w-4 text-primary" /> Record a settlement
          </CardTitle>
          <CardDescription>
            Choose the actual bank account that received the provider payout. The gross must match
            the pending collection group. Sales fees were already posted, so enter the total
            provider fee for the group (not less than the fee already posted).
          </CardDescription>
        </CardHeader>
        <CardContent>
          {banks.length === 0 && (
            <p className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              Add an active current or savings bank account in Settings → Bank Accounts before
              recording a settlement.
            </p>
          )}
          <SettlementForm banks={banks} groups={groups} initial={initial} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Recorded settlements</CardTitle>
          <CardDescription>
            Each settlement moves money from a QR settlement account to an actual bank account and
            has a posted JOURNAL voucher.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {settlements.length === 0 ? (
            <p className="text-sm text-muted-foreground">No settlements recorded yet.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-2 font-medium">Settlement</th>
                    <th className="px-3 py-2 font-medium">Date (BS)</th>
                    <th className="px-3 py-2 font-medium">From QR account</th>
                    <th className="px-3 py-2 font-medium">To bank account</th>
                    <th className="px-3 py-2 font-medium">Provider</th>
                    <th className="px-3 py-2 text-right font-medium">Gross</th>
                    <th className="px-3 py-2 text-right font-medium">Fee</th>
                    <th className="px-3 py-2 text-right font-medium">Net</th>
                    <th className="px-3 py-2 font-medium">Voucher</th>
                  </tr>
                </thead>
                <tbody>
                  {settlements.map((s) => (
                    <tr key={s.id} className="border-t align-top">
                      <td className="px-3 py-2">
                        <div className="font-mono text-xs font-medium">{s.settlementNo}</div>
                        <div className="text-xs text-muted-foreground">
                          {s.reference || "—"} · {s.createdBy.name}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">{formatBsReadable(s.bsDate)} BS</td>
                      <td className="px-3 py-2">{s.sourceBankAccount.name}</td>
                      <td className="px-3 py-2">{s.bankAccount.name}</td>
                      <td className="whitespace-nowrap px-3 py-2">{providerLabel(s.provider)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-xs">
                        {formatNPR(s.grossPaisa)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-xs">
                        {formatNPR(s.feePaisa)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-xs font-semibold">
                        {formatNPR(s.netPaisa)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        {s.voucher ? (
                          <Link
                            href={`/reversals/${s.voucher.id}`}
                            className="font-mono text-xs text-primary hover:underline"
                          >
                            {s.voucher.voucherNo}
                          </Link>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
