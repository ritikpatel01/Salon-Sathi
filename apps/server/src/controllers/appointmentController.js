const Service = require("../models/Service");
const Staff = require("../models/Staff");
const Appointment = require("../models/Appointment");
const Salon = require("../models/Salon");
const User = require("../models/User");
const SalonCustomer = require("../models/SalonCustomer");
const emailService = require("../services/emailService");
const { deliver: deliverInAppNotification } = require("../services/inAppNotifications");
const { publishSalonEvent, publishOwnerEvent } = require("../services/eventBus");
const { listBookableCustomers } = require("../services/customerDirectory");
const { parseCalendarDay, formatDateInNepal, validateSalonSchedule, validateStaffSchedule, getAppointmentStart, timeToMinutes } = require("../services/appointmentScheduling");
const { effectiveBookingStatus, hasPublicHold, validDeadline } = require("../services/publicBookingPolicy");
const { updateProposal, listServiceStaff, ReservationError, createReservation, changeReservation, getReservationAvailability, databaseNow, inSalonTransaction } = require("../services/appointmentReservations");

const reservationFailure = (res, error, fallback) => {
  if (error instanceof ReservationError) {
    return res.status(error.statusCode).json({ success: false, message: error.message, ...(error.code && { code: error.code }), ...(error.alternatives && { alternatives: error.alternatives }) });
  }
  console.error(fallback);
  return res.status(500).json({ success: false, message: fallback });
};

const getSalonStaffCounts = async (req, res) => {
  const { serviceId } = req.params;
  if (!/^[a-f0-9]{24}$/i.test(serviceId)) return res.status(400).end();
  try {
    // Only expose team members for salons represented in the customer catalogue.
    const service = await Service.findOne({
      _id: serviceId, isAvailable: true, isArchived: { $ne: true },
    }).select("salon").lean();
    if (!service?.salon) return res.status(404).end();

    const members = await Staff.find({
      salon: service.salon, status: { $in: ["active", "inactive"] },
    }).select("_id name position status").sort({ name: 1, _id: 1 }).lean();
    const activeStaff = [];
    const inactiveStaff = [];
    for (const { _id, name, position, status } of members) {
      const member = { id: String(_id), name, ...(position && { position }) };
      if (status === "active") activeStaff.push(member);
      if (status === "inactive") inactiveStaff.push(member);
    }
    return res.json({
      activeCount: activeStaff.length, inactiveCount: inactiveStaff.length, activeStaff, inactiveStaff,
    });
  } catch {
    return res.status(500).end();
  }
};

const getServiceStaff = async (req, res) => {
  if (!/^[a-f0-9]{24}$/i.test(req.params.serviceId)) return res.status(400).json({ success: false, message: "Invalid service ID." });
  try {
    return res.json({ success: true, staff: await listServiceStaff(req.params.serviceId) });
  } catch (error) {
    return reservationFailure(res, error, "Unable to load staff.");
  }
};

// 1. Customer creates an appointment
const createAppointment = async (req, res) => {
  try {
    const customer = await User.findById(req.userId).select("role isActive");
    if (!customer || customer.role !== "customer" || !customer.isActive) {
      return res.status(403).json({ success: false, message: "Only active customers can book appointments." });
    }
    const appointment = await createReservation({
      salonId: req.body.salon,
      customerId: req.userId,
      serviceId: req.body.service,
      staffId: req.body.staffId ?? req.body.assignedStaff ?? req.body.staff,
      appointmentDate: req.body.appointmentDate,
      startTime: req.body.startTime,
      notes: req.body.notes,
    });
    void publishSalonEvent(appointment.salon, { type: "APPOINTMENT_UPDATED", payload: { appointmentId: String(appointment._id), status: appointment.status, change: "created" } });

    const customerAppointment = appointment.toObject ? appointment.toObject() : { ...appointment };
    for (const key of ["statusHistory", ...paymentKeys]) delete customerAppointment[key];
    return res.status(201).json({
      success: true,
      message: "Your request is sent! The salon will confirm it soon.",
      appointment: customerAppointment,
    });
  } catch (error) {
    return reservationFailure(res, error, "Unable to create appointment.");
  }
};

