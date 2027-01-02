import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { CheckCircle2, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import {
  adToBs,
  bsToAd,
  formatAdDate,
  formatAdReadable,
  formatBsReadable,
  nepalToday,
  parseAdDate,
} from "@/lib/dates";
import { APPOINTMENT_STATUS_LABELS } from "@/lib/appointments-service";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { QuickActionDialog } from "@/components/ui/quick-action-dialog";
import { RegisterFilterCard } from "@/components/register-filter-card";
import {
  REGISTER_SEARCH_MAX,
  filterOption,
  filterText,
  registerDateRange,
  type FilterParam,
} from "@/lib/register-filters";
import { parseRegisterDateFilter } from "@/lib/register-date-server";
import { AppointmentForm, AppointmentStatusForm } from "./appointment-forms";

export const metadata: Metadata = { title: "Appointments" };

function resolveDate(raw?: string): Date {
  if (raw) {
    try {
      return parseAdDate(raw);
    } catch {
      // fall through to today
    }
  }
  const now = new Date();
  return parseAdDate(formatAdDate(now));
}

const APPOINTMENT_STATUSES = ["BOOKED", "DONE", "CANCELLED", "NO_SHOW"] as const;
const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  ...APPOINTMENT_STATUSES.map((s) => ({
    value: s,
    label: APPOINTMENT_STATUS_LABELS[s] ?? s,
  })),
];

