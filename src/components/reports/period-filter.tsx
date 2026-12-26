import Link from "next/link";
import { adToFiscalYear, formatAdDate, nepalToday, recentFiscalYears } from "@/lib/dates";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import type { ReportPeriod } from "@/lib/reports/period";

export type FilterAccount = { id: string; code: string; name: string };

/**
 * GET form for the report period: BS fiscal year, all time, or a custom AD range.
 * For general ledger it also selects the account.
 */
export function PeriodFilter({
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
  const today = nepalToday();
  const years = recentFiscalYears(6, today);
  const currentFy = adToFiscalYear(today);
  if (!years.includes(currentFy)) years.unshift(currentFy);
  const fyValue = period.custom ? "custom" : period.isAllTime ? "all" : period.fiscalYear;

  return (
    <form method="get" action={`/reports/${slug}`} className="flex flex-wrap items-end gap-3">
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">Period</span>
        <Select name="fy" defaultValue={fyValue} className="h-9 w-44">
          <option value="custom">Custom range</option>
          {years.map((fy) => (
            <option key={fy} value={fy}>
              FY {fy}
            </option>
          ))}
          <option value="all">All time</option>
        </Select>
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">From (AD)</span>
        <Input
          type="date"
          name="from"
          defaultValue={period.custom ? formatAdDate(period.from) : ""}
          className="h-9 w-40"
        />
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">To (AD)</span>
        <Input
          type="date"
          name="to"
          defaultValue={period.custom ? formatAdDate(period.to) : ""}
          className="h-9 w-40"
        />
      </label>

      {accounts && accounts.length > 0 && (
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">Ledger account</span>
          <Select name="accountId" defaultValue={accountId ?? ""} className="h-9 w-64">
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} {a.name}
              </option>
            ))}
          </Select>
        </label>
      )}

      <Button type="submit" size="sm" className="h-9">
        Apply
      </Button>
      <Button asChild variant="ghost" size="sm" className="h-9">
        <Link href={`/reports/${slug}`}>Reset</Link>
      </Button>
    </form>
  );
}
