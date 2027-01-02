import Link from "next/link";
import { ArrowLeft, Download, FileDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RefreshButton } from "@/components/refresh-button";
import type { ReportPeriod } from "@/lib/reports/period";
import { PeriodFilter, type FilterAccount } from "./period-filter";
import { PrintButton } from "./print-button";

/** Period filter + CSV / PDF export links + print button for one report. */
export function ReportToolbar({
  slug,
  period,
  accounts,
  accountId,
  defaultFiscalYear,
  fiscalYears,
}: {
  slug: string;
  period: ReportPeriod;
  accounts?: FilterAccount[];
  accountId?: string | null;
  defaultFiscalYear: string;
  fiscalYears: string[];
}) {
  const exportHref = (format: "csv" | "pdf") => {
    const q = new URLSearchParams();
    q.set("format", format);
    for (const [key, value] of Object.entries(period.query)) {
      if (value) q.set(key, value);
    }
    if (accountId) q.set("accountId", accountId);
    return `/api/reports/${slug}/export?${q.toString()}`;
  };

  return (
    <div className="no-print space-y-2 rounded-lg border bg-card p-3 shadow-sm">
      <PeriodFilter
        slug={slug}
        period={period}
        accounts={accounts}
        accountId={accountId}
        defaultFiscalYear={defaultFiscalYear}
        fiscalYears={fiscalYears}
      />
      <div className="flex flex-wrap items-center gap-2 border-t pt-2">
        <Button asChild size="sm" variant="outline">
          <a href={exportHref("csv")}>
            <Download className="h-4 w-4" /> CSV
          </a>
        </Button>
        <Button asChild size="sm" variant="outline">
          <a href={exportHref("pdf")}>
            <FileDown className="h-4 w-4" /> PDF
          </a>
        </Button>
        <PrintButton />
        <RefreshButton size="sm" variant="outline" mode="submit" formId="report-period-form" />
        <span className="text-[11px] text-muted-foreground">
          Exports use this period{accountId ? " and account" : ""}.
        </span>
        <Button asChild size="sm" variant="ghost" className="ml-auto">
          <Link href="/reports">
            <ArrowLeft className="h-4 w-4" /> All reports
          </Link>
        </Button>
      </div>
    </div>
  );
}
