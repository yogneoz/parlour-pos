// Report period resolution: BS month, BS quarter, BS date range, BS fiscal year,
// all time, or a custom AD date range (kept for old links).

import {
  BS_MONTHS,
  adDateFromCivil,
  adToBs,
  adToFiscalYear,
  bsMonthRange,
  bsQuarterRange,
  bsToAd,
  fiscalYearLabel,
  fiscalYearRange,
  formatAdDate,
  formatBsReadable,
  isValidBsDate,
  nepalToday,
  parseAdDate,
  type DateRange,
} from "@/lib/dates";

export type PeriodParams = {
  fy?: string | null;
  from?: string | null;
  to?: string | null;
  bsMonth?: string | null;
  bsQuarter?: string | null;
  fromBs?: string | null;
  toBs?: string | null;
};

export type ReportPeriod = {
  fiscalYear: string; // "2083/84" | "All time" | fiscal year of the start date
  isAllTime: boolean;
  custom: boolean;
  from: Date;
  to: Date;
  fromBs: string; // "" for all-time
  toBs: string;
  label: string; // "Fiscal year 2083/84" | "All time" | "Custom period" | "Poush 2083 BS"
  rangeText: string; // AD + BS range for display
  asOfText: string; // "As of 11 Poush 2083 BS (26 Dec 2026 AD)"
  fileStem: string; // safe file name part
  query: {
    fy?: string;
    from?: string;
    to?: string;
    bsMonth?: string;
    bsQuarter?: string;
    fromBs?: string;
    toBs?: string;
  };
};

const FY_RE = /^\d{4}\/\d{2}$/;

function clean(value: string | null | undefined): string | undefined {
  const v = (value ?? "").trim();
  return v === "" ? undefined : v;
}

/** Latest BS 1 Shrawan as a safe lower bound for "All time" reports. */
const ALL_TIME_FROM = adDateFromCivil(2000, 1, 1);

function rangeTextFor(from: Date, to: Date, fromBs: string, toBs: string): string {
  return `${formatAdDate(from)} to ${formatAdDate(to)} AD (${formatBsReadable(fromBs)} to ${formatBsReadable(toBs)} BS)`;
}

