"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, Search } from "lucide-react";
import { BsDateInput } from "@/components/bs-date-input";
import { RefreshButton } from "@/components/refresh-button";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  bsMonthOptionsForFiscalYear,
  bsQuarterOptionsForFiscalYear,
  type RegisterDateFilter,
} from "@/lib/register-filters";
import { cn } from "@/lib/utils";

export type RegisterFilterField =
  | {
      kind: "text";
      name: string;
      label: string;
      value: string;
      placeholder?: string;
      maxLength?: number;
    }
  | {
      kind: "select";
      name: string;
      label: string;
      value: string;
      options: ReadonlyArray<{ value: string; label: string }>;
    }
  | {
      kind: "date";
      name: string;
      label: string;
      value: string;
    };

const LABEL_CLASS =
  "flex min-w-0 flex-col gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground";

type RegisterFilterCardProps = {
  action: string;
  fields: ReadonlyArray<RegisterFilterField>;
  /** BS date range, month and quarter controls. Precedence: month > quarter > range. */
  dateFilter?: RegisterDateFilter;
  activeFilterCount: number;
  /** When set, shows "Showing N <resultLabel>" under the controls. */
  resultCount?: number;
  resultLabel?: string;
};

/** Shared GET filter card for register pages. Empty fields submit freely; pages clean them. */
export function RegisterFilterCard(props: RegisterFilterCardProps) {
  const signature = JSON.stringify({
    action: props.action,
    fields: props.fields.map((field) => [field.name, field.value]),
    date: props.dateFilter
      ? [
          props.dateFilter.fromBs,
          props.dateFilter.toBs,
          props.dateFilter.bsMonth,
          props.dateFilter.bsQuarter,
          props.dateFilter.mode,
        ]
      : null,
  });
  // Remount the form when server-normalised values change (submit or Clear).
  return <RegisterFilterForm key={signature} {...props} />;
}

