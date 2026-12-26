import Link from "next/link";
import { ArrowLeft, Download, FileDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ReportPeriod } from "@/lib/reports/period";
import { PeriodFilter, type FilterAccount } from "./period-filter";
import { PrintButton } from "./print-button";

/** Period filter + CSV / PDF export links + print button for one report. */
export function ReportToolbar({
  slug,
  period,
  accounts,
  accountId,
}: {
  slug: string;
  period: ReportPeriod;
  accounts?: FilterAccount[];
  accountId?: string | null;
}) {
  const exportHref = (format: "csv" | "pdf") => {
    const q = new URLSearchParams();
    q.set("format", format);
    if (period.query.fy) q.set("fy", period.query.fy);
    if (period.query.from) q.set("from", period.query.from);
    if (period.query.to) q.set("to", period.query.to);
    if (accountId) q.set("accountId", accountId);
    return `/api/reports/${slug}/export?${q.toString()}`;
  };

  return (
    <div className="no-print space-y-3 rounded-xl border bg-card p-4 shadow-sm">
      <PeriodFilter slug={slug} period={period} accounts={accounts} accountId={accountId} />
      <p className="text-xs text-muted-foreground">
        Pick a fiscal year or All time. For a custom period, choose &quot;Custom range&quot; and
        both AD dates.
      </p>
      <div className="flex flex-wrap items-center gap-2 border-t pt-3">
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
        <span className="text-xs text-muted-foreground">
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
