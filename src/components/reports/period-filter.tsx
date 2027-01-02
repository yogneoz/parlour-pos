"use client";

import * as React from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Select } from "@/components/ui/select";
import { ReportDateControls } from "./report-bs-date-controls";
import type { ReportPeriod } from "@/lib/reports/period";

export type FilterAccount = { id: string; code: string; name: string };
export type FilterParty = { id: string; name: string; inactive?: boolean };

const LABEL_CLASS = "text-[11px] font-medium uppercase tracking-wide text-muted-foreground";
const FY_RE = /^\d{4}\/\d{2,4}$/;

type PeriodFilterProps = {
  slug?: string;
  basePath?: string;
  period: ReportPeriod;
  accounts?: FilterAccount[];
  accountId?: string | null;
  parties?: FilterParty[];
  partyParam?: string;
  partyLabel?: string;
  partyId?: string | null;
  /** Fiscal year chosen in the header switcher. Guides the month and quarter lists. */
  defaultFiscalYear: string;
  /** User-created fiscal years from the FiscalYear table. */
  fiscalYears: string[];
};

/**
 * GET form for the report period: BS month, BS quarter, BS date range, BS fiscal year
 * or all time. The selected period fiscal year guides the 12-month and 4-quarter lists.
 */
export function PeriodFilter(props: PeriodFilterProps) {
  const signature = `${props.period.query.fy ?? ""}|${props.period.query.from ?? ""}|${props.period.query.to ?? ""}|${props.period.query.bsMonth ?? ""}|${props.period.query.bsQuarter ?? ""}|${props.period.query.fromBs ?? ""}|${props.period.query.toBs ?? ""}|${props.partyId ?? ""}|${props.accountId ?? ""}|${props.defaultFiscalYear}`;
  return <PeriodFilterForm key={signature} {...props} />;
}

function PeriodFilterForm({
  slug,
  basePath,
  period,
  accounts,
  accountId,
  parties,
  partyParam,
  partyLabel,
  partyId,
  defaultFiscalYear,
  fiscalYears,
}: PeriodFilterProps) {
  const action = basePath ?? `/reports/${slug ?? ""}`;
  const years = [...fiscalYears];
  if (defaultFiscalYear && FY_RE.test(defaultFiscalYear) && !years.includes(defaultFiscalYear)) {
    years.unshift(defaultFiscalYear);
  }
  if (FY_RE.test(period.fiscalYear) && !years.includes(period.fiscalYear)) {
    years.push(period.fiscalYear);
  }
  const fyValue = period.custom ? "custom" : period.isAllTime ? "all" : period.fiscalYear;
  const [fy, setFy] = React.useState(fyValue);

  const fyChanged = fy !== fyValue;
  const formFiscalYear = FY_RE.test(fy)
    ? fy
    : fy === "custom" && FY_RE.test(period.fiscalYear)
      ? period.fiscalYear
      : defaultFiscalYear || years[0] || "";
  const keepSelection = !fyChanged;

  return (
    <div className="space-y-2">
      <form
        id="report-period-form"
        method="get"
        action={action}
        className="grid grid-cols-2 gap-x-2 gap-y-2 sm:flex sm:flex-wrap sm:items-end"
      >
        {parties && parties.length > 0 && partyParam && (
          <label className="col-span-2 flex min-w-0 flex-col gap-1 sm:w-72">
            <span className={LABEL_CLASS}>{partyLabel ?? "Party"}</span>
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
              className="w-full"
            />
          </label>
        )}

        <label className="col-span-2 flex min-w-0 flex-col gap-1 sm:col-span-1 sm:w-40">
          <span className={LABEL_CLASS}>Fiscal year</span>
          <Select
            name="fy"
            value={fy}
            onChange={(event) => setFy(event.currentTarget.value)}
            className="w-full"
          >
            <option value="custom">Custom BS period</option>
            {years.map((year) => (
              <option key={year} value={year}>
                FY {year}
              </option>
            ))}
            <option value="all">All time</option>
          </Select>
        </label>

        <ReportDateControls
          fiscalYear={formFiscalYear}
          fromBs={
            keepSelection && period.custom && !period.query.bsMonth && !period.query.bsQuarter
              ? period.fromBs
              : ""
          }
          toBs={
            keepSelection && period.custom && !period.query.bsMonth && !period.query.bsQuarter
              ? period.toBs
              : ""
          }
          bsMonth={keepSelection ? (period.query.bsMonth ?? "") : ""}
          bsQuarter={keepSelection ? (period.query.bsQuarter ?? "") : ""}
        />

        {accounts && accounts.length > 0 && (
          <label className="col-span-2 flex min-w-0 flex-col gap-1 sm:w-72">
            <span className={LABEL_CLASS}>Ledger account</span>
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
              className="w-full"
            />
          </label>
        )}

        <div className="col-span-2 flex items-center gap-1.5 sm:col-span-1 sm:ml-auto">
          <Button type="submit" size="sm" className="h-9 flex-1 px-4 sm:flex-none">
            Apply
          </Button>
          <Button asChild variant="ghost" size="sm" className="h-9 flex-1 sm:flex-none">
            <Link href={action}>Reset</Link>
          </Button>
        </div>
      </form>
      <p className="text-[11px] leading-snug text-muted-foreground">
        {period.rangeText}. Pick a BS month, BS quarter, BS date range, fiscal year or All time.
        {formFiscalYear
          ? ` Month and quarter lists follow FY ${formFiscalYear}.`
          : " Create a fiscal year in Settings to use month and quarter filters."}
      </p>
    </div>
  );
}
