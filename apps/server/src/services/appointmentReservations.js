const mongoose = require("mongoose");
const { randomUUID } = require("node:crypto");
const Appointment = require("../models/Appointment");
const Salon = require("../models/Salon");
const SalonCustomer = require("../models/SalonCustomer");
const Service = require("../models/Service");
const Staff = require("../models/Staff");
const User = require("../models/User");
const inAppNotifications = require("./inAppNotifications");
const {
  getWeekday, timeToMinutes, MANDATORY_LUNCH_BREAK, SLOT_INTERVAL_MINUTES, NEPAL_UTC_OFFSET_MS, parseCalendarDay, formatDateInNepal, getNepalDateRange,
  getAppointmentStart, validateSalonSchedule, validateStaffSchedule, isOfferedStart, hasTimeConflict, getAvailableSlots,
} = require("./appointmentScheduling");

const { nepalPhoneKeys } = require("./nepalPhone");
const {
  HOLD_MS, validBookingPolicy, hasPublicHold, validDeadline, effectiveCapacity, deadlineCondition, withinBookingWindow,
  quoteVersion, makeBookingReference, bookingReceipt,
} = require("./publicBookingPolicy");

const RESERVING_STATUSES = ["pending", "confirmed"];
const TRANSITIONS = {
  pending: ["confirmed", "cancelled"],
  confirmed: ["cancelled", "completed", "noShow"],
};