const createSalonAppointment = async (req, res) => {
  try {
    const salon = await Salon.findOne({ owner: req.userId });
    if (!salon) return res.status(404).json({ success: false, message: "Salon not found." });
    let customerId;
    let contactId = req.body.customerContact;
    if (!contactId) {
      const customer = await User.findOne({ _id: req.body.customer, role: "customer", isActive: true }).select("_id email");
      if (!customer) return res.status(404).json({ success: false, message: "Active customer not found." });
      const belongsToSalon = await Appointment.exists({ salon: salon._id, customer: customer._id });
      if (!belongsToSalon) return res.status(404).json({ success: false, message: "Customer has no appointment history with this salon." });
      const contact = await SalonCustomer.findOne({
        salon: salon._id,
        $or: [{ user: customer._id }, ...(customer.email ? [{ user: null, email: customer.email }] : [])],
      }).select("_id").lean();
      contactId = contact?._id;
      customerId = customer._id;
    }
    const appointment = await createReservation({
      salonId: salon._id,
      ownerId: req.userId,
      customerId,
      contactId,
      serviceId: req.body.service,
      staffId: req.body.staff,
      appointmentDate: req.body.appointmentDate,
      startTime: req.body.startTime,
      notes: req.body.notes,
    });
    void publishSalonEvent(appointment.salon, { type: "APPOINTMENT_UPDATED", payload: { appointmentId: String(appointment._id), status: appointment.status, change: "created" } });
    return res.status(201).json({ success: true, message: "Appointment created successfully.", appointment });
  } catch (error) {
    return reservationFailure(res, error, "Unable to create appointment.");
  }
};

const getAppointmentAvailability = async (req, res) => {
  try {
    const { serviceId, staffId, date, appointmentId } = req.query;
    const validId = (value) => typeof value === "string" && /^[0-9a-fA-F]{24}$/.test(value);
    if (!validId(serviceId) || (staffId !== "any" && !validId(staffId))
      || (appointmentId !== undefined && !validId(appointmentId))) {
      return res.status(400).json({ success: false, message: "Invalid service, staff, or appointment ID." });
    }
    if (!parseCalendarDay(date)) {
      return res.status(400).json({ success: false, message: "Use a valid appointment date in YYYY-MM-DD format." });
    }
    const salon = await Salon.findOne({ owner: req.userId });
    if (!salon) return res.status(404).json({ success: false, message: "Salon not found." });

    const availability = await getReservationAvailability({ salon, serviceId, staffId, date, appointmentId });
    return res.status(200).json({ success: true, ...availability });
  } catch (error) {
    return reservationFailure(res, error, "Unable to load appointment availability.");
  }
};

// 2. Customer views their own appointments
const getMyAppointments = async (req, res) => {
  try {
    const appointments = await Appointment.find({
      customer: req.userId,
    }).select("+statusHistory")
      .populate("salon", "salonName address")
      .populate("service", "name category")
      .populate("staff", "name position")
      .populate("preferredStaff", "name")
      .sort({ appointmentDate: -1 });

    return res.status(200).json({
      success: true,
      count: appointments.length,
      appointments: appointments.map((appointment) => {
        const value = appointment.toObject();
        value.rescheduleHistory = (value.statusHistory || []).filter((entry) => entry.change === "rescheduled").map((entry) => ({
          oldDate: entry.oldDate,
          oldStartTime: entry.oldStartTime,
          newDate: entry.newDate,
          newStartTime: entry.newStartTime,
          note: entry.note || "",
          at: entry.at,
        }));
        delete value.statusHistory;
        return value;
      }),
    });
  } catch {
    console.error("Get customer appointments error.");

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve appointments.",
    });
  }
};

const paymentKeys = ["paymentStatus", "paymentMethod", "amountPaid", "paidAt", "paymentNote"];
const paymentFields = paymentKeys.map(key => "+" + key).join(" ");

