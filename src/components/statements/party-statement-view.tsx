import Link from "next/link";
import { AlertTriangle, ArrowLeft } from "lucide-react";
import { prisma } from "@/lib/db";
import { friendlyError } from "@/lib/errors";
import { fiscalYearRangeMap, getSelectedFiscalYear, listFiscalYears } from "@/lib/fiscal-year";
import { paramValue, resolvePeriod } from "@/lib/reports/period";
import {
  buildCustomerStatement,
  buildVendorStatement,
  defaultStatementPartyId,
  type PartyStatementKind,
} from "@/lib/reports/party-statements";
import type { ReportDocument } from "@/lib/reports/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { PeriodFilter } from "@/components/reports/period-filter";
import { ReportSheet } from "@/components/reports/report-sheet";

type SearchParams = Record<string, string | string[] | undefined>;

const COPY: Record<
  PartyStatementKind,
  {
    title: string;
    description: string;
    partyLabel: string;
    partyParam: string;
    basePath: string;
    listHref: string;
    listLink: string;
    otherHref: string;
    otherLink: string;
    emptyTitle: string;
    emptyText: string;
  }
> = {
  CUSTOMER: {
    title: "Customer Statement",
    description:
      "Opening balance, sub-ledger entries and closing balance for one customer from Accounts Receivable (1100).",
    partyLabel: "Customer",
    partyParam: "customerId",
    basePath: "/statements/customers",
    listHref: "/masters/customers?edit=new",
    listLink: "Add customer",
    otherHref: "/statements/vendors",
    otherLink: "Vendor statement",
    emptyTitle: "No customers yet",
    emptyText: "Add a customer first. Then you can see the customer statement here.",
  },
  VENDOR: {
    title: "Vendor Statement",
    description:
      "Opening balance, sub-ledger entries and closing balance for one vendor from Accounts Payable (2000).",
    partyLabel: "Vendor",
    partyParam: "vendorId",
    basePath: "/statements/vendors",
    listHref: "/masters/vendors?edit=new",
    listLink: "Add vendor",
    otherHref: "/statements/customers",
    otherLink: "Customer statement",
    emptyTitle: "No vendors yet",
    emptyText: "Add a vendor first. Then you can see the vendor statement here.",
  },
};

export async function PartyStatementView({
  kind,
  searchParams,
}: {
  kind: PartyStatementKind;
  searchParams: Promise<SearchParams>;
}) {
  const copy = COPY[kind];
  const sp = await searchParams;
  const [defaultFiscalYear, fiscalYearRows] = await Promise.all([
    getSelectedFiscalYear(),
    listFiscalYears(),
  ]);
  const period = resolvePeriod(
    {
      fy: paramValue(sp.fy),
      from: paramValue(sp.from),
      to: paramValue(sp.to),
      bsMonth: paramValue(sp.bsMonth),
      bsQuarter: paramValue(sp.bsQuarter),
      fromBs: paramValue(sp.fromBs),
      toBs: paramValue(sp.toBs),
    },
    { defaultFiscalYear, fiscalYearRanges: fiscalYearRangeMap(fiscalYearRows) },
  );

  const parties: Array<{ id: string; name: string; active: boolean }> =
    kind === "CUSTOMER"
      ? await prisma.customer.findMany({
          orderBy: { name: "asc" },
          select: { id: true, name: true, active: true },
        })
      : await prisma.vendor.findMany({
          orderBy: { name: "asc" },
          select: { id: true, name: true, active: true },
        });

  const requested = paramValue(sp[copy.partyParam]);
  let partyId: string | null = null;
  if (requested && parties.some((p) => p.id === requested)) {
    partyId = requested;
  } else {
    const fallback = await defaultStatementPartyId(prisma, kind);
    partyId = fallback && parties.some((p) => p.id === fallback) ? fallback : null;
  }

  let doc: ReportDocument | null = null;
  let error: string | null = null;
  if (partyId) {
    try {
      doc =
        kind === "CUSTOMER"
          ? await buildCustomerStatement(prisma, period, { customerId: partyId })
          : await buildVendorStatement(prisma, period, { vendorId: partyId });
    } catch (err) {
      error = friendlyError(err, "Could not build this statement.");
    }
  }

  return (
    <div className="mx-auto w-full max-w-7xl space-y-3">
      <div className="no-print flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h1 className="text-xl font-bold tracking-tight">{copy.title}</h1>
          <p className="text-sm text-muted-foreground">{copy.description}</p>
        </div>
        <Button asChild variant="ghost" size="sm">
          <Link href={copy.otherHref}>
            <ArrowLeft className="h-4 w-4" /> {copy.otherLink}
          </Link>
        </Button>
      </div>

      {parties.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 px-4 py-8 text-center text-sm">
            <p className="font-medium">{copy.emptyTitle}</p>
            <p className="text-muted-foreground">{copy.emptyText}</p>
            <Button asChild size="sm">
              <Link href={copy.listHref}>{copy.listLink}</Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="no-print rounded-lg border bg-card p-3 shadow-sm">
            <PeriodFilter
              basePath={copy.basePath}
              period={period}
              parties={parties.map((p) => ({ id: p.id, name: p.name, inactive: !p.active }))}
              partyParam={copy.partyParam}
              partyLabel={copy.partyLabel}
              partyId={partyId}
              defaultFiscalYear={defaultFiscalYear}
              fiscalYears={fiscalYearRows.map((row) => row.name)}
            />
          </div>

          {error || !doc ? (
            <Card>
              <CardContent className="flex items-start gap-3 p-4 text-sm">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                <div>
                  <p className="font-medium">This statement could not be built.</p>
                  <p className="mt-1 text-muted-foreground">{error ?? "Unknown error."}</p>
                </div>
              </CardContent>
            </Card>
          ) : (
            <ReportSheet doc={doc} />
          )}
        </>
      )}
    </div>
  );
}
