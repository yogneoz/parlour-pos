import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, FileCheck2, Lock, ReceiptText } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { adToBs, formatAdDate, formatAdReadable, formatBsReadable, nepalToday } from "@/lib/dates";
import { formatNPR } from "@/lib/money";
import { companyBillingType } from "@/lib/tax";
import { getSelectedFiscalYear } from "@/lib/fiscal-year";
import { bsMonthOptionsForFiscalYear } from "@/lib/register-filters";
import {
  bsMonthLabel,
  computeVatReturn,
  isBsMonthKey,
  type VatFigures,
} from "@/lib/vat-return-service";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { QuickActionDialog } from "@/components/ui/quick-action-dialog";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { VatReturnForm } from "./vat-return-form";

export const metadata: Metadata = { title: "VAT Returns" };

function FigureRow({
  label,
  value,
  bold,
  hint,
}: {
  label: string;
  value: string;
  bold?: boolean;
  hint?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b py-2 last:border-b-0">
      <span className={bold ? "text-sm font-semibold" : "text-sm"}>
        {label}
        {hint ? <span className="block text-xs text-muted-foreground">{hint}</span> : null}
      </span>
      <span className={bold ? "font-mono text-sm font-semibold" : "font-mono text-sm"}>{value}</span>
    </div>
  );
}

