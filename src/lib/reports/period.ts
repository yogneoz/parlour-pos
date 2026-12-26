// Report period resolution: a BS fiscal year, all time, or a custom AD date range.

import {
  adDateFromCivil,
  adToBs,
  adToFiscalYear,
  fiscalYearRange,
  formatAdDate,
  formatBsReadable,
  nepalToday,
  parseAdDate,
} from "@/lib/dates";

export type PeriodParams = { fy?: string | null; from?: string | null; to?: string | null };

export type ReportPeriod = {
  fiscalYear: string; // "2083/84" | "All time" | fiscal year of the start date
  isAllTime: boolean;
  custom: boolean;
  from: Date;
  to: Date;
  fromBs: string; // "" for all-time
  toBs: string;
  label: string; // "Fiscal year 2083/84" | "All time" | "Custom period"
  rangeText: string; // AD + BS range for display
  asOfText: string; // "As of 11 Poush 2083 BS (26 Dec 2026 AD)"
  fileStem: string; // safe file name part
  query: { fy?: string; from?: string; to?: string };
};

const FY_RE = /^\d{4}\/\d{2}$/;

function clean(value: string | null | undefined): string | undefined {
  const v = (value ?? "").trim();
  return v === "" ? undefined : v;
}

/** Latest BS 1 Shrawan as a safe lower bound for "All time" reports. */
const ALL_TIME_FROM = adDateFromCivil(2000, 1, 1);

export function resolvePeriod(params: PeriodParams): ReportPeriod {
  const today = nepalToday();
  const todayBs = adToBs(today);
  const currentFy = adToFiscalYear(today);

  const fyParam = clean(params.fy);
  const fromParam = clean(params.from);
  const toParam = clean(params.to);

  // Custom AD dates are used when both are valid and in order, and no fiscal
  // year is selected (or the form explicitly chose "custom").
  if (fromParam && toParam && (!fyParam || fyParam === "custom")) {
    try {
      const from = parseAdDate(fromParam);
      const to = parseAdDate(toParam);
      if (from.getTime() <= to.getTime()) {
        const fromBs = adToBs(from);
        const toBs = adToBs(to);
        return {
          fiscalYear: adToFiscalYear(from),
          isAllTime: false,
          custom: true,
          from,
          to,
          fromBs,
          toBs,
          label: "Custom period",
          rangeText: `${formatAdDate(from)} to ${formatAdDate(to)} AD (${formatBsReadable(fromBs)} to ${formatBsReadable(toBs)} BS)`,
          asOfText: asOf(toBs, to),
          fileStem: `${formatAdDate(from)}_to_${formatAdDate(to)}`,
          query: { from: formatAdDate(from), to: formatAdDate(to) },
        };
      }
    } catch {
      // fall through to fiscal year
    }
  }

  if (fyParam === "all") {
    return {
      fiscalYear: "All time",
      isAllTime: true,
      custom: false,
      from: ALL_TIME_FROM,
      to: today,
      fromBs: "",
      toBs: todayBs,
      label: "All time",
      rangeText: `All time up to ${formatBsReadable(todayBs)} BS (${formatAdDate(today)} AD)`,
      asOfText: asOf(todayBs, today),
      fileStem: "all-time",
      query: { fy: "all" },
    };
  }

  const fy = fyParam && FY_RE.test(fyParam) ? fyParam : currentFy;
  const range = fiscalYearRange(fy);
  return {
    fiscalYear: fy,
    isAllTime: false,
    custom: false,
    from: range.startAd,
    to: range.endAd,
    fromBs: range.startBs,
    toBs: range.endBs,
    label: `Fiscal year ${fy}`,
    rangeText: `${formatAdDate(range.startAd)} to ${formatAdDate(range.endAd)} AD (${formatBsReadable(range.startBs)} to ${formatBsReadable(range.endBs)} BS)`,
    asOfText: asOf(range.endBs, range.endAd),
    fileStem: fy.replace("/", "-"),
    query: { fy },
  };
}

function asOf(toBs: string, to: Date): string {
  return `As of ${formatBsReadable(toBs)} BS (${formatAdDate(to)} AD)`;
}

/** Convert URL search params (string | string[] | undefined) to one value. */
export function paramValue(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}
