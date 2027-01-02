import { fiscalYearDateRange, getSelectedFiscalYearRecord } from "@/lib/fiscal-year";
import {
  parseRegisterDateFilter as parseRegisterDateFilterSync,
  type RegisterDateFilter,
  type RegisterDateParams,
} from "@/lib/register-filters";

/**
 * Server wrapper for register filters. The selected user-created FiscalYear row
 * guides the default date range and the 12-month / 4-quarter choice lists.
 */
export async function parseRegisterDateFilter(
  params: RegisterDateParams,
  options: {
    today?: Date;
    defaultRange?: "fytd" | "all" | "today";
    fiscalYear?: string;
  } = {},
): Promise<RegisterDateFilter> {
  if (options.fiscalYear !== undefined) {
    return parseRegisterDateFilterSync(params, options);
  }
  const record = await getSelectedFiscalYearRecord();
  return parseRegisterDateFilterSync(params, {
    ...options,
    fiscalYear: record?.name ?? "",
    fiscalYearRange: record ? fiscalYearDateRange(record) : undefined,
  });
}