export default async function VatReturnsPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; saved?: string; filed?: string; action?: string }>;
}) {
  await requirePermission("reports.vat");
  const params = await searchParams;
  const action = params.action;
  const selectedFiscalYear = await getSelectedFiscalYear();
  const company = await prisma.companyProfile.findUnique({
    where: { id: 1 },
    select: { billingType: true, vatEnabled: true },
  });

  if (companyBillingType(company) !== "VAT") {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <div className="flex flex-col gap-0.5">
          <h1 className="text-xl font-bold tracking-tight">Monthly VAT Returns</h1>
          <p className="text-sm text-muted-foreground">
            VAT return tracker by BS month for VAT-registered businesses.
          </p>
        </div>
        <Card className="border-dashed">
          <CardHeader className="items-center text-center">
            <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
              <ReceiptText className="h-6 w-6 text-muted-foreground" />
            </div>
            <CardTitle>VAT Returns is off for PAN billing</CardTitle>
            <CardDescription>
              This company uses PAN billing. PAN taxpayers do not charge VAT, do not claim
              input VAT, and do not file monthly VAT returns. Bills print as PAN Invoice with no
              VAT line.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col items-center gap-2 text-center">
            <Button asChild>
              <Link href="/settings/company">Open Company Profile &amp; Setup</Link>
            </Button>
            <p className="text-xs text-muted-foreground">
              Switch the billing type to VAT in Company Profile &amp; Setup to use this tracker.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const today = nepalToday();
  const currentKey = adToBs(today).slice(0, 7);
  const fiscalYearMonths = bsMonthOptionsForFiscalYear(selectedFiscalYear);
  const fiscalMonthKeys = fiscalYearMonths.map((option) => option.value);
  const defaultMonthKey = fiscalMonthKeys.includes(currentKey)
    ? currentKey
    : (fiscalMonthKeys[fiscalMonthKeys.length - 1] ?? currentKey);
  const requested = params.month ?? "";
  const monthKey =
    requested && fiscalMonthKeys.includes(requested) ? requested : defaultMonthKey;

  let figures: VatFigures | null = null;
  let figureError: string | null = null;
  if (isBsMonthKey(monthKey)) {
    try {
      figures = await computeVatReturn(prisma, monthKey);
    } catch (err) {
      figureError = err instanceof Error ? err.message : "Could not compute VAT figures.";
    }
  } else {
    figureError = "Choose a valid BS month.";
  }

  const [savedReturn, savedList] = await Promise.all([
    isBsMonthKey(monthKey)
      ? prisma.vatReturn.findUnique({ where: { periodKey: monthKey } })
      : Promise.resolve(null),
    prisma.vatReturn.findMany({ orderBy: { periodKey: "desc" }, take: 24 }),
  ]);

  const monthOptions = [...fiscalYearMonths].reverse();

  const locked = savedReturn?.status === "FILED";
  const snapshotDiffers =
    savedReturn && figures
      ? savedReturn.taxableSalesPaisa !== figures.taxableSalesPaisa ||
        savedReturn.outputVatPaisa !== figures.outputVatPaisa ||
        savedReturn.inputVatPaisa !== figures.inputVatPaisa ||
        savedReturn.creditBroughtForwardPaisa !== figures.creditBroughtForwardPaisa ||
        savedReturn.netPayablePaisa !== figures.netPayablePaisa ||
        savedReturn.creditCarriedForwardPaisa !== figures.creditCarriedForwardPaisa
      : false;
  const monthLabel = isBsMonthKey(monthKey) ? bsMonthLabel(monthKey) : monthKey;
  const closeHref = params.month
    ? `/vat-returns?month=${encodeURIComponent(monthKey)}`
    : "/vat-returns";
  const returnHref = `${closeHref}${closeHref.includes("?") ? "&" : "?"}action=return`;
  const canOpenReturn = locked || Boolean(figures);

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="text-xl font-bold tracking-tight">Monthly VAT Returns</h1>
          <p className="text-sm text-muted-foreground">
            VAT return tracker by BS month. Figures come from posted sales, sales returns, purchases
            and purchase returns (reversed vouchers excluded). Credit carries forward to the next
            BS month.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-end gap-2">
          <form method="get" action="/vat-returns" className="flex items-end gap-2">
          <label htmlFor="vat-month" className="sr-only">
            BS month
          </label>
          <SearchableSelect
            id="vat-month"
            name="month"
            defaultValue={isBsMonthKey(monthKey) ? monthKey : ""}
            options={monthOptions.map((option) => ({
              value: option.value,
              label: option.label,
              keywords: `${option.value} ${bsMonthLabel(option.value)}`,
            }))}
            placeholder={`Choose BS month (FY ${selectedFiscalYear})`}
            searchPlaceholder="Search BS month..."
            size="md"
            className="w-64 max-w-full"
          />
          <Button type="submit" variant="outline">
            Show month
          </Button>
          </form>
          {canOpenReturn ? (
            <Button asChild>
              <Link href={returnHref} scroll={false}>
                <FileCheck2 className="h-4 w-4" />{" "}
                {locked ? "Filed return" : savedReturn ? "Edit draft" : "Save VAT return"}
              </Link>
            </Button>
          ) : (
            <Button type="button" disabled title="Fix the VAT figures for this month first.">
              <FileCheck2 className="h-4 w-4" /> Save VAT return
            </Button>
          )}
        </div>
      </div>

      {params.filed && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" /> Return marked as filed and locked.
        </div>
      )}
      {params.saved && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" /> Draft saved for {monthLabel}.
        </div>
      )}

      <div className="grid gap-6">
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">VAT position — {monthLabel}</CardTitle>
              {locked ? (
                <Badge variant="success">
                  <Lock className="mr-1 h-3 w-3" /> Filed
                </Badge>
              ) : savedReturn ? (
                <Badge variant="warning">Draft saved</Badge>
              ) : (
                <Badge variant="muted">Not saved</Badge>
              )}
            </div>
            <CardDescription>
              Live figures from posted vouchers in BS month {monthKey}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {figureError || !figures ? (
              <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-destructive">
                {figureError ?? "Could not compute VAT figures."}
              </p>
            ) : (
              <>
                <FigureRow label="Taxable sales" value={formatNPR(figures.taxableSalesPaisa)} />
                <FigureRow label="Output VAT" value={formatNPR(figures.outputVatPaisa)} />
                <FigureRow
                  label="Taxable purchases"
                  value={formatNPR(figures.taxablePurchasesPaisa)}
                />
                <FigureRow label="Input VAT" value={formatNPR(figures.inputVatPaisa)} />
                <FigureRow
                  label="Less: credit brought forward"
                  value={formatNPR(figures.creditBroughtForwardPaisa)}
                  hint="Credit carried forward from the previous BS month's saved return."
                />
                <FigureRow
                  label="Net VAT payable"
                  value={formatNPR(figures.netPayablePaisa)}
                  bold
                />
                <FigureRow
                  label="Credit carried forward"
                  value={formatNPR(figures.creditCarriedForwardPaisa)}
                  bold
                  hint="Used as credit brought forward in the next month."
                />
                {locked && (
                  <p className="mt-3 flex items-start gap-2 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
                    <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    This month is filed and locked. Live figures may differ from the filed snapshot
                    if vouchers changed later; the filed snapshot is shown in the list below.
                  </p>
                )}
                {!locked && figures.previousMonthStatus !== "FILED" && (
                  <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    {figures.previousMonthStatus === "NONE"
                      ? `${bsMonthLabel(figures.previousMonthKey)} has no saved return. Credit brought forward is Rs. 0; save the previous month first if it had credit to carry.`
                      : `${bsMonthLabel(figures.previousMonthKey)} is still a draft. Credit brought forward uses its saved draft figures; file it before you file this month.`}
                  </p>
                )}
                {!locked && snapshotDiffers && (
                  <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    Figures changed since the last save. Save the draft again to update the stored
                    snapshot.
                  </p>
                )}
              </>
            )}
          </CardContent>
        </Card>

      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Saved VAT returns</CardTitle>
            <Badge variant="secondary">{savedList.length}</Badge>
          </div>
          <CardDescription>
            Latest 24 saved months. Open a month to see its live position.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {savedList.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
              <ReceiptText className="h-8 w-8 text-muted-foreground/50" />
              No VAT returns saved yet. Save a draft for the current BS month to start the tracker.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">BS month</th>
                    <th className="hidden px-3 py-1.5 font-medium sm:table-cell">FY</th>
                    <th className="px-3 py-1.5 font-medium">Status</th>
                    <th className="px-3 py-1.5 text-right font-medium">Output VAT</th>
                    <th className="hidden px-3 py-1.5 text-right font-medium md:table-cell">Input VAT</th>
                    <th className="px-3 py-1.5 text-right font-medium">Net payable</th>
                    <th className="hidden px-3 py-1.5 text-right font-medium md:table-cell">Credit c/f</th>
                    <th className="hidden px-3 py-1.5 font-medium lg:table-cell">Ack no.</th>
                  </tr>
                </thead>
                <tbody>
                  {savedList.map((r) => (
                    <tr key={r.id} className="border-t last:border-b-0">
                      <td className="whitespace-nowrap px-3 py-1.5 text-xs font-medium">
                        <Link
                          href={`/vat-returns?month=${r.periodKey}`}
                          className="text-primary underline-offset-2 hover:underline"
                        >
                          {bsMonthLabel(r.periodKey)}
                        </Link>
                      </td>
                      <td className="hidden px-3 py-1.5 font-mono text-xs sm:table-cell">{r.bsFiscalYear}</td>
                      <td className="px-3 py-1.5">
                        <Badge variant={r.status === "FILED" ? "success" : "warning"}>
                          {r.status === "FILED" ? "Filed" : "Draft"}
                        </Badge>
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs">{formatNPR(r.outputVatPaisa)}</td>
                      <td className="hidden px-3 py-1.5 text-right font-mono text-xs md:table-cell">
                        {formatNPR(r.inputVatPaisa)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-xs font-semibold">
                        {formatNPR(r.netPayablePaisa)}
                      </td>
                      <td className="hidden px-3 py-1.5 text-right font-mono text-xs md:table-cell">
                        {formatNPR(r.creditCarriedForwardPaisa)}
                      </td>
                      <td className="hidden px-3 py-1.5 text-xs text-muted-foreground lg:table-cell">
                        {r.acknowledgementNo || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {action === "return" && canOpenReturn && (
        <QuickActionDialog
          title={locked ? "Filed return" : savedReturn ? "Edit draft" : "Save this month"}
          description={
            locked
              ? "Filed returns cannot be changed. The month is locked for audit."
              : "Save a draft, or add the IRD acknowledgement number and mark as filed."
          }
          closeHref={closeHref}
        >
          {locked && savedReturn ? (
            <div className="space-y-3 text-sm">
              <div className="flex items-center gap-2 font-medium text-green-800">
                <FileCheck2 className="h-4 w-4" /> Filed return — locked
              </div>
              <div className="grid gap-1 text-xs text-muted-foreground">
                <span>
                  Filed date:{" "}
                  {savedReturn.filedOnAd
                    ? `${formatAdReadable(savedReturn.filedOnAd)} (${formatBsReadable(savedReturn.filedOnBsDate || adToBs(savedReturn.filedOnAd))} BS)`
                    : "—"}
                </span>
                <span>Acknowledgement no.: {savedReturn.acknowledgementNo || "—"}</span>
                {savedReturn.note ? <span>Note: {savedReturn.note}</span> : null}
              </div>
              <div className="rounded-md border bg-muted/40 p-3">
                <FigureRow label="Output VAT" value={formatNPR(savedReturn.outputVatPaisa)} />
                <FigureRow label="Input VAT" value={formatNPR(savedReturn.inputVatPaisa)} />
                <FigureRow
                  label="Credit brought forward"
                  value={formatNPR(savedReturn.creditBroughtForwardPaisa)}
                />
                <FigureRow label="Net VAT payable" value={formatNPR(savedReturn.netPayablePaisa)} bold />
                <FigureRow
                  label="Credit carried forward"
                  value={formatNPR(savedReturn.creditCarriedForwardPaisa)}
                  bold
                />
              </div>
            </div>
          ) : (
            <VatReturnForm
              key={monthKey}
              periodKey={monthKey}
              defaultFiledOn={formatAdDate(savedReturn?.filedOnAd ?? today)}
              initial={{
                acknowledgementNo: savedReturn?.acknowledgementNo ?? "",
                note: savedReturn?.note ?? "",
              }}
            />
          )}
        </QuickActionDialog>
      )}
    </div>
  );
}
