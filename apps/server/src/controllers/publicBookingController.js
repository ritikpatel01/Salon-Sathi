const Salon = require("../models/Salon");
const Service = require("../models/Service");
const { bookingIsReady } = require("../config/bookingReadiness");
const {
  ReservationError, availableServiceFilter, eligibleStaff, databaseNow, getReservationAvailability, createReservation,
} = require("../services/appointmentReservations");
const { validBookingPolicy, bookingWindow, quoteVersion, submissionDigest, requestFingerprint } = require("../services/publicBookingPolicy");
const { publishSalonEvent } = require("../services/eventBus");

const publicService = (item) => ({
  id: String(item._id), name: item.name, description: item.description, price: item.price,
  duration: item.duration, quoteVersion: quoteVersion(item),
});
const safeLogo = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "res.cloudinary.com" && !url.username && !url.password ? url.href : null;
  } catch { return null; }
};

async function publicSalon(slug, includeDisabled) {
  if (!await bookingIsReady()) throw new ReservationError("Booking page not found.", 404);
  const salon = await Salon.findOne({
    "publicBooking.slug": slug, isProfileComplete: true,
    ...(!includeDisabled && { "publicBooking.enabled": true }),
  }).select("salonName logo phone address workingHours publicBooking").lean();
  if (!salon || !validBookingPolicy(salon.publicBooking)) throw new ReservationError("Booking page not found.", 404);
  return salon;
}

function respond(handler, options = {}) {
  return async (req, res) => {
    try {
      const salon = await publicSalon(req.bookingSlug, options.submission);
      const result = await handler(req, salon);
      return res.status(options.submission && !result.replayed ? 201 : 200).json({ success: true, ...result });
    } catch (error) {
      if (error instanceof ReservationError) {
        return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message });
      }
      return res.status(503).json({ success: false, code: "BOOKING_UNAVAILABLE", message: "Booking is temporarily unavailable." });
    }
  };
}

const catalogue = respond(async (req, salon) => {
  const filter = availableServiceFilter(salon._id);
  delete filter._id;
  const services = await Service.find(filter).select("name description price duration").sort({ name: 1, _id: 1 }).lean();
  const {
    confirmationMode, minimumLeadMinutes, bookingHorizonDays, showPhone,
    cancellationInstructions, reschedulingInstructions,
  } = salon.publicBooking;
  const address = salon.address || {};
  return {
    salon: {
      name: salon.salonName, logo: safeLogo(salon.logo),
      address: { street: address.street, city: address.city, state: address.state, country: address.country },
      ...(showPhone && { phone: salon.phone }),
    },
    timezone: "Asia/Kathmandu", policy: {
      confirmationMode, minimumLeadMinutes, bookingHorizonDays,
      ...(cancellationInstructions && { cancellationInstructions }),
      ...(reschedulingInstructions && { reschedulingInstructions }),
    },
    ...bookingWindow(salon.publicBooking, await databaseNow(salon._id)), services: services.map(publicService),
  };
});

const staff = respond(async (req, salon) => {
  const { serviceId } = req.bookingQuery;
  if (!await Service.exists(availableServiceFilter(salon._id, serviceId))) {
    throw new ReservationError("Service not found.", 404);
  }
  const employees = await eligibleStaff({ salon, serviceId });
  return { employees: employees.map((employee) => ({ id: String(employee._id), name: employee.name })) };
});

const availability = respond(async (req, salon) => {
  const { serviceId, employee, date } = req.bookingQuery;
  const result = await getReservationAvailability({
    salon, serviceId, staffId: employee, date, now: await databaseNow(salon._id), policy: salon.publicBooking,
  });
  return { ...result, timezone: "Asia/Kathmandu" };
});

const submit = respond(async (req, salon) => {
  const body = req.body;
  const appointment = await createReservation({
    salonId: salon._id, serviceId: body.serviceId, staffId: body.employee, appointmentDate: body.date, startTime: body.startTime,
    publicSubmission: {
      slug: req.bookingSlug, contact: body.contact, quoteVersion: body.quoteVersion, digest: submissionDigest(req.bookingKey),
      fingerprint: requestFingerprint(body, process.env.PUBLIC_BOOKING_FINGERPRINT_KEY),
    },
  });
  void publishSalonEvent(salon._id, { type: "APPOINTMENT_UPDATED", payload: { appointmentId: String(appointment._id), status: appointment.status, change: "created" } });
  return appointment;
}, { submission: true });

module.exports = { catalogue, staff, availability, submit };