function RegisterFilterForm({
  action,
  fields,
  dateFilter,
  activeFilterCount,
  resultCount,
  resultLabel,
}: RegisterFilterCardProps) {
  const [textValues, setTextValues] = React.useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const field of fields) {
      if (field.kind === "text") out[field.name] = field.value;
    }
    return out;
  });
  const [selectValues, setSelectValues] = React.useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const field of fields) {
      if (field.kind === "select") out[field.name] = field.value;
    }
    return out;
  });
  const [dateValues, setDateValues] = React.useState(() => ({
    fromBs: dateFilter?.fromBs ?? "",
    toBs: dateFilter?.toBs ?? "",
    bsMonth: dateFilter?.bsMonth ?? "",
    bsQuarter: dateFilter?.bsQuarter ?? "",
  }));

  const monthOptions = React.useMemo(
    () => bsMonthOptionsForFiscalYear(dateFilter?.fiscalYear ?? ""),
    [dateFilter?.fiscalYear],
  );
  const quarterOptions = React.useMemo(
    () => bsQuarterOptionsForFiscalYear(dateFilter?.fiscalYear ?? ""),
    [dateFilter?.fiscalYear],
  );

  const setRange = (name: "fromBs" | "toBs", value: string) => {
    // Editing the date range clears the month and quarter choices.
    setDateValues((prev) => ({ ...prev, [name]: value, bsMonth: "", bsQuarter: "" }));
  };
  const setMonth = (value: string) => {
    // A BS month clears the quarter and the date range.
    setDateValues({ fromBs: "", toBs: "", bsMonth: value, bsQuarter: "" });
  };
  const setQuarter = (value: string) => {
    // A BS quarter clears the month and the date range.
    setDateValues({ fromBs: "", toBs: "", bsMonth: "", bsQuarter: value });
  };

  const showFooter = dateFilter !== undefined || resultCount !== undefined;

  return (
    <Card>
      <CardContent className="p-4">
        <form method="get" action={action} className="space-y-3" aria-label="Filter register">
          <div className="flex flex-wrap items-end gap-3">
            {fields.map((field) => {
              if (field.kind === "text") {
                return (
                  <label
                    key={field.name}
                    className={cn(
                      LABEL_CLASS,
                      "w-full min-w-0 sm:w-auto sm:min-w-[14rem] sm:flex-1 sm:max-w-md",
                    )}
                  >
                    {field.label}
                    <Input
                      name={field.name}
                      value={textValues[field.name] ?? ""}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        setTextValues((prev) => ({ ...prev, [field.name]: value }));
                      }}
                      placeholder={field.placeholder}
                      maxLength={field.maxLength}
                    />
                  </label>
                );
              }
              if (field.kind === "select") {
                return (
                  <label
                    key={field.name}
                    className={cn(LABEL_CLASS, "min-w-0 flex-1 sm:flex-none")}
                  >
                    {field.label}
                    <Select
                      name={field.name}
                      value={selectValues[field.name] ?? ""}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        setSelectValues((prev) => ({ ...prev, [field.name]: value }));
                      }}
                      className="w-full sm:w-44"
                    >
                      {field.options.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                  </label>
                );
              }
              return (
                <label
                  key={field.name}
                  className={cn(LABEL_CLASS, "min-w-0 flex-1 sm:flex-none")}
                >
                  {field.label}
                  <Input
                    type="date"
                    name={field.name}
                    defaultValue={field.value}
                    className="w-full sm:w-36"
                  />
                </label>
              );
            })}

            {dateFilter && (
              <div className={cn(LABEL_CLASS, "w-full sm:w-auto")}>
                <span>Activity (BS)</span>
                <div className="flex items-center gap-1.5">
                  <BsDateInput
                    name="fromBs"
                    value={dateValues.fromBs}
                    onChange={(value) => setRange("fromBs", value)}
                    ariaLabel="From BS date"
                    align="left"
                    className="min-w-0 flex-1 sm:flex-none"
                  />
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <BsDateInput
                    name="toBs"
                    value={dateValues.toBs}
                    onChange={(value) => setRange("toBs", value)}
                    ariaLabel="To BS date"
                    align="right"
                    className="min-w-0 flex-1 sm:flex-none"
                  />
                </div>
              </div>
            )}

            <Button type="submit" className="shrink-0">
              <Search className="h-4 w-4" /> Query
            </Button>
            <RefreshButton variant="outline" mode="submit" className="shrink-0" />
            {activeFilterCount > 0 && (
              <Button asChild variant="outline" className="shrink-0">
                <Link href={action}>Clear</Link>
              </Button>
            )}
          </div>

          {showFooter && (
            <div className="flex flex-wrap items-end gap-3">
              {dateFilter && (
                <>
                  <label className={cn(LABEL_CLASS, "min-w-0 flex-1 sm:flex-none")}>
                    BS Month
                    <Select
                      name="bsMonth"
                      value={dateValues.bsMonth}
                      onChange={(event) => setMonth(event.currentTarget.value)}
                      className="w-full sm:w-52"
                    >
                      <option value="" disabled hidden />
                      {monthOptions.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <label className={cn(LABEL_CLASS, "min-w-0 flex-1 sm:flex-none")}>
                    BS Quarter
                    <Select
                      name="bsQuarter"
                      value={dateValues.bsQuarter}
                      onChange={(event) => setQuarter(event.currentTarget.value)}
                      className="w-full sm:w-64"
                    >
                      <option value="" disabled hidden />
                      {quarterOptions.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                  </label>
                </>
              )}
              {resultCount !== undefined && (
                <p className="ml-auto pb-1.5 text-xs text-muted-foreground" aria-live="polite">
                  Showing{" "}
                  <span className="font-mono font-semibold text-foreground">{resultCount}</span>{" "}
                  {resultLabel ?? "records"}
                </p>
              )}
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
