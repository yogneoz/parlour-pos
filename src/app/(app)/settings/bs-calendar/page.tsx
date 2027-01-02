import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowLeft,
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  CloudDownload,
  FileUp,
  TriangleAlert,
} from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { formatAdDate, formatDualDate, nepalToday } from "@/lib/dates";
import { BS_DAY_MS, getBsCalendarSnapshot } from "@/lib/bs-calendar";
import { refreshBsCalendarCache } from "@/lib/bs-calendar-server";
import {
  BS_CALENDAR_FEED_FILE,
  cleanYearList,
  formatYearList,
} from "@/lib/bs-calendar-service";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  AddBsYearForm,
  CalendarImportPanel,
  CalendarYearsTable,
  OnlineUpdatePanel,
  type CalendarYearRow,
} from "./bs-calendar-panels";

export const metadata: Metadata = { title: "BS Calendar" };
export const dynamic = "force-dynamic";

export default async function BsCalendarPage({
  searchParams,
}: {
  searchParams: Promise<{
    added?: string;
    edited?: string;
    imported?: string;
    online?: string;
    action?: string;
    year?: string;
  }>;
}) {
  await requirePermission("admin.bs_calendar");
  await refreshBsCalendarCache();
  const params = await searchParams;
  const added = cleanYearList(params.added);
  const edited = cleanYearList(params.edited);
  const imported = cleanYearList(params.imported);
  const online = cleanYearList(params.online);
  const action = params.action;
  const editYear = params.year && /^\d+$/.test(params.year) ? Number(params.year) : null;

  const snap = getBsCalendarSnapshot();
  const firstYear = snap.years[0];
  const today = nepalToday();
  let todayLabel = formatAdDate(today);
  let todayInRange = true;
  try {
    todayLabel = formatDualDate(today);
  } catch {
    todayInRange = false;
  }

  const years: CalendarYearRow[] = [...snap.years].reverse().map((y) => ({
    year: y.year,
    startAd: formatAdDate(y.startAd),
    endAd: formatAdDate(new Date(y.startAd.getTime() + (y.totalDays - 1) * BS_DAY_MS)),
    totalDays: y.totalDays,
    months: y.months,
    source: y.source,
  }));

  const stats: Array<[string, string, string]> = [
    ["Today", todayLabel, todayInRange ? "Inside the calendar" : "Outside the calendar — add the missing year"],
    [
      "BS range",
      `${snap.firstBsDate} to ${snap.lastBsDate}`,
      `${snap.years.length} years mapped`,
    ],
    [
      "AD range",
      `${formatAdDate(firstYear.startAd)} to ${formatAdDate(snap.lastAd)}`,
      "Stored dates use Nepal civil day",
    ],
    [
      "Next year to add",
      `BS ${snap.nextYear}`,
      `Baisakh 1 = ${snap.nextStartAd} AD`,
    ],
  ];

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight">
            <CalendarDays className="h-5 w-5 text-primary" /> BS Calendar
          </h1>
          <p className="max-w-3xl text-sm text-muted-foreground">
            Needs the BS Calendar permission. The app converts every AD date to Bikram Sambat with
            this calendar. BS 2000 to 2090 come bundled with the app; add each new BS year here from
            the published patro so dates keep working after 2090.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/settings/bs-calendar?action=add-year" scroll={false}>
              <CalendarPlus className="h-4 w-4" /> Add BS year
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/settings/bs-calendar?action=online" scroll={false}>
              <CloudDownload className="h-4 w-4" /> Check update
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/settings/bs-calendar?action=import" scroll={false}>
              <FileUp className="h-4 w-4" /> Import file
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/settings">
              <ArrowLeft className="h-4 w-4" /> Settings
            </Link>
          </Button>
        </div>
      </div>

      {(added.length > 0 || edited.length > 0 || imported.length > 0 || online.length > 0) && (
        <div className="flex items-start gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {added.length > 0 && (
              <>Saved {formatYearList(added)}. Dates in this year now work in the app. </>
            )}
            {edited.length > 0 && (
              <>Saved changes to {formatYearList(edited)}. New dates use the updated month lengths. </>
            )}
            {imported.length > 0 && (
              <>Imported {formatYearList(imported)} from the file. </>
            )}
            {online.length > 0 && (
              <>Saved {formatYearList(online)} from the online update file. </>
            )}
          </span>
        </div>
      )}

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">Calendar status</CardTitle>
            <Badge variant={todayInRange ? "success" : "warning"}>
              {snap.years.length} BS years mapped
            </Badge>
          </div>
          <CardDescription>
            Conversion runs locally from these month lengths. No internet is needed for normal
            dates; only the optional online update check below contacts a server.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {stats.map(([label, value, hint]) => (
              <div key={label} className="rounded-lg border bg-background/60 px-3 py-2">
                <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  {label}
                </p>
                <p className="mt-0.5 break-words text-sm font-semibold leading-tight">{value}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
              </div>
            ))}
          </div>
          {!todayInRange && (
            <p className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              Today&apos;s date is past the end of the BS calendar. Add the next BS year below
              before you post new vouchers, receipts or payroll.
            </p>
          )}
        </CardContent>
      </Card>

      <AddBsYearForm
        nextYear={snap.nextYear}
        suggestedStartAd={snap.nextStartAd}
        open={action === "add-year"}
      />
      <OnlineUpdatePanel feedFile={BS_CALENDAR_FEED_FILE} open={action === "online"} />
      <CalendarImportPanel open={action === "import"} />

      <CalendarYearsTable
        years={years}
        editOpen={action === "edit-year"}
        editYear={editYear}
      />
    </div>
  );
}