async function updatePayment(req, res) {
  if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return res.status(400).json({ message: "Invalid appointment ID." });
  try {
    const salon = await Salon.findOne({ owner: req.userId });
    const scope = { _id: req.params.id, salon: salon?._id };
    const current = salon && await Appointment.findOne(scope).select(paymentFields);
    if (!current) return res.status(404).json({ message: "Appointment not found." });
    if (!["confirmed", "completed"].includes(current.status)) {
      return res.status(409).json({ message: "Only confirmed or completed visits accept payments." });
    }
    const { paymentStatus, paymentMethod, amountPaid, paymentNote } = req.body;
    const paid = paymentStatus === "paid";
    const changes = {
      paymentStatus,
      paymentMethod: paid ? paymentMethod : null,
      amountPaid: paid ? amountPaid ?? current.price : null,
      paidAt: paid ? current.paidAt ?? new Date() : null,
      paymentNote: paymentNote ?? current.paymentNote ?? "",
    };
    const updated = await Appointment.findOneAndUpdate(
      { ...scope, status: current.status, price: current.price, updatedAt: current.updatedAt ?? null },
      { $set: changes }, { runValidators: true, returnDocument: "after" }
    ).select(paymentFields);
    if (!updated) return res.status(409).json({ message: "Appointment changed. Refresh and retry." });
    void publishOwnerEvent(salon._id, { type: "PAYMENT_UPDATED", payload: { appointmentId: String(updated._id), paymentStatus: updated.paymentStatus } });
    res.set("Cache-Control", "private, no-store");
    return res.json({ success: true, appointment: ownerAppointment(updated, new Date()) });
  } catch (error) {
    return reservationFailure(res, error, "Unable to update payment.");
  }
}

function ownerAppointment(appointment, now) {
  const source = appointment.toObject ? appointment.toObject() : appointment;
  const { guestContact, ...visible } = source;
  for (const key of ["idempotencyDigest", "requestFingerprint", "receiptSnapshot"]) delete visible[key];
  if (visible.bookingSource !== "public") return visible;
  return {
    ...visible, status: effectiveBookingStatus(visible, now),
    holdNeedsRepair: hasPublicHold(visible) && !validDeadline(visible.pendingExpiresAt),
    ...(guestContact && { guestName: guestContact.name, ...(visible.needsContactReview && {
      guestDetails: { name: guestContact.name, phone: guestContact.phone, email: guestContact.email },
    }) }),
  };
}

async function ownerAppointmentList(appointments, salonId) {
  const now = appointments.some((row) => row.bookingSource === "public" && row.status === "pending") ? await databaseNow(salonId) : new Date();
  return appointments.map((row) => ownerAppointment(row, now));
}

// 3. Salon owner views all appointments
const getSalonAppointments = async (req, res) => {
  try {
    const salon = await Salon.findOne({
      owner: req.userId,
    });

    if (!salon) {
      return res.status(404).json({
        success: false,
        message: "Salon not found.",
      });
    }

    const appointments = await Appointment.find({
      salon: salon._id,
    })
      .select("+publicReference +needsContactReview +guestContact +statusHistory " + paymentFields)
      .populate("customer", "name email")
      .populate({ path: "customerContact", match: { salon: salon._id }, select: "name email" })
      .populate("service", "name category")
      .populate("staff", "name position")
      .populate("preferredStaff", "name")
      .sort({ appointmentDate: 1, startTime: 1 });

    return res.status(200).json({
      success: true,
      count: appointments.length,
      appointments: await ownerAppointmentList(appointments, salon._id),
    });
  } catch {
    console.error("Get salon appointments error.");

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve appointments.",
    });
  }
};

const getSalonCustomers = async (req, res) => {
  try {
    const salon = await Salon.findOne({ owner: req.userId });
    if (!salon) return res.status(404).json({ success: false, message: "Salon not found." });
    const customers = await listBookableCustomers(salon._id);
    return res.status(200).json({ success: true, count: customers.length, customers });
  } catch {
    console.error("Get salon customers error.");
    return res.status(500).json({ success: false, message: "Unable to retrieve salon customers." });
  }
};

// 4. Salon owner views one appointment
const getAppointmentById = async (req, res) => {
  try {
    const salon = await Salon.findOne({
      owner: req.userId,
    });

    if (!salon) {
      return res.status(404).json({
        success: false,
        message: "Salon not found.",
      });
    }

    const appointment = await Appointment.findOne({
      _id: req.params.id,
      salon: salon._id,
    })
      .select("+publicReference +needsContactReview +guestContact +statusHistory " + paymentFields)
      .populate("customer", "name email")
      .populate({ path: "customerContact", match: { salon: salon._id }, select: "name email" })
      .populate("service", "name category")
      .populate("staff", "name position");

    if (!appointment) {
      return res.status(404).json({
        success: false,
        message: "Appointment not found.",
      });
    }

    return res.status(200).json({
      success: true,
      appointment: (await ownerAppointmentList([appointment], salon._id))[0],
    });
  } catch {
    console.error("Get appointment error.");

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve appointment.",
    });
  }
};

