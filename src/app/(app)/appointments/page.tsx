import type { Metadata } from "next";
import Link from "next/link";
import { CalendarDays, CheckCircle2, ChevronLeft, ChevronRight } from "lucide-react";
import { requireUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { adToBs, formatAdDate, formatAdReadable, formatBsReadable, parseAdDate } from "@/lib/dates";
import { APPOINTMENT_STATUS_LABELS } from "@/lib/appointments-service";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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

export default async function AppointmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; saved?: string }>;
}) {
  await requireUser();
  const { date: dateRaw, saved } = await searchParams;
  const day = resolveDate(dateRaw);
  const dayText = formatAdDate(day);
  const dayStart = day;
  const dayEnd = new Date(day.getTime() + 24 * 60 * 60 * 1000);
  const prevDay = formatAdDate(new Date(day.getTime() - 24 * 60 * 60 * 1000));
  const nextDay = formatAdDate(new Date(day.getTime() + 24 * 60 * 60 * 1000));

  const [appointments, staff, customers] = await Promise.all([
    prisma.appointment.findMany({
      where: { adDate: { gte: dayStart, lt: dayEnd } },
      orderBy: [{ startTime: "asc" }, { createdAt: "asc" }],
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
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">Appointments</h1>
          <p className="text-sm text-muted-foreground">
            Day view: {formatAdReadable(day)} ({formatBsReadable(adToBs(day))} BS).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={`/appointments?date=${prevDay}`}>
              <ChevronLeft className="h-4 w-4" /> Previous
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/appointments">Today</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href={`/appointments?date=${nextDay}`}>
              Next <ChevronRight className="h-4 w-4" />
            </Link>
          </Button>
        </div>
      </div>

      {saved === "1" && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" /> Appointment booked for {formatBsReadable(adToBs(day))} BS.
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <CalendarDays className="h-4 w-4 text-primary" /> Book an appointment
          </CardTitle>
          <CardDescription>
            Double booking the same staff member at an overlapping time is blocked.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AppointmentForm date={dayText} customers={customers} staff={staff} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Appointments for the day</CardTitle>
            <Badge variant="secondary">{appointments.length}</Badge>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {appointments.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-muted-foreground">
              No appointments booked for this day.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Time</th>
                    <th className="px-4 py-2 font-medium">Customer</th>
                    <th className="px-4 py-2 font-medium">Staff</th>
                    <th className="px-4 py-2 font-medium">Notes</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 text-right font-medium">Update</th>
                  </tr>
                </thead>
                <tbody>
                  {appointments.map((a) => (
                    <tr key={a.id} className="border-t last:border-b-0">
                      <td className="whitespace-nowrap px-4 py-2 font-mono text-xs font-semibold">
                        {a.startTime}
                        <span className="block text-[11px] font-normal text-muted-foreground">
                          {a.durationMinutes} min
                        </span>
                      </td>
                      <td className="px-4 py-2 text-xs">
                        <span className="font-medium">{a.customerName}</span>
                        {a.customerPhone && (
                          <span className="block text-muted-foreground">{a.customerPhone}</span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-xs">{a.staff?.name ?? "Any staff"}</td>
                      <td className="max-w-56 px-4 py-2 text-xs text-muted-foreground">
                        {a.notes || "—"}
                      </td>
                      <td className="px-4 py-2">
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
                      <td className="px-4 py-2">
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
    </div>
  );
}
