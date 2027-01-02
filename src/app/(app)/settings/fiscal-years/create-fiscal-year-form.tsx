"use client";

import * as React from "react";
import { useActionState } from "react";
import { CalendarPlus, Save } from "lucide-react";
import { BsDateInput } from "@/components/bs-date-input";
import { FormError } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { bsMonthRange } from "@/lib/dates";
import type { ActionState } from "@/lib/forms";
import { createFiscalYearAction, updateFiscalYearAction } from "./actions";

const LABEL_CLASS = "flex flex-col gap-1 text-xs font-medium text-muted-foreground";

function standardNameForStart(value: string): { name: string; endBsDate: string } | null {
  const m = /^(\d{4})-04-01$/.exec(value);
  if (!m) return null;
  const year = Number(m[1]);
  const end = bsMonthRange(`${year + 1}-03`)?.endBs;
  if (!end) return null;
  return {
    name: `${year}/${String((year + 1) % 100).padStart(2, "0")}`,
    endBsDate: end,
  };
}

function standardDatesForName(value: string): { startBsDate: string; endBsDate: string } | null {
  const m = /^(\d{4})\/(\d{2}|\d{4})$/.exec(value.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const endYear = m[2].length === 4 ? Number(m[2]) : 2000 + Number(m[2]);
  if (endYear !== year + 1) return null;
  const end = bsMonthRange(`${year + 1}-03`)?.endBs;
  if (!end) return null;
  return { startBsDate: `${year}-04-01`, endBsDate: end };
}

export function FiscalYearForm({
  mode = "create",
  id,
  initial,
  nextHint,
}: {
  mode?: "create" | "edit";
  id?: string;
  initial?: { name: string; startBsDate: string; endBsDate: string };
  nextHint?: string;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(
    mode === "edit" ? updateFiscalYearAction : createFiscalYearAction,
    {},
  );
  const [name, setName] = React.useState(initial?.name ?? "");
  const [startBsDate, setStartBsDate] = React.useState(initial?.startBsDate ?? "");
  const [endBsDate, setEndBsDate] = React.useState(initial?.endBsDate ?? "");

  const onStartChange = (value: string) => {
    const previousStart = startBsDate;
    setStartBsDate(value);
    const standard = standardNameForStart(value);
    if (!standard) return;
    if (mode === "create") {
      if (!name.trim()) setName(standard.name);
    } else {
      const previousStandard = standardNameForStart(previousStart)?.name;
      if (!name.trim() || name === previousStandard) setName(standard.name);
    }
    setEndBsDate(standard.endBsDate);
  };

  const onNameChange = (value: string) => {
    setName(value);
    if (mode !== "edit") return;
    const standard = standardDatesForName(value);
    if (standard) {
      setStartBsDate(standard.startBsDate);
      setEndBsDate(standard.endBsDate);
    }
  };

  const isEdit = mode === "edit";

  return (
    <form action={formAction} className="grid gap-3 sm:grid-cols-2">
      {isEdit && id && <input type="hidden" name="id" value={id} />}
      <label className={`${LABEL_CLASS} sm:col-span-2`}>
        Fiscal year name
        <Input
          name="name"
          value={name}
          onChange={(event) => onNameChange(event.currentTarget.value)}
          placeholder="e.g. 2084/85"
          maxLength={9}
          autoComplete="off"
          required
        />
      </label>
      <label className={LABEL_CLASS}>
        Start date (BS)
        <BsDateInput
          name="startBsDate"
          value={startBsDate}
          onChange={onStartChange}
          ariaLabel="Fiscal year start date"
          align="left"
          className="w-full"
        />
      </label>
      <label className={LABEL_CLASS}>
        End date (BS)
        <BsDateInput
          name="endBsDate"
          value={endBsDate}
          onChange={setEndBsDate}
          ariaLabel="Fiscal year end date"
          align="right"
          className="w-full"
        />
      </label>
      <p className="text-xs leading-relaxed text-muted-foreground sm:col-span-2">
        Standard BS fiscal year dates are Shrawan 1 to the last day of Asar (12 BS months). Enter
        the start date and the end date fills in. The app does not create fiscal years from the BS
        calendar. A new fiscal year cannot overlap an existing one.
        {isEdit ? " Edit and delete are available only while this fiscal year has no records." : ""}
        {nextHint ? ` ${nextHint}` : ""}
      </p>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <SubmitButton pendingText={isEdit ? "Saving..." : "Creating..."}>
          {isEdit ? (
            <>
              <Save className="h-4 w-4" /> Save changes
            </>
          ) : (
            <>
              <CalendarPlus className="h-4 w-4" /> Create fiscal year
            </>
          )}
        </SubmitButton>
        <FormError error={state.error} />
      </div>
    </form>
  );
}

export function CreateFiscalYearForm({ nextHint }: { nextHint?: string }) {
  return <FiscalYearForm mode="create" nextHint={nextHint} />;
}
