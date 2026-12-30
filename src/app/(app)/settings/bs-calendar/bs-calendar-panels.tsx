"use client";

import { useActionState, useState } from "react";
import { CalendarPlus, CloudDownload, FileUp, Pencil, ShieldCheck, X } from "lucide-react";
import {
  addBsYearAction,
  applyCalendarPreviewAction,
  checkCalendarUpdateAction,
  editBsYearAction,
  previewImportAction,
} from "./actions";
import { FormError } from "@/components/form-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { BS_MONTHS } from "@/lib/dates";
import type { BsCalendarActionState, BsCalendarPreview } from "@/lib/bs-calendar-service";

export type CalendarYearRow = {
  year: number;
  startAd: string;
  endAd: string;
  totalDays: number;
  months: readonly number[];
  source: string;
};

const SOURCE_LABEL: Record<string, string> = {
  seed: "Bundled",
  manual: "Manual entry",
  import: "File import",
  online: "Online check",
  edited: "Edited",
};

function addDaysIso(iso: string, days: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12) + days * 86_400_000;
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(
    d.getUTCDate(),
  ).padStart(2, "0")}`;
}

function InfoNote({ text }: { text?: string }) {
  if (!text) return null;
  return (
    <p className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs leading-relaxed text-blue-900">
      {text}
    </p>
  );
}

function DraftPreview({
  preview,
  applyAction,
  applyError,
}: {
  preview: BsCalendarPreview;
  applyAction: (formData: FormData) => void;
  applyError?: string;
}) {
  const payload = JSON.stringify(preview.drafts);
  const label =
    preview.drafts.length === 1 ? `BS ${preview.drafts[0].year}` : `${preview.drafts.length} BS years`;
  return (
    <div className="space-y-2 rounded-lg border bg-background/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">Preview — {label} ready to save</p>
        <Badge variant="secondary">
          {preview.source === "online" ? "Online file" : "File import"}
        </Badge>
      </div>
      {preview.skippedYears.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Skipped BS {preview.skippedYears.join(", ")} (already in the calendar).
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left uppercase tracking-wide text-muted-foreground">
              <th className="py-1 pr-3 font-medium">BS year</th>
              <th className="py-1 pr-3 font-medium">Baisakh 1 (AD)</th>
              <th className="py-1 pr-3 text-right font-medium">Days</th>
              <th className="py-1 font-medium">Month days (Baisakh to Chaitra)</th>
            </tr>
          </thead>
          <tbody>
            {preview.drafts.map((d) => (
              <tr key={d.year} className="border-t">
                <td className="py-1.5 pr-3 font-medium">{d.year}</td>
                <td className="py-1.5 pr-3 font-mono">{d.startAd}</td>
                <td className="py-1.5 pr-3 text-right font-mono">
                  {d.months.reduce((a, b) => a + b, 0)}
                </td>
                <td className="py-1.5 font-mono">{d.months.join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <form
        action={applyAction}
        onSubmit={(e) => {
          const ok = window.confirm(
            `Save ${label} to the BS calendar?\n\n` +
              "Check that the month lengths match the published patro before saving.",
          );
          if (!ok) e.preventDefault();
        }}
        className="flex flex-wrap items-center gap-3"
      >
        <input type="hidden" name="payload" value={payload} />
        <input type="hidden" name="source" value={preview.source} />
        <SubmitButton pendingText="Saving...">
          <ShieldCheck className="h-4 w-4" /> Apply {label}
        </SubmitButton>
        <span className="text-xs text-muted-foreground">
          Nothing is saved until you click Apply.
        </span>
      </form>
      <FormError error={applyError} />
    </div>
  );
}

export function AddBsYearForm({
  nextYear,
  suggestedStartAd,
}: {
  nextYear: number;
  suggestedStartAd: string;
}) {
  const [state, formAction] = useActionState<BsCalendarActionState, FormData>(addBsYearAction, {});
  const [year, setYear] = useState(String(nextYear));
  const [startAd, setStartAd] = useState(suggestedStartAd);
  const [months, setMonths] = useState<string[]>(() => Array.from({ length: 12 }, () => ""));

  const setMonth = (index: number, value: string) =>
    setMonths((prev) => prev.map((m, i) => (i === index ? value : m)));

  const monthsFilled = months.every((m) => /^\d+$/.test(m.trim()));
  const parsedMonths = months.map((m) => Number(m.trim()));
  const allValid = monthsFilled && parsedMonths.every((n) => n >= 29 && n <= 32);
  const total = monthsFilled ? parsedMonths.reduce((a, b) => a + b, 0) : 0;
  const totalOk = total === 365 || total === 366;
  const yearOk = /^\d{4}$/.test(year.trim());
  const startOk = /^\d{4}-\d{2}-\d{2}$/.test(startAd);
  const startMatches = startAd === suggestedStartAd;
  const endPreview = startOk && allValid && totalOk ? addDaysIso(startAd, total - 1) : null;
  const canSubmit = yearOk && startOk && allValid && totalOk && startMatches;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <CalendarPlus className="h-4 w-4 text-primary" /> Add a BS year
        </CardTitle>
        <CardDescription>
          Enter the next BS year with its 12 month day counts from the published patro. The month
          days must add up to 365 or 366, and Baisakh 1 must be the day after the last BS year
          ends. Check the preview before saving.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          action={formAction}
          onSubmit={(e) => {
            const ok = window.confirm(
              `Save BS ${year.trim()}?\n\nBaisakh 1 = ${startAd} AD, ${total} days, last day ${endPreview ?? "?"} AD.\n` +
                "Check that these month lengths match the published patro.",
            );
            if (!ok) e.preventDefault();
          }}
          className="space-y-4"
        >
          <div className="grid gap-3 sm:grid-cols-2 lg:max-w-xl">
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium leading-none">BS year</span>
              <Input
                name="yearBs"
                value={year}
                onChange={(e) => setYear(e.target.value)}
                inputMode="numeric"
                maxLength={4}
                placeholder={String(nextYear)}
                className="w-32 font-mono"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium leading-none">Baisakh 1 (AD)</span>
              <Input
                type="date"
                name="startAd"
                value={startAd}
                onChange={(e) => setStartAd(e.target.value)}
                className="w-48 font-mono"
              />
            </label>
          </div>

          <div>
            <p className="mb-2 text-sm font-medium">Month days (Baisakh to Chaitra)</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
              {BS_MONTHS.map((name, i) => (
                <label key={name} className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">
                    {i + 1}. {name}
                  </span>
                  <Input
                    name={`m${i + 1}`}
                    value={months[i]}
                    onChange={(e) => setMonth(i, e.target.value)}
                    inputMode="numeric"
                    maxLength={2}
                    placeholder="29-32"
                    aria-label={`${name} days`}
                    className="h-9 w-full text-right font-mono text-xs"
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-1 rounded-lg border bg-muted/40 px-3 py-2 text-xs leading-relaxed">
            <p className={monthsFilled && !allValid ? "text-destructive" : ""}>
              {!monthsFilled
                ? "Fill all 12 month day counts (29 to 32 each) to see the total."
                : !allValid
                  ? "Each month must be a whole number from 29 to 32."
                  : totalOk
                    ? `Total ${total} days.`
                    : `Total ${total} days — a BS year must have 365 or 366 days.`}
            </p>
            {endPreview && yearOk && (
              <p>
                BS {year.trim()}-01-01 starts {startAd} AD and the last day (Chaitra{" "}
                {parsedMonths[11]}) is {endPreview} AD.
              </p>
            )}
            {startOk && !startMatches && (
              <p className="text-amber-700">
                Baisakh 1 must be {suggestedStartAd} AD, the day after BS {nextYear - 1} ends.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <SubmitButton disabled={!canSubmit} pendingText="Saving...">
              <CalendarPlus className="h-4 w-4" /> Save BS year
            </SubmitButton>
            <FormError error={state.error} />
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function OnlineUpdatePanel({ feedFile }: { feedFile: string }) {
  const [checkState, checkAction] = useActionState<BsCalendarActionState, FormData>(
    checkCalendarUpdateAction,
    {},
  );
  const [applyState, applyAction] = useActionState<BsCalendarActionState, FormData>(
    applyCalendarPreviewAction,
    {},
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <CloudDownload className="h-4 w-4 text-primary" /> Online update check (optional)
        </CardTitle>
        <CardDescription>
          Reads one small calendar data file (<code>{feedFile}</code>) from the project&apos;s
          public GitHub page and shows new BS years for review. It only reads calendar values and
          nothing is saved until you click Apply. Internet is needed only for this check; offline
          shops can add the year above or import a file below.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <form action={checkAction} className="flex flex-wrap items-center gap-3">
          <SubmitButton variant="outline" pendingText="Checking...">
            <CloudDownload className="h-4 w-4" /> Check for update
          </SubmitButton>
          <span className="text-xs text-muted-foreground">
            Looks for BS years after the last year in the calendar.
          </span>
        </form>
        <FormError error={checkState.error} />
        <InfoNote text={checkState.info} />
        {checkState.preview && checkState.preview.drafts.length > 0 && (
          <DraftPreview
            preview={checkState.preview}
            applyAction={applyAction}
            applyError={applyState.error}
          />
        )}
      </CardContent>
    </Card>
  );
}

export function CalendarImportPanel() {
  const [importState, importAction] = useActionState<BsCalendarActionState, FormData>(
    previewImportAction,
    {},
  );
  const [applyState, applyAction] = useActionState<BsCalendarActionState, FormData>(
    applyCalendarPreviewAction,
    {},
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <FileUp className="h-4 w-4 text-primary" /> Import from a file (works offline)
        </CardTitle>
        <CardDescription>
          Choose a CSV or JSON file with BS year rows. The app validates every row and shows a
          preview first; nothing is saved until you click Apply.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <form action={importAction} className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium leading-none">Calendar file (.csv or .json)</span>
            <Input
              type="file"
              name="file"
              accept=".csv,.json,text/csv,application/json"
              required
              className="h-9 w-72 py-1.5 text-xs file:mr-3 file:rounded file:border-0 file:bg-secondary file:px-2 file:py-1 file:text-xs file:font-medium file:text-secondary-foreground"
            />
          </label>
          <SubmitButton variant="outline" pendingText="Reading file...">
            <FileUp className="h-4 w-4" /> Read file
          </SubmitButton>
        </form>
        <FormError error={importState.error} />
        <InfoNote text={importState.info} />
        {importState.preview && importState.preview.drafts.length > 0 && (
          <DraftPreview
            preview={importState.preview}
            applyAction={applyAction}
            applyError={applyState.error}
          />
        )}
        <div className="space-y-1 rounded-lg border border-dashed bg-background/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
          <p className="font-medium text-foreground">File formats</p>
          <p>
            <span className="font-medium">CSV:</span>{" "}
            <code>
              BS Year, Baisakh, Jestha, Asar, Shrawan, Bhadra, Aswin, Kartik, Mangsir, Poush,
              Magh, Falgun, Chaitra, Start AD
            </code>
            . The header row and the Start AD column are optional. When Start AD is empty, it is
            taken as the day after the previous BS year ends.
          </p>
          <p>
            <span className="font-medium">JSON:</span>{" "}
            <code>{'{"years":[{"year":2091,"startAd":"2034-04-14","months":[31,32,...]}]}'}</code>{" "}
            (12 month day counts). Maximum file size: 100 KB.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

function EditBsYearForm({ row, onClose }: { row: CalendarYearRow; onClose: () => void }) {
  const [state, formAction] = useActionState<BsCalendarActionState, FormData>(editBsYearAction, {});
  const [startAd, setStartAd] = useState(row.startAd);
  const [months, setMonths] = useState<string[]>(() => row.months.map((n) => String(n)));

  const setMonth = (index: number, value: string) =>
    setMonths((prev) => prev.map((m, i) => (i === index ? value : m)));

  const monthsFilled = months.every((m) => /^\d+$/.test(m.trim()));
  const parsedMonths = months.map((m) => Number(m.trim()));
  const allValid = monthsFilled && parsedMonths.every((n) => n >= 29 && n <= 32);
  const total = monthsFilled ? parsedMonths.reduce((a, b) => a + b, 0) : 0;
  const totalOk = total === 365 || total === 366;
  const startOk = /^\d{4}-\d{2}-\d{2}$/.test(startAd);
  const endPreview = startOk && allValid && totalOk ? addDaysIso(startAd, total - 1) : null;
  const changed =
    startAd !== row.startAd || months.some((m, i) => Number(m.trim()) !== row.months[i]);
  const canSubmit = startOk && allValid && totalOk && changed;

  return (
    <div className="rounded-lg border bg-muted/30 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">Edit BS {row.year}</p>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          <X className="h-4 w-4" /> Cancel
        </Button>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        Fix a wrong month day count or start date. The calendar must stay continuous: Baisakh 1
        normally stays {row.startAd} AD, and later years keep their start dates, so the year
        length stays fixed when a later year exists. Existing vouchers keep their saved BS dates;
        new entries and reports use these values.
      </p>
      <form
        action={formAction}
        onSubmit={(e) => {
          const ok = window.confirm(
            `Save changes to BS ${row.year}?\n\nBaisakh 1 = ${startAd} AD, ${total} days, last day ${endPreview ?? "?"} AD.\n` +
              "Check that these values match the published patro.",
          );
          if (!ok) e.preventDefault();
        }}
        className="mt-3 space-y-3"
      >
        <input type="hidden" name="yearBs" value={row.year} />
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium leading-none">BS year</span>
            <Input value={row.year} readOnly disabled className="w-28 font-mono" />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium leading-none">Baisakh 1 (AD)</span>
            <Input
              type="date"
              name="startAd"
              value={startAd}
              onChange={(e) => setStartAd(e.target.value)}
              className="w-48 font-mono"
            />
          </label>
        </div>

        <div>
          <p className="mb-2 text-sm font-medium">Month days (Baisakh to Chaitra)</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {BS_MONTHS.map((name, i) => (
              <label key={name} className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">
                  {i + 1}. {name}
                </span>
                <Input
                  name={`m${i + 1}`}
                  value={months[i]}
                  onChange={(e) => setMonth(i, e.target.value)}
                  inputMode="numeric"
                  maxLength={2}
                  aria-label={`${name} days`}
                  className="h-9 w-full text-right font-mono text-xs"
                />
              </label>
            ))}
          </div>
        </div>

        <div className="space-y-1 rounded-lg border bg-background/60 px-3 py-2 text-xs leading-relaxed">
          <p className={monthsFilled && !allValid ? "text-destructive" : ""}>
            {!monthsFilled
              ? "Fill all 12 month day counts (29 to 32 each)."
              : !allValid
                ? "Each month must be a whole number from 29 to 32."
                : totalOk
                  ? `Total ${total} days.`
                  : `Total ${total} days — a BS year must have 365 or 366 days.`}
          </p>
          {endPreview && yearPreviewText(row.year, startAd, endPreview)}
          {!changed && <p className="text-muted-foreground">No changes yet.</p>}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <SubmitButton disabled={!canSubmit} pendingText="Saving...">
            <Pencil className="h-4 w-4" /> Save changes
          </SubmitButton>
          <FormError error={state.error} />
        </div>
      </form>
    </div>
  );
}

function yearPreviewText(year: number, startAd: string, endAd: string) {
  return (
    <p>
      BS {year}-01-01 starts {startAd} AD and the last day is {endAd} AD.
    </p>
  );
}

export function CalendarYearsTable({ years }: { years: CalendarYearRow[] }) {
  const [showAll, setShowAll] = useState(false);
  const [editingYear, setEditingYear] = useState<number | null>(null);
  const visible = showAll ? years : years.slice(0, 10);
  const editing = editingYear === null ? null : (years.find((y) => y.year === editingYear) ?? null);
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">BS calendar years</CardTitle>
          <Badge variant="secondary">
            {years.length} years{showAll ? "" : ` · latest ${Math.min(10, years.length)} shown`}
          </Badge>
        </div>
        <CardDescription>
          BS 2000 to 2090 come from the bundled baseline. Years added by an admin are saved in the
          database, included in backups, and used for every date from then on. Use Edit to correct
          a year&apos;s month day counts if the published patro differs.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 p-0">
        {editing && (
          <div className="px-4 pt-3">
            <EditBsYearForm
              key={editing.year}
              row={editing}
              onClose={() => setEditingYear(null)}
            />
          </div>
        )}
        <div className="max-h-[32rem] overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted/90 backdrop-blur">
              <tr className="border-t text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-2 font-medium">BS year</th>
                <th className="px-4 py-2 font-medium">Baisakh 1 (AD)</th>
                <th className="px-4 py-2 font-medium">Last day (AD)</th>
                <th className="px-4 py-2 text-right font-medium">Days</th>
                <th className="px-4 py-2 font-medium">Month days (Baisakh to Chaitra)</th>
                <th className="px-4 py-2 font-medium">Source</th>
                <th className="px-4 py-2 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((y) => (
                <tr key={y.year} className="border-t last:border-b-0">
                  <td className="whitespace-nowrap px-4 py-1.5 font-medium">{y.year}</td>
                  <td className="whitespace-nowrap px-4 py-1.5 font-mono text-xs">{y.startAd}</td>
                  <td className="whitespace-nowrap px-4 py-1.5 font-mono text-xs">{y.endAd}</td>
                  <td className="px-4 py-1.5 text-right font-mono text-xs">{y.totalDays}</td>
                  <td className="px-4 py-1.5 font-mono text-[11px] text-muted-foreground">
                    {y.months.join(", ")}
                  </td>
                  <td className="whitespace-nowrap px-4 py-1.5">
                    <Badge
                      variant={y.source === "seed" ? "muted" : y.source === "edited" ? "warning" : "success"}
                    >
                      {SOURCE_LABEL[y.source] ?? y.source}
                    </Badge>
                  </td>
                  <td className="whitespace-nowrap px-4 py-1.5 text-right">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setEditingYear(y.year)}
                      className="h-7 px-2 text-xs"
                    >
                      <Pencil className="h-3.5 w-3.5" /> Edit
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {years.length > 10 && (
          <div className="flex justify-center border-t px-4 py-3">
            <Button type="button" variant="ghost" size="sm" onClick={() => setShowAll((v) => !v)}>
              {showAll ? "Show latest 10 years" : `Show all ${years.length} years`}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
