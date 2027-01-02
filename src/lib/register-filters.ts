// Shared query parsing for register filter cards (GET forms).
// Supports BS date range, BS month and BS quarter filters.
// Precedence: BS month > BS quarter > BS date range.
// If any date query key is present but empty, all dates are shown.

import {
  BS_MONTHS,
  BS_QUARTER_MONTHS,
  adToBs,
  adToFiscalYear,
  bsMonthRange,
  bsQuarterRange,
  bsToAd,
  fiscalYearLabel,
  fiscalYearRange,
  fiscalYearStartYear,
  formatAdDate,
  isValidBsDate,
  nepalToday,
  parseAdDate,
  parseBsParts,
  type DateRange,
} from "@/lib/dates";

export type FilterParam = string | string[] | undefined;

export const REGISTER_SEARCH_MAX = 80;

function firstValue(value: FilterParam): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export function filterText(value: FilterParam, maxLength = REGISTER_SEARCH_MAX): string {
  return firstValue(value).trim().slice(0, maxLength);
}

export function filterOption<T extends string>(
  value: FilterParam,
  allowed: readonly T[],
): T | "" {
  const raw = firstValue(value).trim().toUpperCase();
  return allowed.find((item) => item === raw) ?? "";
}

/** Normalise an AD date filter value; invalid dates are ignored. */
export function filterAdDate(value: FilterParam): string {
  const raw = firstValue(value).trim();
  if (!raw) return "";
  try {
    return formatAdDate(parseAdDate(raw));
  } catch {
    return "";
  }
}

/** Normalise a BS date filter value (YYYY-MM-DD); invalid dates are ignored. */
export function filterBsDate(value: FilterParam): string {
  const raw = firstValue(value).trim();
  if (!isValidBsDate(raw)) return "";
  return raw;
}

/** Normalise a BS month filter value (YYYY-MM); invalid months are ignored. */
export function filterBsMonth(value: FilterParam): string {
  const raw = firstValue(value).trim();
  return bsMonthRange(raw) ? raw : "";
}

/** Normalise a BS fiscal quarter filter value (YYYY-Q1..Q4); invalid quarters are ignored. */
export function filterBsQuarter(value: FilterParam): string {
  const raw = firstValue(value).trim().toUpperCase();
  return bsQuarterRange(raw) ? raw : "";
}

export type RegisterDateParams = {
  fromBs?: FilterParam;
  toBs?: FilterParam;
  bsMonth?: FilterParam;
  bsQuarter?: FilterParam;
  dateAll?: FilterParam;
};

export type RegisterDateFilter = {
  /** Form values for the BS date range inputs. */
  fromBs: string;
  toBs: string;
  /** Form values for the BS month and quarter selects. */
  bsMonth: string;
  bsQuarter: string;
  /** Resolved AD range applied to records (null means no date limit). */
  fromAd: Date | null;
  toAd: Date | null;
  mode: "month" | "quarter" | "range" | "all";
  /** True when the range shown is the default for the selected fiscal year. */
  isDefault: boolean;
  /** Fiscal year that guides the month and quarter select lists, e.g. "2083/84". */
  fiscalYear: string;
  /** Extra query values to keep the same date state in pagination links. */
  query: Record<string, string | undefined>;
  /** 1 when the user chose a date filter (or explicitly chose all dates), else 0. */
  activeCount: number;
};

function fiscalYearStartYearFromLabel(fiscalYear: string): number | null {
  const m = /^(\d{4})\/(?:\d{2}|\d{4})$/.exec(fiscalYear.trim());
  return m ? Number(m[1]) : null;
}

/** The 12 BS months of one fiscal year, in fiscal order (Shrawan to Asar). */
export function bsMonthOptionsForFiscalYear(
  fiscalYear: string,
): Array<{ value: string; label: string }> {
  const startYear = fiscalYearStartYearFromLabel(fiscalYear);
  if (startYear === null) return [];
  const options: Array<{ value: string; label: string }> = [];
  for (const quarter of BS_QUARTER_MONTHS) {
    for (const m of quarter.months) {
      const year = startYear + m.yearOffset;
      const key = `${year}-${String(m.month).padStart(2, "0")}`;
      if (bsMonthRange(key)) {
        options.push({ value: key, label: BS_MONTHS[m.month - 1] });
      }
    }
  }
  return options;
}

