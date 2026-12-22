const Salon = require("../models/Salon");
const Appointment = require("../models/Appointment");
const Staff = require("../models/Staff");
const { bookingIsReady, bookingOrigin } = require("../config/bookingReadiness");
const { inSalonTransaction, databaseNow, ReservationError } = require("../services/appointmentReservations");
const { DEFAULT_POLICY, effectiveCapacity, validDeadline, hasPublicHold } = require("../services/publicBookingPolicy");
const { getNepalDateRange, formatDateInNepal, getAppointmentStart, validateSalonSchedule, validateStaffSchedule, timeToMinutes } = require("../services/appointmentScheduling");
const { slug } = require("../validations/publicBookingValidation");

const settingsFor = (salon) => ({
  enabled: salon.publicBooking?.enabled === true, slug: salon.publicBooking?.slug || null,
  confirmationMode: salon.publicBooking?.confirmationMode ?? DEFAULT_POLICY.confirmationMode,
  minimumLeadMinutes: salon.publicBooking?.minimumLeadMinutes ?? DEFAULT_POLICY.minimumLeadMinutes,
  bookingHorizonDays: salon.publicBooking?.bookingHorizonDays ?? DEFAULT_POLICY.bookingHorizonDays,
  showPhone: salon.publicBooking?.showPhone === true,
  cancellationInstructions: salon.publicBooking?.cancellationInstructions ?? "",
  reschedulingInstructions: salon.publicBooking?.reschedulingInstructions ?? "",
});

function hasValidOpeningHours(salon) {
  const hours = Object.values(salon.workingHours?.toObject?.() || salon.workingHours || {}).filter(Boolean);
  return hours.length > 0 && hours.every((value) => {
    if (typeof value !== "string") return false;
    const parts = value.split("-").map(timeToMinutes);
    return parts.length === 2 && parts[1] > parts[0];
  });
}

function settingsResponse(salon, deploymentReady) {
  const settings = settingsFor(salon);
  const origin = deploymentReady && settings.enabled && slug.safeParse(settings.slug).success ? bookingOrigin() : null;
  return {
    success: true, settings, deploymentReady,
    readiness: { profileComplete: salon.isProfileComplete === true, openingHoursValid: hasValidOpeningHours(salon) },
    bookingUrl: origin ? new URL(`/book/${settings.slug}`, origin).href : null,
  };
}

async function auditCalendar(salon, session) {
  if (!hasValidOpeningHours(salon)) throw new ReservationError("Set valid salon opening hours before enabling booking.", 409);
  const now = await databaseNow(salon._id, session);
  const { start } = getNepalDateRange(now);
  const rows = await Appointment.find({
    salon: salon._id, status: { $in: ["pending", "confirmed"] }, $expr: effectiveCapacity(),
    appointmentDate: { $gte: new Date(start.getTime() - 86_400_000) },
  }).select("staff service appointmentDate startTime duration status bookingSource pendingExpiresAt").limit(1001).session(session).lean();
  if (rows.length > 1000) throw new ReservationError("The future calendar exceeds the enablement audit limit.", 409);
  const staff = await Staff.find({ salon: salon._id, status: "active" }).select("schedule assignedServices").session(session).lean();
  const byId = new Map(staff.map((person) => [String(person._id), person]));
  const days = new Map();
  for (const row of rows) {
    const day = formatDateInNepal(row.appointmentDate);
    const begins = getAppointmentStart(row.appointmentDate, row.startTime);
    if (day < formatDateInNepal(now) || (Number.isFinite(begins) && begins + row.duration * 60_000 <= now.getTime())) continue;
    const person = byId.get(String(row.staff));
    if (!person || !person.assignedServices.some((id) => String(id) === String(row.service))
      || !Number.isInteger(row.duration) || !validateSalonSchedule(salon, row.appointmentDate, row.startTime, row.duration).valid
      || !validateStaffSchedule(person, row.appointmentDate, row.startTime, row.duration).valid
      || (hasPublicHold(row) && !validDeadline(row.pendingExpiresAt))) {
      throw new ReservationError("Resolve invalid or unassigned future appointments before enabling booking.", 409);
    }
    const key = `${row.staff}:${day}`;
    const intervals = days.get(key) || [];
    intervals.push([begins, begins + row.duration * 60_000]);
    days.set(key, intervals);
  }
  for (const intervals of days.values()) {
    intervals.sort((left, right) => left[0] - right[0]);
    if (intervals.some(([begins], index) => index > 0 && begins < intervals[index - 1][1])) {
      throw new ReservationError("Resolve overlapping future appointments before enabling booking.", 409);
    }
  }
}

async function read(req, res) {
  try {
    const salon = await Salon.findOne({ owner: req.userId }).select("publicBooking isProfileComplete workingHours");
    if (!salon) return res.status(404).json({ success: false, message: "Salon not found." });
    return res.json(settingsResponse(salon, await bookingIsReady()));
  } catch {
    return res.status(503).json({ success: false, message: "Booking settings unavailable." });
  }
}

async function update(req, res) {
  try {
    const salon = await Salon.findOne({ owner: req.userId }).select("_id");
    if (!salon) throw new ReservationError("Salon not found.", 404);
    const ready = await bookingIsReady({ recheck: req.body.enabled === true });
    const editingBookingRules = Object.keys(req.body).some((field) =>
      field !== "cancellationInstructions" && field !== "reschedulingInstructions");
    const response = await inSalonTransaction({ salonId: salon._id, ownerId: req.userId }, async (current, session) => {
      const saved = settingsFor(current);
      const next = { ...saved, ...req.body };
      if (saved.slug && next.slug !== saved.slug) throw new ReservationError("A published booking slug is permanent.", 409);
      if (next.confirmationMode === "approval" && next.minimumLeadMinutes < 30) {
        throw new ReservationError("Approval mode requires at least 30 minutes of lead time.");
      }
      if (next.enabled && editingBookingRules) {
        if (!ready) throw new ReservationError("Public booking cannot be enabled until the deployment checks pass. Contact support if this persists.", 409);
        if (!current.isProfileComplete) throw new ReservationError("Complete your business profile before enabling public booking.", 409);
        if (!slug.safeParse(next.slug).success) throw new ReservationError("Set a valid booking link name before enabling public booking.", 409);
      }
      if (!ready && next.slug !== saved.slug) throw new ReservationError("Slug registration requires verified booking indexes.", 409);
      if (next.enabled && editingBookingRules) await auditCalendar(current, session);
      if (!next.slug) delete next.slug;
      current.publicBooking = next;
      await current.save({ session });
      return settingsResponse(current, ready);
    });
    return res.json(response);
  } catch (error) {
    if (error instanceof ReservationError) return res.status(error.statusCode).json({ success: false, message: error.message });
    if (error.code === 11000) return res.status(409).json({ success: false, message: "This booking slug is already in use." });
    return res.status(503).json({ success: false, message: "Booking settings unavailable." });
  }
}

module.exports = { read, update, auditCalendar };
