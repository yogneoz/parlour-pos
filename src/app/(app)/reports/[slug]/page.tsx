import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ArrowLeft } from "lucide-react";
import { requireUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { friendlyError } from "@/lib/errors";
import { paramValue, resolvePeriod } from "@/lib/reports/period";
import { buildReport, defaultLedgerAccountId, getReportDef, isReportSlug } from "@/lib/reports/builders";
import type { ReportDocument } from "@/lib/reports/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ReportToolbar } from "@/components/reports/report-toolbar";
import { ReportSheet } from "@/components/reports/report-sheet";

type SearchParams = Record<string, string | string[] | undefined>;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const def = getReportDef(slug);
  return { title: def?.title ?? "Report" };
}

export default async function ReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<SearchParams>;
}) {
  await requireUser();
  const { slug } = await params;
  const def = getReportDef(slug);
  if (!def || !isReportSlug(slug)) notFound();

  const sp = await searchParams;
  const period = resolvePeriod({
    fy: paramValue(sp.fy),
    from: paramValue(sp.from),
    to: paramValue(sp.to),
  });

  const isLedger = slug === "general-ledger";
  const accounts = await prisma.account.findMany({
    where: { isGroup: false },
    orderBy: { code: "asc" },
    select: { id: true, code: true, name: true },
  });

  let accountId: string | null = null;
  if (isLedger) {
    const requested = paramValue(sp.accountId);
    if (requested && accounts.some((a) => a.id === requested)) {
      accountId = requested;
    } else {
      // Default to the first ledger account (by code) that has postings, else the first account.
      const fallback = await defaultLedgerAccountId(prisma);
      accountId = fallback && accounts.some((a) => a.id === fallback) ? fallback : null;
    }
  }

  let doc: ReportDocument | null = null;
  let error: string | null = null;
  try {
    doc = await buildReport(prisma, slug, period, { accountId });
  } catch (err) {
    error = friendlyError(err, "Could not build this report.");
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="no-print flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">{def.title}</h1>
          <p className="text-sm text-muted-foreground">{def.description}</p>
        </div>
        <Button asChild variant="ghost" size="sm">
          <Link href="/reports">
            <ArrowLeft className="h-4 w-4" /> All reports
          </Link>
        </Button>
      </div>

      <ReportToolbar
        slug={slug}
        period={period}
        accounts={isLedger ? accounts : undefined}
        accountId={accountId}
      />

      {error || !doc ? (
        <Card>
          <CardContent className="flex items-start gap-3 p-6 text-sm">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            <div>
              <p className="font-medium">This report could not be built.</p>
              <p className="mt-1 text-muted-foreground">{error ?? "Unknown error."}</p>
            </div>
          </CardContent>
        </Card>
      ) : (
        <ReportSheet doc={doc} />
      )}
    </div>
  );
}
