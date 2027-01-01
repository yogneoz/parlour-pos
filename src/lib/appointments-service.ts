// Appointment booking service. Every function runs inside the caller's transaction.

import { dualDate } from "@/lib/dates";
import { audit, type Tx } from "@/lib/accounting/post";

export const APPOINTMENT_STATUSES = ["BOOKED", "DONE", "CANCELLED", "NO_SHOW"] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

export const APPOINTMENT_STATUS_LABELS: Record<string, string> = {
  BOOKED: "Booked",
  DONE: "Done",
  CANCELLED: "Cancelled",
  NO_SHOW: "No show",
};

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const APPOINTMENT_NOTES_MAX = 300;

function timeToMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

export type AppointmentInput = {
  customerId?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  staffId?: string | null;
  adDate: Date;
  startTime: string;
  durationMinutes?: number;
  notes?: string | null;
  userId: string;
};

export async function createAppointment(tx: Tx, input: AppointmentInput) {
  const startTime = input.startTime.trim();
  const notes = input.notes?.trim() || null;
  if (notes && notes.length > APPOINTMENT_NOTES_MAX) {
    throw new Error(`Notes must be at most ${APPOINTMENT_NOTES_MAX} characters.`);
  }
  if (!TIME_RE.test(startTime)) throw new Error("Enter the start time as HH:MM.");
  const durationMinutes = input.durationMinutes ?? 30;
  if (!Number.isInteger(durationMinutes) || durationMinutes < 5 || durationMinutes > 720) {
    throw new Error("Duration must be between 5 and 720 minutes.");
  }
  if (Number.isNaN(input.adDate.getTime())) throw new Error("Choose a valid appointment date.");

  let customerId: string | null = null;
  let customerName = (input.customerName ?? "").trim();
  let customerPhone = (input.customerPhone ?? "").trim();
  if (input.customerId) {
    const customer = await tx.customer.findUnique({ where: { id: input.customerId } });
    if (!customer) throw new Error("Customer not found.");
    if (!customer.active) throw new Error(`${customer.name} is inactive.`);
    customerId = customer.id;
    if (!customerName) customerName = customer.name;
    if (!customerPhone) customerPhone = customer.phone;
  }
  if (!customerName) throw new Error("Enter the customer name or choose a customer.");
  if (customerName.length > 120) throw new Error("Customer name must be at most 120 characters.");
  if (customerPhone.length > 30) throw new Error("Phone must be at most 30 characters.");

  let staffId: string | null = null;
  if (input.staffId) {
    const staff = await tx.staff.findUnique({ where: { id: input.staffId } });
    if (!staff) throw new Error("Staff member not found.");
    if (!staff.active) throw new Error(`${staff.name} is inactive.`);
    staffId = staff.id;
  }

  const dayStart = new Date(input.adDate);
  const dayEnd = new Date(input.adDate.getTime() + 24 * 60 * 60 * 1000);
  const dual = dualDate(input.adDate);

  // Reject an overlapping active booking for the same staff member.
  if (staffId) {
    const sameStaff = await tx.appointment.findMany({
      where: {
        staffId,
        adDate: { gte: dayStart, lt: dayEnd },
        status: { in: ["BOOKED", "DONE"] },
      },
      select: { startTime: true, durationMinutes: true },
    });
    const start = timeToMinutes(startTime);
    const end = start + durationMinutes;
    for (const a of sameStaff) {
      const otherStart = timeToMinutes(a.startTime);
      const otherEnd = otherStart + a.durationMinutes;
      if (start < otherEnd && otherStart < end) {
        throw new Error(`This staff member already has an appointment at ${a.startTime}.`);
      }
    }
  }

  const appointment = await tx.appointment.create({
    data: {
      customerId,
      customerName,
      customerPhone,
      staffId,
      adDate: dual.adDate,
      bsDate: dual.bsDate,
      bsFiscalYear: dual.bsFiscalYear,
      startTime,
      durationMinutes,
      status: "BOOKED",
      notes,
      createdById: input.userId,
    },
    include: { staff: true, customer: true },
  });

  await audit(tx, {
    userId: input.userId,
    action: "APPOINTMENT_BOOK",
    entity: "Appointment",
    entityId: appointment.id,
    details: `${customerName} on ${dual.bsDate} at ${startTime}${appointment.staff ? ` with ${appointment.staff.name}` : ""}`,
  });
  return appointment;
}

export async function updateAppointmentStatus(
  tx: Tx,
  input: { id: string; status: string; userId: string },
) {
  if (!APPOINTMENT_STATUSES.includes(input.status as AppointmentStatus)) {
    throw new Error("Choose a valid appointment status.");
  }
  const existing = await tx.appointment.findUnique({ where: { id: input.id } });
  if (!existing) throw new Error("Appointment not found.");
  const appointment = await tx.appointment.update({
    where: { id: input.id },
    data: { status: input.status },
  });
  await audit(tx, {
    userId: input.userId,
    action: "APPOINTMENT_STATUS",
    entity: "Appointment",
    entityId: appointment.id,
    details: `${appointment.customerName} ${existing.status} -> ${appointment.status}`,
  });
  return appointment;
}