/** The four BS quarters (Q1-Q4) of one fiscal year. */
export function bsQuarterOptionsForFiscalYear(
  fiscalYear: string,
): Array<{ value: string; label: string }> {
  const startYear = fiscalYearStartYearFromLabel(fiscalYear);
  if (startYear === null) return [];
  const options: Array<{ value: string; label: string }> = [];
  for (const quarter of BS_QUARTER_MONTHS) {
    const key = `${startYear}-Q${quarter.quarter}`;
    if (!bsQuarterRange(key)) continue;
    options.push({
      value: key,
      label: `Q${quarter.quarter}`,
    });
  }
  return options;
}

function defaultFiscalYearRange(
  today: Date,
  fy: DateRange,
): { fromBs: string; toBs: string; fromAd: Date; toAd: Date } {
  const todayBs = adToBs(today);
  // Current year: start to today. A past year: the full fiscal year.
  const inside = todayBs >= fy.startBs && todayBs <= fy.endBs;
  const toBs = inside ? todayBs : fy.endBs;
  return {
    fromBs: fy.startBs,
    toBs,
    fromAd: fy.startAd,
    toAd: inside ? bsToAd(toBs) : fy.endAd,
  };
}

/**
 * Parse BS date filter query values into one AD date range.
 * - No date query keys: selected fiscal year start -> today (a past year shows the full year).
 * - Any date key present but empty: all dates.
 * - bsMonth wins over bsQuarter; bsQuarter wins over fromBs/toBs.
 * - Month and quarter options follow the selected fiscal year.
 */
