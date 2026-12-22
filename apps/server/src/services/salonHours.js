const Appointment = require("../models/Appointment");
const { ReservationError, databaseNow } = require("./appointmentReservations");
const { effectiveBookingStatus } = require("./publicBookingPolicy");
const { getAppointmentStart, getWeekday, formatDateInNepal, getNepalDateRange, NEPAL_UTC_OFFSET_MS, validateSalonSchedule } = require("./appointmentScheduling");
const { DAYS, openingHours } = require("../validations/salonValidation");

async function checkBusinessHours(salon, updates, session) {
  const changedDays = new Set(Object.keys(updates).filter((day) => (salon.workingHours?.[day] ?? "") !== updates[day]));
  if (!changedDays.size) return;

  const workingHours = Object.fromEntries(DAYS.map((day) => [day, updates[day] ?? salon.workingHours?.[day] ?? ""]));
  const enabled = Object.values(workingHours).filter(Boolean);
  if (salon.publicBooking?.enabled && (!enabled.length || enabled.some((hours) => !openingHours.safeParse(hours).success))) {
    throw new ReservationError("Keep valid opening hours for at least one day while public booking is enabled.", 409, "BOOKING_HOURS_REQUIRED");
  }

  const now = await databaseNow(salon._id, session);
  const { start } = getNepalDateRange(now);
  const cursor = Appointment.find({
    salon: salon._id,
    status: { $in: ["pending", "confirmed"] },
    appointmentDate: { $gte: new Date(start.getTime() - NEPAL_UTC_OFFSET_MS) },
  }).select("appointmentDate startTime duration status bookingSource pendingExpiresAt").session(session).lean().cursor();

  try {
    for await (const reservation of cursor) {
      const { appointmentDate, startTime, duration } = reservation;
      if (!changedDays.has(getWeekday(appointmentDate)) || effectiveBookingStatus(reservation, now) === "expired") continue;

      const begins = getAppointmentStart(appointmentDate, startTime);
      const validTiming = Number.isFinite(begins) && Number.isInteger(duration) && duration > 0;
      if (validTiming && begins + duration * 60_000 <= now.getTime()) continue;
      if (!validTiming || !validateSalonSchedule({ workingHours }, appointmentDate, startTime, duration).valid) {
        const when = validTiming ? ` on ${formatDateInNepal(appointmentDate)} at ${startTime} (Kathmandu time)` : " with an invalid scheduled time";
        throw new ReservationError(`An existing appointment${when} conflicts with the proposed business hours. Resolve it before saving.`, 409, "BUSINESS_HOURS_CONFLICT");
      }
    }
  } catch (error) {
    // Preserve the original conflict or transaction error if cleanup also fails.
    await cursor.close().catch(() => {});
    throw error;
  }
  await cursor.close();
}

module.exports = { checkBusinessHours };