async function updateOwnedReservation(req, res, changes, message, fallback) {
  try {
    const salon = await Salon.findOne({ owner: req.userId });
    if (!salon) return res.status(404).json({ success: false, message: "Salon not found." });
    const update = await changeReservation({
      salonId: salon._id, ownerId: req.userId, appointmentId: req.params.id, changes, includeTransition: true,
    });
    const appointment = update?.appointment || update;
    if (update?.statusChanged) void publishSalonEvent(salon._id, { type: "APPOINTMENT_UPDATED", payload: { appointmentId: String(appointment._id), status: appointment.status, change: "status" } });
    if (update?.statusChanged) await sendStatusEmailBestEffort(appointment, salon.salonName);
    return res.status(200).json({ success: true, message, appointment: (await ownerAppointmentList([appointment], salon._id))[0] });
  } catch (error) {
    return reservationFailure(res, error, fallback);
  }
}

async function sendStatusEmailBestEffort(appointment, salonName) {
  if (!["suggested", "confirmed", "cancelled", "completed"].includes(appointment?.status)) return;
  try {
    let email = appointment.guestContact?.email;
    let name = appointment.guestContact?.name;
    if (appointment.customer) {
      const customer = await User.findById(appointment.customer).select("name email");
      email = customer?.email || email;
      name = customer?.name || name;
    }
    if (!email && appointment.customerContact) {
      const contact = await SalonCustomer.findOne({
        _id: appointment.customerContact, salon: appointment.salon, status: "active",
      }).select("name email");
      email = contact?.email;
      name = contact?.name || name;
    }
    if (email) await emailService.sendAppointmentStatusUpdate({
      email, name, salonName, appointmentDate: appointment.appointmentDate,
      startTime: appointment.startTime, status: appointment.status,
    });
  } catch {
    // Delivery is best-effort; the appointment transaction has already committed.
    console.warn("Appointment status email delivery could not be completed.");
  }
}

const updateAppointmentStatus = (req, res) => updateOwnedReservation(
  req, res, { status: req.body.status }, "Appointment status updated.", "Unable to update appointment status.",
);

const updateStaffAppointmentStatus = async (req, res) => {
  if (!/^[0-9a-fA-F]{24}$/.test(String(req.params.id || ""))) {
    return res.status(400).json({ success: false, message: "Invalid appointment ID." });
  }
  try {
    const update = await changeReservation({
      salonId: req.staffProfile.salon,
      staffId: req.staffProfile._id,
      actorUserId: req.userId,
      actorRole: "staff",
      appointmentId: req.params.id,
      changes: { status: req.body.status },
      includeTransition: true,
    });
    const appointment = update?.appointment || update;
    if (update?.statusChanged) {
      void publishSalonEvent(req.staffProfile.salon, { type: "APPOINTMENT_UPDATED", payload: { appointmentId: String(appointment._id), status: appointment.status, change: "status" } });
      let salonName;
      try { salonName = (await Salon.findById(req.staffProfile.salon).select("salonName"))?.salonName; } catch { /* email is best-effort */ }
      await sendStatusEmailBestEffort(appointment, salonName);
    }
    return res.status(200).json({ success: true, message: "Appointment status updated.", appointment: {
      _id: appointment._id, status: appointment.status, statusHistory: appointment.statusHistory,
    } });
  } catch (error) {
    if (error instanceof ReservationError && error.statusCode === 404) {
      return res.status(403).json({ success: false, message: "You can only update appointments assigned to you." });
    }
    return reservationFailure(res, error, "Unable to update appointment status.");
  }
};