export function parseRegisterDateFilter(
  params: RegisterDateParams,
  options: {
    today?: Date;
    defaultRange?: "fytd" | "all" | "today";
    fiscalYear?: string;
    fiscalYearRange?: DateRange;
  } = {},
): RegisterDateFilter {
  const today = options.today ?? nepalToday();
  const defaultRange = options.defaultRange ?? "fytd";
  const hasFyOption = Object.prototype.hasOwnProperty.call(options, "fiscalYear");
  let selectedFy = "";
  let selectedRange: DateRange | null = null;
  if (options.fiscalYearRange) {
    selectedRange = options.fiscalYearRange;
    selectedFy = selectedRange.fiscalYear;
  } else if (hasFyOption) {
    // Server wrapper passes the selected user-created fiscal year name ("" = none).
    const raw = (options.fiscalYear ?? "").trim();
    if (raw) {
      try {
        selectedRange = fiscalYearRange(raw);
        selectedFy = selectedRange.fiscalYear;
      } catch {
        selectedFy = "";
      }
    }
  } else {
    selectedFy = adToFiscalYear(today);
    try {
      selectedRange = fiscalYearRange(selectedFy);
    } catch {
      selectedRange = null;
    }
  }
  const hasDateKey =
    "fromBs" in params ||
    "toBs" in params ||
    "bsMonth" in params ||
    "bsQuarter" in params ||
    "dateAll" in params;
  const forcedAll = firstValue(params.dateAll) === "1";

  if (!hasDateKey && !forcedAll) {
    if (defaultRange === "fytd") {
      if (!selectedRange) {
        return {
          fromBs: "",
          toBs: "",
          bsMonth: "",
          bsQuarter: "",
          fromAd: null,
          toAd: null,
          mode: "all",
          isDefault: true,
          fiscalYear: "",
          query: {},
          activeCount: 0,
        };
      }
      const range = defaultFiscalYearRange(today, selectedRange);
      return {
        fromBs: range.fromBs,
        toBs: range.toBs,
        bsMonth: "",
        bsQuarter: "",
        fromAd: range.fromAd,
        toAd: range.toAd,
        mode: "range",
        isDefault: true,
        fiscalYear: selectedFy,
        query: {},
        activeCount: 0,
      };
    }
    if (defaultRange === "today") {
      const todayBs = adToBs(today);
      const dayAd = bsToAd(todayBs);
      return {
        fromBs: todayBs,
        toBs: todayBs,
        bsMonth: "",
        bsQuarter: "",
        fromAd: dayAd,
        toAd: dayAd,
        mode: "range",
        isDefault: true,
        fiscalYear: selectedFy,
        query: {},
        activeCount: 0,
      };
    }
    return {
      fromBs: "",
      toBs: "",
      bsMonth: "",
      bsQuarter: "",
      fromAd: null,
      toAd: null,
      mode: "all",
      isDefault: false,
      fiscalYear: selectedFy,
      query: {},
      activeCount: 0,
    };
  }

  const bsMonth = filterBsMonth(params.bsMonth);
  const bsQuarter = filterBsQuarter(params.bsQuarter);
  let fromBs = filterBsDate(params.fromBs);
  let toBs = filterBsDate(params.toBs);

  if (bsMonth) {
    const range = bsMonthRange(bsMonth);
    if (range) {
      const monthStartYear = fiscalYearStartYear(parseBsParts(`${bsMonth}-01`));
      const monthFy =
        selectedFy && selectedRange?.startBs.slice(0, 4) === String(monthStartYear)
          ? selectedFy
          : fiscalYearLabel(monthStartYear);
      return {
        fromBs: "",
        toBs: "",
        bsMonth,
        bsQuarter: "",
        fromAd: range.startAd,
        toAd: range.endAd,
        mode: "month",
        isDefault: false,
        fiscalYear: monthFy,
        query: { bsMonth },
        activeCount: 1,
      };
    }
  }

  if (bsQuarter) {
    const range = bsQuarterRange(bsQuarter);
    const qMatch = /^(\d{4})-Q([1-4])$/.exec(bsQuarter);
    if (range && qMatch) {
      const quarterFy =
        selectedFy && selectedRange?.startBs.slice(0, 4) === qMatch[1]
          ? selectedFy
          : fiscalYearLabel(Number(qMatch[1]));
      return {
        fromBs: "",
        toBs: "",
        bsMonth: "",
        bsQuarter,
        fromAd: range.startAd,
        toAd: range.endAd,
        mode: "quarter",
        isDefault: false,
        fiscalYear: quarterFy,
        query: { bsQuarter },
        activeCount: 1,
      };
    }
  }

  if (fromBs || toBs) {
    if (fromBs && toBs && fromBs > toBs) {
      [fromBs, toBs] = [toBs, fromBs];
    }
    const fromAd = fromBs ? bsToAd(fromBs) : null;
    const toAd = toBs ? bsToAd(toBs) : null;
    const query: Record<string, string | undefined> = {};
    if (fromBs) query.fromBs = fromBs;
    if (toBs) query.toBs = toBs;
    return {
      fromBs,
      toBs,
      bsMonth: "",
      bsQuarter: "",
      fromAd,
      toAd,
      mode: "range",
      isDefault: false,
      fiscalYear: selectedFy,
      query,
      activeCount: 1,
    };
  }

  // Date keys are present but empty (or dateAll=1): show all dates.
  return {
    fromBs: "",
    toBs: "",
    bsMonth: "",
    bsQuarter: "",
    fromAd: null,
    toAd: null,
    mode: "all",
    isDefault: false,
    fiscalYear: selectedFy,
    query: { dateAll: "1" },
    activeCount: 1,
  };
}

/** Prisma date range condition for a register date filter, or undefined for all dates. */
export function registerDateRange(
  filter: RegisterDateFilter,
): { gte?: Date; lte?: Date } | undefined {
  if (!filter.fromAd && !filter.toAd) return undefined;
  const range: { gte?: Date; lte?: Date } = {};
  if (filter.fromAd) range.gte = filter.fromAd;
  if (filter.toAd) range.lte = filter.toAd;
  return range;
}

/** Nepal civil day bounds (UTC instants) for the selected BS range, for createdAt timestamps. */
export function registerTimestampRange(
  filter: RegisterDateFilter,
): { gte?: Date; lte?: Date } | undefined {
  if (!filter.fromAd && !filter.toAd) return undefined;
  const dayStart = (ad: Date) =>
    new Date(`${formatAdDate(ad)}T00:00:00.000+05:45`);
  const range: { gte?: Date; lte?: Date } = {};
  if (filter.fromAd) range.gte = dayStart(filter.fromAd);
  if (filter.toAd) {
    range.lte = new Date(dayStart(filter.toAd).getTime() + 86_400_000 - 1);
  }
  return range;
}