class ReservationError extends Error {
  constructor(message, statusCode = 400, code) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function reservationDay(value) {
  const day = value instanceof Date && Number.isFinite(value.getTime())
    ? parseCalendarDay(formatDateInNepal(value))
    : parseCalendarDay(value);
  if (!day) throw new ReservationError("Invalid appointment date.");
  return day;
}

async function inSalonTransaction({ salonId, ownerId }, reserve) {
  let session;
  try {
    session = await mongoose.startSession();
    return await session.withTransaction(async () => {
      const salon = await Salon.findOneAndUpdate(
        { _id: salonId, ...(ownerId !== undefined && { owner: ownerId }) },
        { $inc: { schedulingRevision: 1 } },
        { session, returnDocument: "after", timestamps: false },
      );
      if (!salon) throw new ReservationError("Salon not found.", 404);
      return reserve(salon, session);
    }, { readPreference: "primary", readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
  } catch (error) {
    if ([20, 50, 112, 251, 263].includes(error.code)
      || error.hasErrorLabel?.("TransientTransactionError")
      || error.hasErrorLabel?.("UnknownTransactionCommitResult")
      || ["MongoNetworkError", "MongoNetworkTimeoutError", "MongoServerSelectionError", "MongoOperationTimeoutError"].includes(error.name)) {
      throw new ReservationError("Appointment changes are temporarily unavailable. Check the appointment list before retrying.", 503);
    }
    throw error;
  } finally {
    if (session) await session.endSession();
  }
}

const availableServiceFilter = (salonId, serviceId) => ({
  _id: serviceId, salon: salonId, isAvailable: true, isArchived: { $ne: true },
});
const eligibleStaffFilter = (salonId, serviceId) => ({
  salon: salonId, status: "active", assignedServices: serviceId,
});
const reserveService = (salonId, serviceId, session) => Service.findOneAndUpdate(
  availableServiceFilter(salonId, serviceId),
  { $inc: { __v: 1 } },
  { session, returnDocument: "after", timestamps: false },
);

async function eligibleStaff({ salon, serviceId, staffId, session }) {
  const filter = eligibleStaffFilter(salon._id, serviceId);
  const specific = staffId != null && staffId !== "any";
  const query = (specific ? Staff.findOne({ ...filter, _id: staffId }) : Staff.find(filter)).select("_id name schedule");
  if (session) query.session(session);
  const result = await query.lean();
  if (specific && !result) throw new ReservationError("Staff member is not active or is not assigned to this service.", 404);
  return specific ? [result] : result;
}

async function dayReservations({ salon, date, candidates, excludeId, session }) {
  const { start, end } = getNepalDateRange(date);
  const staffIds = candidates.map((candidate) => candidate._id);
  // The widened lower bound includes legacy timestamps from the preceding UTC evening.
  const query = Appointment.find({
    salon: salon._id,
    $or: [{ staff: { $in: staffIds } }, { staff: null }],
    appointmentDate: { $gte: new Date(start.getTime() - NEPAL_UTC_OFFSET_MS), $lt: end },
    status: { $in: RESERVING_STATUSES },
    $expr: effectiveCapacity(),
    ...(excludeId != null && { _id: { $ne: excludeId } }),
  }).select("staff appointmentDate startTime duration status customerRequest");
  if (session) query.session(session);
  const byEmployee = new Map(staffIds.map((id) => [String(id), []]));
  const unassigned = [];
  const day = formatDateInNepal(date);
  for (const row of await query.lean()) {
    if (formatDateInNepal(row.appointmentDate) !== day) continue;
    // An unassigned request takes no capacity away from any stylist.
    if (row.staff == null && row.customerRequest && row.status === "pending") continue;
    if (row.staff == null) unassigned.push(row);
    else byEmployee.get(String(row.staff))?.push(row);
  }
  return { byEmployee, unassigned };
}

async function listServiceStaff(serviceId) {
  const service = await Service.findOne({ _id: serviceId, isAvailable: true, isArchived: { $ne: true } }).select("salon").lean();
  if (!service) throw new ReservationError("Service not found or unavailable.", 404);
  const staff = await Staff.find(eligibleStaffFilter(service.salon, serviceId)).select("_id name position").lean();
  return staff.map(({ _id, name, position }) => ({ _id, name, position }));
}

function customerSchedule(staff, date) {
  const weekday = getWeekday(date);
  const day = staff.schedule?.[weekday];
  // A new Staff record has seven enabled:false defaults without isWorking.
  const days = Object.values(staff.schedule || {});
  const defaults = days.length === 7 && days.every(d => d?.enabled === false && d.isWorking == null
    && d.startTime === "09:00" && d.endTime === "17:00" && !d.breaks?.length);
  return { schedule: { [weekday]: {
    startTime: "09:00", endTime: "17:00", ...day,
    isWorking: defaults || (day?.isWorking ?? day?.enabled ?? true),
  } } };
}

function validateStart(salon, date, startTime, duration, now, customerBooking) {
  if (getAppointmentStart(date, startTime) <= now.getTime()) {
    throw new ReservationError("Appointment start time must be in the future.");
  }
  if (!Number.isInteger(duration) || duration < 1) throw new ReservationError("Invalid appointment duration.");
  if (customerBooking) {
    const start = timeToMinutes(startTime);
    const end = start + duration;
    if (start < timeToMinutes(MANDATORY_LUNCH_BREAK.endTime) && end > timeToMinutes(MANDATORY_LUNCH_BREAK.startTime)) {
      throw new ReservationError("Salon is on break from 1:00 PM to 2:00 PM. Please pick another time.");
    }
    if (!Number.isFinite(start) || start < 540 || end > 1020) {
      throw new ReservationError("Please choose a time that fits your full visit between 9:00 AM and 5:00 PM.");
    }
    return;
  }
  const hours = validateSalonSchedule(salon, date, startTime, duration);
  if (!hours.valid) throw new ReservationError(hours.message);
}

function compareWorkload(left, right) {
  if (left.minutes !== right.minutes) return left.minutes - right.minutes;
  const leftId = String(left.staff._id);
  const rightId = String(right.staff._id);
  return leftId < rightId ? -1 : Number(leftId > rightId);
}

async function assignStaff({ salon, serviceId, staffId, date, startTime, duration, session, excludeId, requestMode, customerBooking = Boolean(requestMode), enforceGrid = !customerBooking, reservationTime }) {
  validateStart(salon, date, startTime, duration, reservationTime || new Date(), customerBooking);
  const candidates = await eligibleStaff({ salon, serviceId, staffId: customerBooking ? undefined : staffId, session });
  if (!candidates.length && requestMode) return { staff: null };
  if (!candidates.length) throw new ReservationError("No active staff are assigned to this service yet.", 409);
  const { byEmployee, unassigned } = await dayReservations({ salon, date, candidates, excludeId, session });
  const blocked = hasTimeConflict(unassigned, startTime, duration);
  if (blocked && !requestMode) {
    throw new ReservationError("An unassigned appointment already reserves this time. Assign or reschedule it first.", 409);
  }

  const specific = staffId != null && staffId !== "any";
  const preferred = customerBooking && specific
    ? candidates.find(person => String(person._id) === String(staffId).toLowerCase()) : null;
  if (customerBooking && specific && !preferred) {
    if (requestMode === "reply") return { staff: null };
    throw new ReservationError("This staff member is not active or is not assigned to this service.", 404);
  }
  const eligible = [];
  for (const staff of candidates) {
    const schedule = validateStaffSchedule(customerBooking ? customerSchedule(staff, date) : staff, date, startTime, duration);
    if (!schedule.valid) {
      if (specific && !customerBooking) throw new ReservationError(schedule.message);
      continue;
    }
    if (enforceGrid && !isOfferedStart(salon, staff, date, startTime)) {
      if (specific) throw new ReservationError("Select one of the available start times.");
      continue;
    }
    const reserved = byEmployee.get(String(staff._id));
    if (blocked || hasTimeConflict(reserved, startTime, duration)) continue;
    eligible.push({ staff, minutes: reserved.reduce((minutes, item) => minutes + Number(item.duration), 0) });
  }
  if (preferred && requestMode === "create" && hasTimeConflict(byEmployee.get(String(preferred._id)).filter(row => row.status === "confirmed"), startTime, duration)) {
    const error = new ReservationError(
      `${preferred.name} is already busy at this time. You can pick Any available staff or choose another time.`,
      409, "STAFF_UNAVAILABLE",
    );
    error.alternatives = eligible.map(({ staff: { _id, name } }) => ({ _id, name }));
    throw error;
  }
  const preferredUnavailable = preferred && !eligible.some(item => item.staff === preferred);
  if (requestMode && (!eligible.length || preferredUnavailable)) {
    return { staff: null, preferredStaff: preferred?._id };
  }
  if (preferredUnavailable) {
    throw new ReservationError("This staff member is busy or off. Please pick another person or time.");
  }
  if (!eligible.length) throw new ReservationError("Everyone is busy or off at this time. Please choose another time.", 409);
  eligible.sort(compareWorkload);

  // Schedule and assignment edits also write this document and therefore conflict with a stale transaction.
  const staff = await Staff.findOneAndUpdate(
    { ...eligibleStaffFilter(salon._id, serviceId), _id: preferred?._id ?? eligible[0].staff._id },
    { $inc: { __v: 1 } },
    { session, returnDocument: "after", timestamps: false },
  );
  if (!staff) throw new ReservationError("The selected employee is no longer eligible.", 409);
  if (!reservationTime && getAppointmentStart(date, startTime) <= Date.now()) {
    throw new ReservationError("Appointment start time must be in the future.");
  }
  return { staff, preferredStaff: preferred?._id };
}

async function getReservationAvailability({ salon, serviceId, staffId, date, appointmentId, now = new Date(), policy }) {
  if (!policy && date < formatDateInNepal(now)) throw new ReservationError("Availability cannot be checked for a past date.");
  const day = reservationDay(date);
  let existing;
  if (appointmentId) {
    existing = await Appointment.findOne({ _id: appointmentId, salon: salon._id }).select("service duration").lean();
    if (!existing || String(existing.service) !== serviceId.toLowerCase()) {
      throw new ReservationError("Appointment not found for this salon and service.", 404);
    }
  }
  const service = await Service.findOne(availableServiceFilter(salon._id, serviceId)).select("duration price").lean();
  if (!service) throw new ReservationError("Service not found or unavailable.", 404);
  const duration = existing ? existing.duration : service.duration;
  if (!Number.isInteger(duration) || duration < 1) throw new ReservationError("Invalid appointment duration.");
  const candidates = await eligibleStaff({ salon, serviceId, staffId });
  const details = { serviceDuration: duration, intervalMinutes: SLOT_INTERVAL_MINUTES, date, ...(policy && { quoteVersion: quoteVersion(service) }) };
  if (!candidates.length) return { ...details, slots: [] };
  const { byEmployee, unassigned } = await dayReservations({ salon, date: day, candidates, excludeId: appointmentId });
  const slots = new Set();
  for (const staff of candidates) {
    const appointments = [...byEmployee.get(String(staff._id)), ...unassigned];
    for (const slot of getAvailableSlots({ salon, staff, date: day, duration, appointments, now })) {
      if (!policy || withinBookingWindow(policy, day, slot, now)) slots.add(slot);
    }
  }
  return { ...details, slots: [...slots].sort() };
}

async function databaseNow(salonId, session) {
  const query = Salon.aggregate([{ $match: { _id: salonId } }, { $project: { _id: 0, now: "$$NOW" } }]);
  if (session) query.session(session);
  else query.read("primary");
  const [row] = await query;
  if (!(row?.now instanceof Date)) throw new ReservationError("Booking time is unavailable.", 503);
  return row.now;
}

function findSubmission(salonId, digest, session) {
  const read = Appointment.findOne({ salon: salonId, idempotencyDigest: digest })
    .select("+requestFingerprint +publicReference +receiptSnapshot");
  return session ? read.session(session).lean() : read.read("primary").readConcern("majority").lean();
}

async function replaySubmission(appointment, submission, salonId, session) {
  if (appointment.requestFingerprint !== submission.fingerprint) {
    throw new ReservationError("This key was already used for a different booking.", 409, "KEY_REUSED");
  }
  return { receipt: bookingReceipt(appointment, await databaseNow(salonId, session)), replayed: true };
}

async function guestFields(salon, submission, session) {
  const { contact } = submission;
  const { keys } = nepalPhoneKeys(contact.phone);
  const match = await SalonCustomer.exists({ salon: salon._id, phoneKey: { $in: keys } }).session(session);
  const [newContact] = match ? [] : await SalonCustomer.create([{
    salon: salon._id, name: contact.name, phone: contact.phone, phoneKey: keys[0],
  }], { session });
  return {
    bookingSource: "public", guestContact: contact, needsContactReview: Boolean(match),
    ...(newContact && { customerContact: newContact._id }),
    idempotencyDigest: submission.digest, requestFingerprint: submission.fingerprint,
    publicReference: makeBookingReference(),
  };
}

async function createReservation({ salonId, ownerId, customerId, contactId, serviceId, staffId, appointmentDate, startTime, notes, publicSubmission }) {
  const date = reservationDay(appointmentDate);
  try {
    return await inSalonTransaction({ salonId, ownerId }, async (salon, session) => {
      if (publicSubmission) {
        if (salon.publicBooking?.slug !== publicSubmission.slug) throw new ReservationError("Booking page not found.", 404);
        const prior = await findSubmission(salon._id, publicSubmission.digest, session);
        if (prior) return replaySubmission(prior, publicSubmission, salon._id, session);
        if (!salon.isProfileComplete || !salon.publicBooking.enabled || !validBookingPolicy(salon.publicBooking)) {
          throw new ReservationError("Booking page not found.", 404);
        }
      }
      let accountId = customerId;
      if (contactId) {
        const contact = await SalonCustomer.findOneAndUpdate(
          { _id: contactId, salon: salon._id, status: "active" },
          { $inc: { __v: 1 } }, { session, timestamps: false },
        ).select("user").lean();
        if (!contact) throw new ReservationError("Active customer not found in this salon.", 404);
        if (!accountId && contact.user && await User.exists({ _id: contact.user, role: "customer" }).session(session)) {
          accountId = contact.user;
        }
      }
      const service = await reserveService(salon._id, serviceId, session);
      if (!service) throw publicSubmission
        ? new ReservationError("The service is no longer available.", 409, "BOOKING_CHANGED")
        : new ReservationError("Service not found or unavailable.", 404);
      const customerRequest = !ownerId && !publicSubmission;
      let selectedStaff, preferredStaff;
      let reservationTime;
      let publicFields = {};
      if (publicSubmission) {
        if (quoteVersion(service) !== publicSubmission.quoteVersion) {
          throw new ReservationError("The service price or duration changed.", 409, "BOOKING_CHANGED");
        }
        reservationTime = await databaseNow(salon._id, session);
        if (!withinBookingWindow(salon.publicBooking, date, startTime, reservationTime)) {
          throw new ReservationError("Time is outside the booking window.", 409, "SLOT_UNAVAILABLE");
        }
      }
      try {
        ({ staff: selectedStaff, preferredStaff } = await assignStaff({
          salon, serviceId, staffId, date, startTime, duration: service.duration, session, reservationTime,
          requestMode: customerRequest ? "create" : undefined,
        }));
      } catch (error) {
        if (publicSubmission && error instanceof ReservationError && error.statusCode < 500) {
          throw new ReservationError("That time is no longer available.", 409, "SLOT_UNAVAILABLE");
        }
        throw error;
      }
      if (publicSubmission) {
        publicFields = await guestFields(salon, publicSubmission, session);
        const reservedAt = await databaseNow(salon._id, session);
        if (!withinBookingWindow(salon.publicBooking, date, startTime, reservedAt)) {
          throw new ReservationError("Time is outside the booking window.", 409, "SLOT_UNAVAILABLE");
        }
        const approval = salon.publicBooking.confirmationMode === "approval";
        Object.assign(publicFields, {
          reservedAt, status: approval ? "pending" : "confirmed",
          ...(approval && { pendingExpiresAt: new Date(reservedAt.getTime() + HOLD_MS) }),
          receiptSnapshot: {
            salonName: salon.salonName, serviceName: service.name, employeeName: selectedStaff.name,
            date: formatDateInNepal(date), startTime, price: service.price, duration: service.duration,
          },
        });
      }
      const [appointment] = await Appointment.create([{
        salon: salon._id,
        ...(accountId && { customer: accountId }),
        ...(contactId && { customerContact: contactId }),
        service: service._id,
        staff: selectedStaff?._id ?? null,
        ...(customerRequest && { customerRequest: true, status: "pending",
          ...(preferredStaff && { preferredStaff }) }),
        appointmentDate: date,
        startTime,
        price: service.price,
        duration: service.duration,
        notes: notes || "",
        ...publicFields,
        statusHistory: [{
          from: null, to: publicFields.status || "pending", at: publicFields.reservedAt || new Date(),
          actor: publicSubmission ? "public" : ownerId ? "owner" : "customer",
        }],
      }], { session });
      await inAppNotifications.deliverAppointment({
        salon: salon._id, ownerId: salon.owner, staffId: selectedStaff?._id, actorUser: ownerId || null,
        appointment: appointment._id, type: "APPOINTMENT_BOOKING", title: "New appointment booking",
        message: `A new booking for ${formatDateInNepal(date)} at ${startTime} is ${appointment.status}.`,
        dedupeKey: `appointment:${appointment._id}:booking-created`,
      }, session);
      return publicSubmission ? { receipt: bookingReceipt(appointment, publicFields.reservedAt), replayed: false } : appointment;
    });
  } catch (error) {
    if (publicSubmission && (error.code === 11000 || error.statusCode === 503)) {
      const prior = await findSubmission(salonId, publicSubmission.digest);
      if (prior) return replaySubmission(prior, publicSubmission, salonId);
      throw new ReservationError("Booking outcome could not be verified. Retry the same request.", 503, "RETRY_SAME_REQUEST");
    }
    throw error;
  }
}

async function changeReservation({ salonId, ownerId, staffId, actorUserId, actorRole = "owner", appointmentId, changes, includeTransition = false }) {
  if (!["owner", "staff"].includes(actorRole) || (actorRole === "staff" && !staffId)) {
    throw new ReservationError("You are not allowed to update this appointment.", 403);
  }
  const rescheduleEventId = randomUUID();
  return inSalonTransaction({ salonId, ownerId }, async (salon, session) => {
    const appointment = await Appointment.findOne({
      _id: appointmentId, salon: salon._id, ...(actorRole === "staff" && { staff: staffId }),
    }).select("+statusHistory +guestContact").session(session);
    if (!appointment) throw new ReservationError(actorRole === "staff" ? "You can only update appointments assigned to you." : "Appointment not found.", actorRole === "staff" ? 403 : 404);
    const original = { staff: appointment.staff, date: appointment.appointmentDate, startTime: appointment.startTime, status: appointment.status };

    const { staff, appointmentDate, startTime, status = appointment.status, notes } = changes;
    const currentDay = reservationDay(appointment.appointmentDate);
    const nextDay = appointmentDate === undefined ? currentDay : reservationDay(appointmentDate);
    const nextTime = startTime ?? appointment.startTime;
    const staffChanged = staff !== undefined && String(staff).toLowerCase() !== String(appointment.staff ?? null);
    const dayChanged = nextDay.getTime() !== currentDay.getTime();
    const rescheduling = staffChanged || dayChanged || nextTime !== appointment.startTime;
    const transitioning = status !== appointment.status;
    const statusEvent = transitioning ? { from: original.status, to: status, at: new Date(), actor: actorRole } : null;
    const notifySaved = async (saved) => {
      const scheduleChanged = dayChanged || saved.startTime !== original.startTime || String(saved.staff) !== String(original.staff);
      const event = status === "cancelled" && transitioning ? "cancelled"
        : status === "confirmed" && transitioning ? "confirmed"
          : scheduleChanged ? "rescheduled"
            : status === "completed" && transitioning ? "completed" : null;
      if (!event) return saved;
      const type = {
        cancelled: "APPOINTMENT_CANCELLED", rescheduled: "APPOINTMENT_RESCHEDULED", confirmed: "APPOINTMENT_CONFIRMED", completed: "APPOINTMENT_COMPLETED",
      }[event];
      const dateKey = formatDateInNepal(saved.appointmentDate);
      let customerId = saved.customer;
      if (!customerId && saved.customerContact) {
        let contactQuery = SalonCustomer.findOne({ _id: saved.customerContact, salon: salon._id, status: "active" }).select("user");
        if (session) contactQuery = contactQuery.session(session);
        customerId = (await contactQuery.lean())?.user || null;
      }
      await inAppNotifications.deliverAppointment({
        salon: salon._id, ownerId: salon.owner, customerId: ["cancelled", "confirmed", "completed"].includes(event) ? customerId : null,
        staffIds: event === "rescheduled" ? [original.staff, saved.staff] : [saved.staff], actorUser: ownerId || actorUserId || null,
        appointment: saved._id, type,
        title: { cancelled: "Appointment cancelled", rescheduled: "Appointment rescheduled", confirmed: "Appointment confirmed", completed: "Appointment completed" }[event],
        message: event === "cancelled" ? `The appointment for ${dateKey} at ${saved.startTime} was cancelled.`
          : event === "rescheduled" ? `The appointment is now scheduled for ${dateKey} at ${saved.startTime}.`
            : event === "completed" ? `Your appointment for ${dateKey} at ${saved.startTime} is complete.`
              : `The appointment for ${dateKey} at ${saved.startTime} was confirmed.`,
        dedupeKey: event === "rescheduled"
          ? `appointment:${saved._id}:${event}:${rescheduleEventId}`
          : `appointment:${saved._id}:${event}:${dateKey}:${saved.startTime}:${String(saved.staff || "unassigned")}`,
      }, session);
      return includeTransition ? { appointment: saved, previousStatus: original.status, statusChanged: transitioning } : saved;
    };

    if (!TRANSITIONS[appointment.status] || (transitioning && !TRANSITIONS[appointment.status].includes(status))) {
      throw new ReservationError("This appointment status change is not allowed.", 409);
    }
    if (appointment.suggestion && transitioning && status === "confirmed") {
      throw new ReservationError("Please wait for the customer to reply to your suggestion.", 409);
    }
    if (rescheduling && !RESERVING_STATUSES.includes(status)) {
      throw new ReservationError("Closing an appointment cannot change its scheduled time or employee.", 409);
    }

    if (transitioning && ["completed", "noShow"].includes(status)) {
      const start = getAppointmentStart(currentDay, appointment.startTime);
      const earliest = status === "completed" ? start + appointment.duration * 60_000 : start;
      if (!Number.isFinite(earliest) || (status === "completed" && !(appointment.duration > 0)) || Date.now() < earliest) {
        throw new ReservationError(status === "completed"
          ? "An appointment can only be completed after its scheduled end."
          : "An appointment can only be marked no-show after its scheduled start.", 409);
      }
    }
    const publicHold = hasPublicHold(appointment);
    if (publicHold && status !== "cancelled") {
      if (!validDeadline(appointment.pendingExpiresAt)) throw new ReservationError("The booking deadline requires repair.", 409, "HOLD_INVALID");
      if (appointment.pendingExpiresAt <= await databaseNow(salon._id, session)) {
        throw new ReservationError("The booking hold expired.", 409, "HOLD_EXPIRED");
      }
    }
    let receiptChanges = {};
    if (rescheduling || (transitioning && status === "confirmed")) {
      const confirmingRequest = appointment.customerRequest && transitioning && status === "confirmed" && !dayChanged && nextTime === appointment.startTime;
      const staffId = staff === undefined ? (appointment.staff ?? (confirmingRequest ? "any" : null)) : staff;
      if (staffId == null) throw new ReservationError("Select an eligible employee for this appointment.");
      if (rescheduling && !await reserveService(salon._id, appointment.service, session)) {
        throw new ReservationError("The service is unavailable or archived.", 409);
      }
      const { staff: selectedStaff } = await assignStaff({
        salon, serviceId: appointment.service, staffId, date: nextDay, startTime: nextTime,
        // Confirm the original customer slot under the same rules used to reserve it.
        customerBooking: confirmingRequest || !rescheduling && appointment.statusHistory?.length === 1
          && appointment.statusHistory[0].actor === "customer",
        duration: appointment.duration, session, excludeId: appointment._id, enforceGrid: rescheduling && !confirmingRequest,
      });
      appointment.staff = selectedStaff._id;
      if (publicHold && getAppointmentStart(nextDay, nextTime) < appointment.pendingExpiresAt?.getTime()) {
        throw new ReservationError("The proposed start precedes the pending deadline.", 409);
      }
      if (dayChanged) appointment.appointmentDate = nextDay;
      if (nextTime !== appointment.startTime) appointment.startTime = nextTime;
      if (rescheduling && appointment.bookingSource === "public") {
        receiptChanges = {
          "receiptSnapshot.date": formatDateInNepal(nextDay),
          "receiptSnapshot.startTime": nextTime,
          "receiptSnapshot.employeeName": selectedStaff.name,
        };
      }
    }
    if (publicHold && transitioning) {
      const condition = status === "confirmed" || validDeadline(appointment.pendingExpiresAt)
        ? { $expr: deadlineCondition("$gt") } : {};
      const saved = await Appointment.findOneAndUpdate({
        _id: appointment._id, salon: salon._id, bookingSource: "public", status: "pending", ...condition,
      }, {
        $set: {
          status, staff: appointment.staff, appointmentDate: appointment.appointmentDate, startTime: appointment.startTime,
          ...receiptChanges, ...(notes !== undefined && { notes }), "bookingDecision.by": ownerId || actorUserId,
          "bookingDecision.reason": `${actorRole}_${status === "confirmed" ? "confirmed" : "rejected"}`,
        },
        $currentDate: { "bookingDecision.at": true },
        $push: { statusHistory: statusEvent },
      }, { returnDocument: "after", runValidators: true, session }).select("+statusHistory +guestContact");
      if (!saved) throw new ReservationError("The booking hold expired.", 409, "HOLD_EXPIRED");
      return notifySaved(saved);
    }
    if (publicHold) {
      const saved = await Appointment.findOneAndUpdate({
        _id: appointment._id, salon: salon._id, bookingSource: "public", status: "pending", $expr: deadlineCondition("$gt"),
      }, { $set: { staff: appointment.staff, appointmentDate: appointment.appointmentDate, startTime: appointment.startTime,
        ...receiptChanges, ...(notes !== undefined && { notes }) } },
      { returnDocument: "after", runValidators: true, session }).select("+statusHistory +guestContact");
      if (!saved) throw new ReservationError("The booking hold expired.", 409, "HOLD_EXPIRED");
      return notifySaved(saved);
    }
    if (appointment.bookingSource === "public") {
      const saved = await Appointment.findOneAndUpdate(
        { _id: appointment._id, salon: salon._id, bookingSource: "public", status: appointment.status },
        {
          $set: { status, staff: appointment.staff, appointmentDate: appointment.appointmentDate, startTime: appointment.startTime,
            ...receiptChanges, ...(notes !== undefined && { notes }) },
          ...(statusEvent && { $push: { statusHistory: statusEvent } }),
        }, { returnDocument: "after", runValidators: true, session },
      ).select("+statusHistory +guestContact");
      if (!saved) throw new ReservationError("The appointment changed. Refresh and try again.", 409);
      return notifySaved(saved);
    }
    if (transitioning || rescheduling) appointment.suggestion = undefined;
    if (statusEvent) {
      appointment.status = status;
      appointment.statusHistory ??= [];
      appointment.statusHistory.push(statusEvent);
    }
    if (notes !== undefined) appointment.notes = notes;
    await appointment.save({ session });
    // The saved in-memory document is still salon-scoped by the transaction lookup above.
    return notifySaved(appointment);
  });
}

// A proposal leaves the original visit intact until the customer replies.
// Serialize replies with confirmations and reject clicks on replaced offers.
async function updateProposal({ salonId, ownerId, staffId, customerId, appointmentId, input }) {
  return inSalonTransaction({ salonId, ownerId }, async (salon, session) => {
    const visit = await Appointment.findOne({
      _id: appointmentId, salon: salon._id, status: "pending",
      ...(staffId && { staff: staffId }), ...(customerId && { customer: customerId }),
    }).select("+statusHistory").session(session);
    if (!visit || !visit.customer || visit.bookingSource === "public" || visit.status !== "pending") {
      throw new ReservationError("This request is no longer available.", 404);
    }
    const offer = visit.suggestion;
    if (customerId && (!offer || offer.token !== input.token)) {
      throw new ReservationError("The salon changed this time. Refresh your bookings.", 409);
    }
    const accepting = customerId && input.action === "accept";
    const { date, startTime } = accepting ? offer : input;
    const day = reservationDay(date);
    validateStart(salon, day, startTime, visit.duration, new Date(), true);
    const hour = Number(startTime.slice(0, 2));
    const label = `${date} at ${hour % 12 || 12}:${startTime.slice(3)} ${hour < 12 ? "AM" : "PM"}`;
    const token = randomUUID();
    const previousStaff = visit.staff;
    let message;
    if (!customerId) {
      visit.suggestion = { token, date, startTime, note: input.note };
      message = `Salon suggested a new time: ${label}`;
    } else {
      if (!await reserveService(salon._id, visit.service, session)) {
        throw new ReservationError("This service is no longer available.", 409);
      }
      const { staff: assigned } = await assignStaff({
        salon, serviceId: visit.service, staffId: visit.preferredStaff ?? (accepting ? visit.staff : null) ?? "any",
        date: day, startTime, duration: visit.duration, session, excludeId: visit._id,
        requestMode: "reply",
      });
      visit.staff = assigned?._id ?? null;
      visit.appointmentDate = day;
      visit.startTime = startTime;
      visit.customerRequest = true;
      visit.suggestion = undefined;
      if (accepting && assigned) {
        visit.status = "confirmed";
        visit.statusHistory ??= [];
        visit.statusHistory.push({ from: "pending", to: "confirmed", actor: "customer", at: new Date() });
      }
      message = `Customer ${accepting ? "accepted" : "requested"} ${label}.`;
    }
    await visit.save({ session });
    const confirmed = visit.status === "confirmed";
    await inAppNotifications.deliverAppointment({
      salon: salon._id, appointment: visit._id, ownerId: customerId ? salon.owner : null,
      staffIds: customerId ? [previousStaff, visit.staff] : [],
      customerId: !customerId || confirmed ? visit.customer : null,
      type: confirmed ? "APPOINTMENT_CONFIRMED" : "APPOINTMENT_RESCHEDULED",
      title: confirmed ? "Appointment confirmed" : customerId ? "Customer replied" : "New time suggested",
      message: confirmed ? `Appointment confirmed for ${label}.` : message,
      dedupeKey: `appointment:${visit._id}:proposal:${token}`,
    }, session);
    return { visit, salonName: salon.salonName };
  });
}

async function expireReservation(salonId, appointmentId) {
  return inSalonTransaction({ salonId }, async (salon, session) => Appointment.findOneAndUpdate({
    _id: appointmentId, salon: salon._id, bookingSource: "public", status: "pending", $expr: deadlineCondition("$lte"),
  }, {
    $set: { status: "expired", "bookingDecision.reason": "hold_expired" },
    $currentDate: { expiredAt: true, "bookingDecision.at": true },
    $push: { statusHistory: { from: "pending", to: "expired", at: await databaseNow(salon._id, session), actor: "system" } },
  }, { returnDocument: "after", session }));
}

module.exports = {
  ReservationError, createReservation, changeReservation, getReservationAvailability, expireReservation, inSalonTransaction,
  updateProposal, listServiceStaff, eligibleStaff, availableServiceFilter, databaseNow,
};
