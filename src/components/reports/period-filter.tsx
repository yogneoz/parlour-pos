import Link from "next/link";
import { adToFiscalYear, formatAdDate, nepalToday, recentFiscalYears } from "@/lib/dates";
import { Button } from "@/components/ui/button";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Select } from "@/components/ui/select";
import { DateInputWithBs } from "@/components/bs-date-hint";
import type { ReportPeriod } from "@/lib/reports/period";

export type FilterAccount = { id: string; code: string; name: string };
export type FilterParty = { id: string; name: string; inactive?: boolean };

/**
 * GET form for the report period: BS fiscal year, all time, or a custom AD range.
 * For general ledger it also selects the account. Party statements pass basePath and
 * a party list instead of a report slug.
 */
export function PeriodFilter({
  slug,
  basePath,
  period,
  accounts,
  accountId,
  parties,
  partyParam,
  partyLabel,
  partyId,
}: {
  slug?: string;
  basePath?: string;
  period: ReportPeriod;
  accounts?: FilterAccount[];
  accountId?: string | null;
  parties?: FilterParty[];
  partyParam?: string;
  partyLabel?: string;
  partyId?: string | null;
}) {
  const action = basePath ?? `/reports/${slug ?? ""}`;
  const today = nepalToday();
  const years = recentFiscalYears(6, today);
  const currentFy = adToFiscalYear(today);
  if (!years.includes(currentFy)) years.unshift(currentFy);
  const fyValue = period.custom ? "custom" : period.isAllTime ? "all" : period.fiscalYear;

  return (
    <form method="get" action={action} className="flex flex-wrap items-end gap-3">
      {parties && parties.length > 0 && partyParam && (
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">{partyLabel ?? "Party"}</span>
          <SearchableSelect
            name={partyParam}
            defaultValue={partyId ?? ""}
            options={parties.map((p) => ({
              value: p.id,
              label: `${p.name}${p.inactive ? " (inactive)" : ""}`,
              keywords: p.name,
            }))}
            placeholder="Choose party — search name"
            searchPlaceholder="Search party name..."
            size="md"
            className="w-64"
          />
        </label>
      )}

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
        <DateInputWithBs
          type="date"
          name="from"
          defaultValue={period.custom ? formatAdDate(period.from) : ""}
          className="h-9 w-40"
          hintPosition="above"
        />
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">To (AD)</span>
        <DateInputWithBs
          type="date"
          name="to"
          defaultValue={period.custom ? formatAdDate(period.to) : ""}
          className="h-9 w-40"
          hintPosition="above"
        />
      </label>

      {accounts && accounts.length > 0 && (
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">Ledger account</span>
          <SearchableSelect
            name="accountId"
            defaultValue={accountId ?? ""}
            options={accounts.map((a) => ({
              value: a.id,
              label: `${a.code} ${a.name}`,
              keywords: `${a.code} ${a.name}`,
            }))}
            placeholder="Choose ledger account..."
            searchPlaceholder="Search code or account name..."
            size="md"
            className="w-64"
          />
        </label>
      )}

      <Button type="submit" size="sm" className="h-9">
        Apply
      </Button>
      <Button asChild variant="ghost" size="sm" className="h-9">
        <Link href={action}>Reset</Link>
      </Button>
    </form>
  );
}