export default async function AppointmentsPage({
  searchParams,
}: {
  searchParams: Promise<{
    date?: string;
    saved?: string;
    action?: string;
    q?: FilterParam;
    status?: FilterParam;
    fromBs?: FilterParam;
    toBs?: FilterParam;
    bsMonth?: FilterParam;
    bsQuarter?: FilterParam;
    dateAll?: FilterParam;
  }>;
}) {
  await requirePermission("sales.appointments");
  const params = await searchParams;
  const { date: dateRaw, saved, action } = params;
  const legacyDay = dateRaw ? resolveDate(dateRaw) : null;
  const filterParams =
    legacyDay &&
    !("fromBs" in params) &&
    !("toBs" in params) &&
    !("bsMonth" in params) &&
    !("bsQuarter" in params)
      ? {
          ...params,
          fromBs: adToBs(legacyDay),
          toBs: adToBs(legacyDay),
        }
      : params;
  const dateFilter = await parseRegisterDateFilter(filterParams, { defaultRange: "today" });
  const q = filterText(params.q);
  const status = filterOption(params.status, APPOINTMENT_STATUSES);
  const isSingleDay =
    dateFilter.mode === "range" &&
    Boolean(dateFilter.fromBs) &&
    dateFilter.fromBs === dateFilter.toBs;
  const anchorDay = dateFilter.fromBs ? bsToAd(dateFilter.fromBs) : nepalToday();
  const dayText = formatAdDate(anchorDay);
  const prevBs = adToBs(new Date(anchorDay.getTime() - 24 * 60 * 60 * 1000));
  const nextBs = adToBs(new Date(anchorDay.getTime() + 24 * 60 * 60 * 1000));
  const filterQuery: Record<string, string | undefined> = {
    q: q || undefined,
    status: status || undefined,
    ...dateFilter.query,
  };
  const activeFilterCount = [q, status].filter(Boolean).length + dateFilter.activeCount;
  const activeQuery = new URLSearchParams();
  for (const [key, value] of Object.entries(filterQuery)) {
    if (value) activeQuery.set(key, value);
  }
  const closeHref = activeQuery.size > 0 ? `/appointments?${activeQuery.toString()}` : "/appointments";
  const bookParams = new URLSearchParams(activeQuery);
  bookParams.set("action", "book");
  const bookHref = `/appointments?${bookParams.toString()}`;

  const appointmentWhere: Prisma.AppointmentWhereInput = {};
  if (q) {
    appointmentWhere.OR = [
      { customerName: { contains: q } },
      { customerPhone: { contains: q } },
      { notes: { contains: q } },
      { staff: { is: { name: { contains: q } } } },
    ];
  }
  if (status) appointmentWhere.status = status;
  const adRange = registerDateRange(dateFilter);
  if (adRange) appointmentWhere.adDate = adRange;

  const [appointments, staff, customers] = await Promise.all([
    prisma.appointment.findMany({
      where: appointmentWhere,
      orderBy: [{ adDate: "desc" }, { startTime: "asc" }, { createdAt: "asc" }],
      include: { staff: { select: { name: true } } },
    }),
    prisma.staff.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.customer.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, phone: true },
    }),
  ]);

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold tracking-tight">Appointments</h1>
          <p className="text-sm text-muted-foreground">
            {isSingleDay
              ? `Day view: ${formatAdReadable(anchorDay)} (${formatBsReadable(adToBs(anchorDay))} BS).`
              : `Showing appointments in the selected BS period. Booking date: ${formatBsReadable(adToBs(anchorDay))} BS.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild>
            <Link href={bookHref} scroll={false}>
              <Plus className="h-4 w-4" /> Book appointment
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href={`/appointments?fromBs=${prevBs}&toBs=${prevBs}`}>
              <ChevronLeft className="h-4 w-4" /> Previous day
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/appointments">Today</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href={`/appointments?fromBs=${nextBs}&toBs=${nextBs}`}>
              Next day <ChevronRight className="h-4 w-4" />
            </Link>
          </Button>
        </div>
      </div>

      {saved === "1" && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" /> Appointment booked for {formatBsReadable(adToBs(anchorDay))} BS.
        </div>
      )}

      <RegisterFilterCard
        action="/appointments"
        dateFilter={dateFilter}
        activeFilterCount={activeFilterCount}
        resultCount={appointments.length}
        resultLabel="appointments"
        fields={[
          {
            kind: "text",
            name: "q",
            label: "Search",
            value: q,
            placeholder: "Customer, phone, staff or note",
            maxLength: REGISTER_SEARCH_MAX,
          },
          {
            kind: "select",
            name: "status",
            label: "Status",
            value: status,
            options: STATUS_OPTIONS,
          },
        ]}
      />

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">
              {isSingleDay ? "Appointments for the day" : "Appointments in the selected period"}
            </CardTitle>
            <Badge variant="secondary">{appointments.length}</Badge>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {appointments.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-muted-foreground">
              {activeFilterCount > 0 ? (
                <>
                  No appointments match these filters.{" "}
                  <Link href="/appointments" className="font-medium text-primary hover:underline">
                    Clear filters
                  </Link>
                </>
              ) : (
                "No appointments booked for this day."
              )}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">Time</th>
                    <th className="px-3 py-1.5 font-medium">Customer</th>
                    <th className="px-3 py-1.5 font-medium">Staff</th>
                    <th className="px-3 py-1.5 font-medium">Notes</th>
                    <th className="px-3 py-1.5 font-medium">Status</th>
                    <th className="px-3 py-1.5 text-right font-medium">Update</th>
                  </tr>
                </thead>
                <tbody>
                  {appointments.map((a) => (
                    <tr key={a.id} className="border-t last:border-b-0">
                      <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs font-semibold">
                        {a.startTime}
                        <span className="block text-[11px] font-normal text-muted-foreground">
                          {a.durationMinutes} min
                        </span>
                      </td>
                      <td className="px-3 py-1.5 text-xs">
                        <span className="font-medium">{a.customerName}</span>
                        {a.customerPhone && (
                          <span className="block text-muted-foreground">{a.customerPhone}</span>
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-xs">{a.staff?.name ?? "Any staff"}</td>
                      <td className="max-w-56 px-3 py-1.5 text-xs text-muted-foreground">
                        {a.notes || "—"}
                      </td>
                      <td className="px-3 py-1.5">
                        <Badge
                          variant={
                            a.status === "BOOKED"
                              ? "secondary"
                              : a.status === "DONE"
                                ? "success"
                                : "muted"
                          }
                        >
                          {APPOINTMENT_STATUS_LABELS[a.status] ?? a.status}
                        </Badge>
                      </td>
                      <td className="px-3 py-1.5">
                        <AppointmentStatusForm appointmentId={a.id} status={a.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {action === "book" && (
        <QuickActionDialog
          title="Book an appointment"
          description="Double booking the same staff member at an overlapping time is blocked."
          closeHref={closeHref}
        >
          <AppointmentForm date={dayText} customers={customers} staff={staff} />
        </QuickActionDialog>
      )}
    </div>
  );
}