export function resolvePeriod(
  params: PeriodParams,
  options: {
    defaultFiscalYear?: string;
    /** User-created fiscal year ranges keyed by name. */
    fiscalYearRanges?: Record<string, DateRange>;
  } = {},
): ReportPeriod {
  const today = nepalToday();
  const todayBs = adToBs(today);
  const currentFy = adToFiscalYear(today);
  const hasDbRanges = options.fiscalYearRanges !== undefined;
  const rangeFor = (name: string): DateRange | null => {
    if (hasDbRanges) return options.fiscalYearRanges?.[name] ?? null;
    try {
      return fiscalYearRange(name);
    } catch {
      return null;
    }
  };
  const fiscalYearForDate = (ad: Date): string => {
    if (hasDbRanges) {
      for (const [name, range] of Object.entries(options.fiscalYearRanges ?? {})) {
        if (
          ad.getTime() >= range.startAd.getTime() &&
          ad.getTime() <= range.endAd.getTime()
        ) {
          return name;
        }
      }
    }
    return adToFiscalYear(ad);
  };
  let fallbackFy = currentFy;
  if (hasDbRanges) {
    const wanted = clean(options.defaultFiscalYear);
    fallbackFy =
      wanted && options.fiscalYearRanges?.[wanted]
        ? wanted
        : (Object.keys(options.fiscalYearRanges ?? {})[0] ?? "");
  } else if (options.defaultFiscalYear) {
    try {
      fallbackFy = fiscalYearRange(options.defaultFiscalYear).fiscalYear;
    } catch {
      // Unknown year: keep today's fiscal year.
    }
  }

  // 1. BS month (highest precedence).
  const monthRaw = clean(params.bsMonth);
  if (monthRaw) {
    const monthRange = bsMonthRange(monthRaw);
    if (monthRange) {
      const [yearText, monthText] = monthRaw.split("-");
      const monthName = BS_MONTHS[Number(monthText) - 1] ?? monthRaw;
      return {
        fiscalYear: fiscalYearForDate(monthRange.startAd),
        isAllTime: false,
        custom: true,
        from: monthRange.startAd,
        to: monthRange.endAd,
        fromBs: monthRange.startBs,
        toBs: monthRange.endBs,
        label: `${monthName} ${yearText} BS`,
        rangeText: `BS month ${monthName} ${yearText}: ${rangeTextFor(
          monthRange.startAd,
          monthRange.endAd,
          monthRange.startBs,
          monthRange.endBs,
        )}`,
        asOfText: asOf(monthRange.endBs, monthRange.endAd),
        fileStem: `bs-${monthRaw}`,
        query: { bsMonth: monthRaw },
      };
    }
  }

  // 2. BS fiscal quarter.
  const quarterRaw = clean(params.bsQuarter)?.toUpperCase();
  if (quarterRaw) {
    const quarterRange = bsQuarterRange(quarterRaw);
    const qMatch = /^(\d{4})-Q([1-4])$/.exec(quarterRaw);
    if (quarterRange && qMatch) {
      const fy =
        hasDbRanges && options.fiscalYearRanges?.[fiscalYearLabel(Number(qMatch[1]))]
          ? fiscalYearLabel(Number(qMatch[1]))
          : fiscalYearForDate(quarterRange.startAd);
      return {
        fiscalYear: fy,
        isAllTime: false,
        custom: true,
        from: quarterRange.startAd,
        to: quarterRange.endAd,
        fromBs: quarterRange.startBs,
        toBs: quarterRange.endBs,
        label: `FY ${fy} Q${qMatch[2]}`,
        rangeText: `BS quarter Q${qMatch[2]} ${fy}: ${rangeTextFor(
          quarterRange.startAd,
          quarterRange.endAd,
          quarterRange.startBs,
          quarterRange.endBs,
        )}`,
        asOfText: asOf(quarterRange.endBs, quarterRange.endAd),
        fileStem: `bs-${quarterRaw}`,
        query: { bsQuarter: quarterRaw },
      };
    }
  }

  // 3. Custom BS date range (both dates required and in order).
  const fromBsParam = clean(params.fromBs);
  const toBsParam = clean(params.toBs);
  if (fromBsParam && toBsParam && isValidBsDate(fromBsParam) && isValidBsDate(toBsParam)) {
    const [fromBs, toBs] = fromBsParam <= toBsParam ? [fromBsParam, toBsParam] : [toBsParam, fromBsParam];
    const from = bsToAd(fromBs);
    const to = bsToAd(toBs);
    return {
      fiscalYear: fiscalYearForDate(from),
      isAllTime: false,
      custom: true,
      from,
      to,
      fromBs,
      toBs,
      label: "Custom BS period",
      rangeText: rangeTextFor(from, to, fromBs, toBs),
      asOfText: asOf(toBs, to),
      fileStem: `${fromBs}_to_${toBs}`,
      query: { fromBs, toBs },
    };
  }

  // 4. Legacy custom AD dates.
  const fyParam = clean(params.fy);
  const fromParam = clean(params.from);
  const toParam = clean(params.to);

  if (fromParam && toParam && (!fyParam || fyParam === "custom")) {
    try {
      const from = parseAdDate(fromParam);
      const to = parseAdDate(toParam);
      if (from.getTime() <= to.getTime()) {
        const fromBs = adToBs(from);
        const toBs = adToBs(to);
        return {
          fiscalYear: fiscalYearForDate(from),
          isAllTime: false,
          custom: true,
          from,
          to,
          fromBs,
          toBs,
          label: "Custom period",
          rangeText: rangeTextFor(from, to, fromBs, toBs),
          asOfText: asOf(toBs, to),
          fileStem: `${formatAdDate(from)}_to_${formatAdDate(to)}`,
          query: { from: formatAdDate(from), to: formatAdDate(to) },
        };
      }
    } catch {
      // fall through to fiscal year
    }
  }

  // 5. All time.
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

  // 6. BS fiscal year (default: fiscal year chosen in the header switcher).
  let fy = fyParam && FY_RE.test(fyParam) ? fyParam : fallbackFy;
  let range = fy ? rangeFor(fy) : null;
  if (!range && fyParam && FY_RE.test(fyParam) && fallbackFy) {
    fy = fallbackFy;
    range = rangeFor(fy);
  }
  if (!range) {
    // No user-created fiscal year exists yet: show all time instead of failing.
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
      query: {},
    };
  }
  return {
    fiscalYear: fy,
    isAllTime: false,
    custom: false,
    from: range.startAd,
    to: range.endAd,
    fromBs: range.startBs,
    toBs: range.endBs,
    label: `Fiscal year ${fy}`,
    rangeText: rangeTextFor(range.startAd, range.endAd, range.startBs, range.endBs),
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