const rescheduleAppointment = async (req, res) => {
  if (!/^[a-f0-9]{24}$/i.test(String(req.params.id || ""))) {
    return res.status(400).json({ success: false, message: "Invalid appointment ID." });
  }
  const actorRole = req.authUser?.role === "staff" ? "staff" : "owner";
  let salonId;
  let ownerId;
  if (actorRole === "staff") {
    salonId = req.staffProfile.salon;
  } else {
    const salon = await Salon.findOne({ owner: req.userId }).select("_id");
    if (!salon) return res.status(404).json({ success: false, message: "Salon not found." });
    salonId = salon._id;
    ownerId = req.userId;
  }

  try {
    const result = await inSalonTransaction({ salonId, ...(ownerId && { ownerId }) }, async (salon, session) => {
      const appointment = await Appointment.findOne({
        _id: req.params.id,
        salon: salon._id,
        ...(actorRole === "staff" && { staff: req.staffProfile._id }),
      }).select("+statusHistory +guestContact").session(session);
      if (!appointment) throw new ReservationError(actorRole === "staff"
        ? "You can only reschedule appointments assigned to you." : "Appointment not found.", actorRole === "staff" ? 403 : 404);
      if (!["pending", "confirmed"].includes(appointment.status)) {
        throw new ReservationError("Only pending or confirmed appointments can be rescheduled.", 409);
      }

      const nextDate = parseCalendarDay(req.body.date);
      if (!nextDate) throw new ReservationError("Choose a valid appointment date.");
      const nextTime = req.body.startTime;
      if (formatDateInNepal(appointment.appointmentDate) === req.body.date && appointment.startTime === nextTime) {
        throw new ReservationError("Choose a different date or start time.");
      }
      if (getAppointmentStart(nextDate, nextTime) <= Date.now()) {
        throw new ReservationError("The appointment must be scheduled in the future.", 409);
      }

      const staff = await Staff.findOne({
        _id: appointment.staff,
        salon: salon._id,
        status: "active",
        assignedServices: appointment.service,
      }).select("name schedule").session(session);
      if (!staff) throw new ReservationError("The assigned staff member is no longer eligible for this service.", 409);
      const salonSchedule = validateSalonSchedule(salon, nextDate, nextTime, appointment.duration);
      if (!salonSchedule.valid) throw new ReservationError(salonSchedule.message, 409);
      const staffSchedule = validateStaffSchedule(staff, nextDate, nextTime, appointment.duration);
      if (!staffSchedule.valid) throw new ReservationError(staffSchedule.message, 409);

      const dayStart = new Date(`${req.body.date}T00:00:00.000Z`);
      const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
      const conflicts = await Appointment.find({
        _id: { $ne: appointment._id },
        salon: salon._id,
        staff: staff._id,
        appointmentDate: { $gte: dayStart, $lt: dayEnd },
        status: { $in: ["pending", "confirmed"] },
      }).select("startTime duration").session(session).lean();
      const requestedStart = timeToMinutes(nextTime);
      const requestedEnd = requestedStart + appointment.duration;
      if (conflicts.some((other) => {
        const otherStart = timeToMinutes(other.startTime);
        return requestedStart < otherStart + other.duration && otherStart < requestedEnd;
      })) throw new ReservationError("That time overlaps another appointment for this staff member.", 409);

      const oldDate = appointment.appointmentDate;
      const oldStartTime = appointment.startTime;
      appointment.appointmentDate = nextDate;
      appointment.startTime = nextTime;
      appointment.statusHistory ??= [];
      appointment.statusHistory.push({
        from: appointment.status,
        to: appointment.status,
        at: new Date(),
        actor: actorRole,
        change: "rescheduled",
        oldDate,
        oldStartTime,
        newDate: nextDate,
        newStartTime: nextTime,
        note: req.body.note || "",
      });
      await appointment.save({ session });
      const service = await Service.findById(appointment.service).select("name").session(session).lean();
      const serviceName = service?.name || "Salon service";
      const details = {
        salonName: salon.salonName,
        serviceName,
        oldDate: formatDateInNepal(oldDate),
        oldStartTime,
        newDate: req.body.date,
        newStartTime: nextTime,
        staffName: staff.name,
        note: req.body.note || "",
      };
      if (appointment.customer) {
        await deliverInAppNotification({
          salon: salon._id,
          recipients: [appointment.customer],
          actorUser: req.userId,
          category: "appointments",
          type: "APPOINTMENT_RESCHEDULED",
          entityType: "Appointment",
          entity: appointment._id,
          title: "Appointment rescheduled",
          message: `Your ${serviceName} appointment has been rescheduled. Open this notification for the updated time and details.`,
          details,
          dedupeKey: `appointment-rescheduled:${appointment._id}:${details.newDate}:${nextTime}:${Date.now()}`,
        }, session);
      }
      return { appointment, salonName: salon.salonName, serviceName, staffName: staff.name, oldDate, oldStartTime, customerId: appointment.customer ? String(appointment.customer) : null };
    });

    void publishSalonEvent(salonId, { type: "APPOINTMENT_UPDATED", payload: { appointmentId: String(result.appointment._id), status: result.appointment.status, change: "rescheduled", ...(result.customerId && { customerId: result.customerId }) } });

    let customerEmail = result.appointment.guestContact?.email;
    let customerName = result.appointment.guestContact?.name;
    if (result.appointment.customer) {
      const customer = await User.findById(result.appointment.customer).select("name email").lean();
      customerEmail = customer?.email || customerEmail;
      customerName = customer?.name || customerName;
    }
    if (!customerEmail && result.appointment.customerContact) {
      const contact = await SalonCustomer.findOne({ _id: result.appointment.customerContact, salon: salonId, status: "active" }).select("name email").lean();
      customerEmail = contact?.email;
      customerName = contact?.name || customerName;
    }
    let emailSent = false;
    if (customerEmail) {
      try {
        const delivery = await emailService.sendAppointmentRescheduled({
          email: customerEmail,
          customerName,
          salonName: result.salonName,
          serviceName: result.serviceName,
          staffName: result.staffName,
          oldDate: result.oldDate,
          oldStartTime: result.oldStartTime,
          newDate: result.appointment.appointmentDate,
          newStartTime: result.appointment.startTime,
          note: req.body.note,
        });
        emailSent = delivery.success === true;
      } catch (error) {
        console.warn("Appointment reschedule email could not be completed.", {
          code: typeof error?.code === "string" && /^[A-Z0-9_]{1,64}$/.test(error.code) ? error.code : "EMAIL_DELIVERY_FAILED",
        });
      }
    }
    return res.status(200).json({
      success: true,
      message: emailSent ? "Appointment rescheduled. Customer email sent." : "Appointment rescheduled. Please inform the customer directly.",
      emailSent,
      appointmentId: String(result.appointment._id),
    });
  } catch (error) {
    if (error instanceof ReservationError) return reservationFailure(res, error, "Unable to reschedule appointment.");
    console.error("Appointment reschedule failed.", {
      name: /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(error?.name || "") ? error.name : "Error",
      code: Number.isInteger(error?.code) ? error.code : undefined,
    });
    return res.status(500).json({ success: false, message: "Unable to reschedule appointment." });
  }
};

