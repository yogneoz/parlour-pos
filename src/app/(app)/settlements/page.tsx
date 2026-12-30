import type { Metadata } from "next";
import { CheckCircle2, CreditCard, Landmark } from "lucide-react";
import { requireUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { adToBs, formatAdDate, formatBsReadable, nepalToday } from "@/lib/dates";
import { formatNPR, paisaToInput } from "@/lib/money";
import { providerLabel } from "@/lib/payments";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { pageOffset, parsePage } from "@/lib/pagination";
import { SettlementForm, UseSettlementLink, type SettlementFormInitial } from "./settlement-form";

export const metadata: Metadata = { title: "QR & Wallet Settlements" };

type CollectionGroup = {
  key: string;
  bsDate: string;
  provider: string;
  bankAccountId: string;
  bankName: string;
  count: number;
  grossPaisa: number;
  feePaisa: number;
};

export default async function SettlementsPage({
  searchParams,
}: {
  searchParams: Promise<{
    saved?: string;
    provider?: string;
    bank?: string;
    gross?: string;
    fee?: string;
    date?: string;
    page?: string;
  }>;
}) {
  await requireUser();
  const params = await searchParams;
  const todayAd = formatAdDate(nepalToday());
  const page = parsePage(params.page);
  const PAGE_SIZE = 25;

  const [payments, settlements, totalSettlements, banks] = await Promise.all([
    prisma.salePayment.findMany({
      where: {
        mode: "BANK",
        provider: { not: null },
        sale: { voucher: { status: { not: "REVERSED" } } },
      },
      orderBy: [{ sale: { adDate: "desc" } }],
      select: {
        amountPaisa: true,
        feePaisa: true,
        provider: true,
        bankAccountId: true,
        bankAccount: { select: { name: true } },
        sale: { select: { bsDate: true } },
      },
    }),
    prisma.paymentSettlement.findMany({
      orderBy: [{ adDate: "desc" }, { createdAt: "desc" }],
      skip: pageOffset(page, PAGE_SIZE),
      take: PAGE_SIZE,
      include: {
        bankAccount: { select: { name: true } },
        createdBy: { select: { name: true } },
      },
    }),
    prisma.paymentSettlement.count(),
    prisma.bankAccount.findMany({
      where: { active: true, account: { active: true } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);

  const groupMap = new Map<string, CollectionGroup>();
  for (const p of payments) {
    const provider = p.provider ?? "OTHER";
    const bankAccountId = p.bankAccountId ?? "";
    const key = `${p.sale.bsDate}|${provider}|${bankAccountId}`;
    const group = groupMap.get(key) ?? {
      key,
      bsDate: p.sale.bsDate,
      provider,
      bankAccountId,
      bankName: p.bankAccount?.name ?? "—",
      count: 0,
      grossPaisa: 0,
      feePaisa: 0,
    };
    group.count += 1;
    group.grossPaisa += p.amountPaisa;
    group.feePaisa += p.feePaisa;
    groupMap.set(key, group);
  }
  const groups = [...groupMap.values()]
    .sort((a, b) => (a.bsDate < b.bsDate ? 1 : a.bsDate > b.bsDate ? -1 : 0) || b.grossPaisa - a.grossPaisa)
    .slice(0, 40);

  const totalGross = groups.reduce((acc, g) => acc + g.grossPaisa, 0);
  const totalFee = groups.reduce((acc, g) => acc + g.feePaisa, 0);

  const initial: SettlementFormInitial = {
    provider: params.provider ?? "",
    bankAccountId: params.bank ?? "",
    adDate: params.date ?? todayAd,
    gross: params.gross ? paisaToInput(Number(params.gross)) : "",
    fee: params.fee ? paisaToInput(Number(params.fee)) : "",
    reference: "",
    note: "",
  };
  // Remount the form when the "Use" link changes the query or a save redirects.
  const formKey = [params.provider, params.bank, params.gross, params.fee, params.date, params.saved]
    .map((value) => value ?? "")
    .join("|");

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight">QR &amp; Wallet Settlements</h1>
        <p className="text-sm text-muted-foreground">
          Track QR and wallet collections by provider and day, and record each provider settlement
          paid into the bank account.
        </p>
      </div>

      {params.saved && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" /> Settlement recorded.
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>QR / wallet collections (last 40 day groups)</CardDescription>
            <CardTitle className="font-mono text-xl">{formatNPR(totalGross)}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Provider fees on shown groups</CardDescription>
            <CardTitle className="font-mono text-xl">{formatNPR(totalFee)}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Net to bank on shown groups</CardDescription>
            <CardTitle className="font-mono text-xl">{formatNPR(totalGross - totalFee)}</CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">QR / wallet collections by day and provider</CardTitle>
            <Badge variant="secondary">{groups.length}</Badge>
          </div>
          <CardDescription>
            From posted sales with a payment provider. The sale already debits the bank with the net
            amount and posts the fee to Bank Charges. Use a row to fill the settlement form.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {groups.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
              <CreditCard className="h-8 w-8 text-muted-foreground/50" />
              No QR or wallet collections yet. Choose a provider on a bank payment at POS.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Date (BS)</th>
                    <th className="px-4 py-2 font-medium">Provider</th>
                    <th className="hidden px-4 py-2 font-medium md:table-cell">Bank account</th>
                    <th className="px-4 py-2 text-right font-medium">Payments</th>
                    <th className="px-4 py-2 text-right font-medium">Gross</th>
                    <th className="px-4 py-2 text-right font-medium">Fee</th>
                    <th className="px-4 py-2 text-right font-medium">Net</th>
                    <th className="px-4 py-2 text-right font-medium">Use</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map((g) => {
                    const query = new URLSearchParams({
                      provider: g.provider,
                      bank: g.bankAccountId,
                      gross: String(g.grossPaisa),
                      fee: String(g.feePaisa),
                      date: todayAd,
                    });
                    return (
                      <tr key={g.key} className="border-t last:border-b-0">
                        <td className="whitespace-nowrap px-4 py-2 text-xs">
                          {formatBsReadable(g.bsDate)} BS
                        </td>
                        <td className="px-4 py-2 text-xs font-medium">{providerLabel(g.provider)}</td>
                        <td className="hidden px-4 py-2 text-xs md:table-cell">{g.bankName}</td>
                        <td className="px-4 py-2 text-right font-mono text-xs">{g.count}</td>
                        <td className="px-4 py-2 text-right font-mono text-xs">{formatNPR(g.grossPaisa)}</td>
                        <td className="px-4 py-2 text-right font-mono text-xs">{formatNPR(g.feePaisa)}</td>
                        <td className="px-4 py-2 text-right font-mono text-xs font-semibold">
                          {formatNPR(g.grossPaisa - g.feePaisa)}
                        </td>
                        <td className="px-4 py-2 text-right">
                          <UseSettlementLink href={`/settlements?${query.toString()}#form`} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card id="form">
        <CardHeader>
          <CardTitle>Record a settlement</CardTitle>
          <CardDescription>
            A memo record that the provider paid the collected money into the bank. It writes no
            voucher because the sales already posted the bank and fee entries.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <SettlementForm key={formKey} banks={banks} initial={initial} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Recorded settlements</CardTitle>
            <Badge variant="secondary">{totalSettlements}</Badge>
          </div>
          <CardDescription>Newest first.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {settlements.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
              <Landmark className="h-8 w-8 text-muted-foreground/50" />
              No settlements recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Settlement no.</th>
                    <th className="px-4 py-2 font-medium">Date (BS)</th>
                    <th className="px-4 py-2 font-medium">Provider</th>
                    <th className="hidden px-4 py-2 font-medium md:table-cell">Bank</th>
                    <th className="px-4 py-2 text-right font-medium">Gross</th>
                    <th className="px-4 py-2 text-right font-medium">Fee</th>
                    <th className="px-4 py-2 text-right font-medium">Net</th>
                    <th className="hidden px-4 py-2 font-medium lg:table-cell">Reference</th>
                  </tr>
                </thead>
                <tbody>
                  {settlements.map((s) => (
                    <tr key={s.id} className="border-t last:border-b-0">
                      <td className="whitespace-nowrap px-4 py-2 font-mono text-xs font-semibold">
                        {s.settlementNo}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 text-xs">
                        {formatBsReadable(adToBs(s.adDate))} BS
                      </td>
                      <td className="px-4 py-2 text-xs">{providerLabel(s.provider)}</td>
                      <td className="hidden px-4 py-2 text-xs md:table-cell">{s.bankAccount.name}</td>
                      <td className="px-4 py-2 text-right font-mono text-xs">{formatNPR(s.grossPaisa)}</td>
                      <td className="px-4 py-2 text-right font-mono text-xs">{formatNPR(s.feePaisa)}</td>
                      <td className="px-4 py-2 text-right font-mono text-xs font-semibold">
                        {formatNPR(s.netPaisa)}
                      </td>
                      <td className="hidden px-4 py-2 text-xs text-muted-foreground lg:table-cell">
                        {s.reference || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            page={page}
            totalItems={totalSettlements}
            pageSize={PAGE_SIZE}
            basePath="/settlements"
            itemLabel="settlements"
          />
        </CardContent>
      </Card>
    </div>
  );
}
