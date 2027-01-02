"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth/current-user";
import { formatAdDate, parseAdDate } from "@/lib/dates";
import { friendlyError } from "@/lib/errors";
import { optionalField, requiredField, textField, type ActionState } from "@/lib/forms";
import { createAppointment, updateAppointmentStatus } from "@/lib/appointments-service";

export async function createAppointmentAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("sales.appointments");
  let dateText = "";
  try {
    const dateRaw = requiredField(formData, "date", "Appointment date");
    let adDate: Date;
    try {
      adDate = parseAdDate(dateRaw);
    } catch {
      throw new Error("Appointment date must be a valid date like 2026-12-27.");
    }
    dateText = formatAdDate(adDate);
    const customerId = textField(formData, "customerId") || null;
    const customerName = optionalField(formData, "customerName", 120);
    const customerPhone = optionalField(formData, "customerPhone", 30);
    const staffId = textField(formData, "staffId") || null;
    const startTime = requiredField(formData, "startTime", "Start time", 5);
    const durationRaw = textField(formData, "durationMinutes") || "30";
    const durationMinutes = Number(durationRaw);
    if (!Number.isInteger(durationMinutes)) throw new Error("Duration must be a whole number of minutes.");
    const notes = optionalField(formData, "notes", 300);

    await prisma.$transaction((tx) =>
      createAppointment(tx, {
        customerId,
        customerName,
        customerPhone,
        staffId,
        adDate,
        startTime,
        durationMinutes,
        notes,
        userId: user.id,
      }),
    );
  } catch (err) {
    return { error: friendlyError(err, "Could not book the appointment.") };
  }
  revalidatePath("/appointments");
  revalidatePath("/");
  redirect(`/appointments?date=${encodeURIComponent(dateText)}&saved=1`);
}

export async function setAppointmentStatusAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("sales.appointments");
  try {
    const id = textField(formData, "id");
    const status = textField(formData, "status");
    if (!id) throw new Error("Appointment is missing.");
    await prisma.$transaction((tx) => updateAppointmentStatus(tx, { id, status, userId: user.id }));
  } catch (err) {
    return { error: friendlyError(err, "Could not update the appointment.") };
  }
  revalidatePath("/appointments");
  revalidatePath("/");
  return {};
}