const updateAppointment = (req, res) => updateOwnedReservation(
  req, res, req.body, "Appointment updated successfully.", "Unable to update appointment.",
);

const deleteAppointment = (req, res) => updateOwnedReservation(
  req, res, { status: "cancelled" }, "Appointment cancelled. Its history has been preserved.", "Unable to cancel appointment.",
);

const proposalHandler = role => async (req, res) => {
  if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return res.status(400).json({ success: false, message: "Invalid appointment ID." });
  try {
    let scope;
    if (role === "owner") {
      const salon = await Salon.findOne({ owner: req.userId });
      if (salon) scope = { salonId: salon._id, ownerId: req.userId };
    } else if (role === "staff") {
      scope = { salonId: req.staffProfile.salon, staffId: req.staffProfile._id };
    } else {
      const visit = await Appointment.findOne({ _id: req.params.id, customer: req.userId }).select("salon").lean();
      if (visit) scope = { salonId: visit.salon, customerId: req.userId };
    }
    if (!scope) throw new ReservationError("Request not found.", 404);
    const { visit, salonName } = await updateProposal({ ...scope, appointmentId: req.params.id, input: req.body });
    void publishSalonEvent(visit.salon, { type: "APPOINTMENT_UPDATED", payload: { appointmentId: String(visit._id), status: visit.status, change: "updated" } });
    if (role !== "customer") {
      await sendStatusEmailBestEffort({
        customer: visit.customer, status: "suggested", appointmentDate: parseCalendarDay(visit.suggestion.date),
        startTime: visit.suggestion.startTime,
      }, salonName);
    } else if (visit.status === "confirmed") await sendStatusEmailBestEffort(visit, salonName);
    return res.json({ success: true, status: visit.status, message: role !== "customer" ? "New time sent."
      : visit.status === "confirmed" ? "Your visit is confirmed!" : "Your request is sent! The salon will confirm it soon." });
  } catch (error) {
    return reservationFailure(res, error, "We couldn’t save the time. Please try again.");
  }
};

module.exports = {
  suggestOwnerTime: proposalHandler("owner"),
  suggestStaffTime: proposalHandler("staff"),
  replyToSuggestion: proposalHandler("customer"),
  getSalonStaffCounts,
  getServiceStaff,
  createAppointment,
  createSalonAppointment,
  getAppointmentAvailability,
  getMyAppointments,
  getSalonAppointments,
  getSalonCustomers,
  getAppointmentById,
  updateAppointment,
  updateAppointmentStatus, updatePayment,
  updateStaffAppointmentStatus,
  rescheduleAppointment,
  deleteAppointment,
};
