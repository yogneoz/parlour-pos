"use client";

import * as React from "react";
import { ArrowRight } from "lucide-react";
import { BsDateInput } from "@/components/bs-date-input";
import { Select } from "@/components/ui/select";
import {
  bsMonthOptionsForFiscalYear,
  bsQuarterOptionsForFiscalYear,
} from "@/lib/register-filters";

const LABEL_CLASS = "text-[11px] font-medium uppercase tracking-wide text-muted-foreground";

type ReportDateControlsProps = {
  fiscalYear: string;
  fromBs: string;
  toBs: string;
  bsMonth: string;
  bsQuarter: string;
};

/** BS date range, month and quarter controls for report and statement filters. */
export function ReportDateControls(props: ReportDateControlsProps) {
  const signature = `${props.fiscalYear}|${props.fromBs}|${props.toBs}|${props.bsMonth}|${props.bsQuarter}`;
  return <ReportDateControlsForm key={signature} {...props} />;
}

function ReportDateControlsForm({
  fiscalYear,
  fromBs: initialFromBs,
  toBs: initialToBs,
  bsMonth: initialMonth,
  bsQuarter: initialQuarter,
}: ReportDateControlsProps) {
  const [values, setValues] = React.useState({
    fromBs: initialFromBs,
    toBs: initialToBs,
    bsMonth: initialMonth,
    bsQuarter: initialQuarter,
  });

  const monthOptions = React.useMemo(
    () => bsMonthOptionsForFiscalYear(fiscalYear),
    [fiscalYear],
  );
  const quarterOptions = React.useMemo(
    () => bsQuarterOptionsForFiscalYear(fiscalYear),
    [fiscalYear],
  );

  const setRange = (name: "fromBs" | "toBs", value: string) => {
    setValues((prev) => ({ ...prev, [name]: value, bsMonth: "", bsQuarter: "" }));
  };

  return (
    <>
      <div className="col-span-2 flex min-w-0 flex-col gap-1 sm:w-auto">
        <span className={LABEL_CLASS}>Activity (BS)</span>
        <div className="flex items-center gap-1.5">
          <BsDateInput
            name="fromBs"
            value={values.fromBs}
            onChange={(value) => setRange("fromBs", value)}
            ariaLabel="From BS date"
            align="left"
            className="min-w-0 flex-1 sm:flex-none"
          />
          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <BsDateInput
            name="toBs"
            value={values.toBs}
            onChange={(value) => setRange("toBs", value)}
            ariaLabel="To BS date"
            align="right"
            className="min-w-0 flex-1 sm:flex-none"
          />
        </div>
      </div>

      <label className="col-span-1 flex min-w-0 flex-col gap-1 sm:w-44">
        <span className={LABEL_CLASS}>BS Month</span>
        <Select
          name="bsMonth"
          value={values.bsMonth}
          onChange={(event) =>
            setValues({ fromBs: "", toBs: "", bsMonth: event.currentTarget.value, bsQuarter: "" })
          }
          className="w-full"
        >
          <option value="" disabled hidden />
          {monthOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </label>

      <label className="col-span-1 flex min-w-0 flex-col gap-1 sm:w-56">
        <span className={LABEL_CLASS}>BS Quarter</span>
        <Select
          name="bsQuarter"
          value={values.bsQuarter}
          onChange={(event) =>
            setValues({ fromBs: "", toBs: "", bsMonth: "", bsQuarter: event.currentTarget.value })
          }
          className="w-full"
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
  );
}
