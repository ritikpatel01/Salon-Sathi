const { createHash, createHmac, randomBytes } = require("node:crypto");
const { formatDateInNepal, parseCalendarDay, getAppointmentStart } = require("./appointmentScheduling");

const HOLD_MS = 30 * 60_000;
const DEFAULT_POLICY = Object.freeze({ confirmationMode: "approval", minimumLeadMinutes: 60, bookingHorizonDays: 30 });
const validBookingPolicy = (policy) => Boolean(policy
  && ["approval", "automatic"].includes(policy.confirmationMode)
  && Number.isInteger(policy.minimumLeadMinutes) && policy.minimumLeadMinutes >= (policy.confirmationMode === "approval" ? 30 : 0)
  && policy.minimumLeadMinutes <= 1440
  && Number.isInteger(policy.bookingHorizonDays) && policy.bookingHorizonDays >= 1 && policy.bookingHorizonDays <= 30);
const validDeadline = (value) => value instanceof Date && Number.isFinite(value.getTime());
const hasPublicHold = (appointment) => appointment.bookingSource === "public" && appointment.status === "pending";
const effectiveBookingStatus = (appointment, now) => hasPublicHold(appointment) && validDeadline(appointment.pendingExpiresAt)
  && appointment.pendingExpiresAt <= now ? "expired" : appointment.status;

const effectiveCapacity = () => ({
  $or: [
    { $ne: ["$status", "pending"] },
    { $ne: ["$bookingSource", "public"] },
    { $ne: [{ $type: "$pendingExpiresAt" }, "date"] },
    { $gt: ["$pendingExpiresAt", "$$NOW"] },
  ],
});
const deadlineCondition = (operator) => ({
  $and: [{ $eq: [{ $type: "$pendingExpiresAt" }, "date"] }, { [operator]: ["$pendingExpiresAt", "$$NOW"] }],
});

function bookingWindow(policy, now) {
  const today = parseCalendarDay(formatDateInNepal(now));
  const last = new Date(today.getTime() + policy.bookingHorizonDays * 86_400_000);
  return { firstDate: formatDateInNepal(today), lastDate: formatDateInNepal(last) };
}

function withinBookingWindow(policy, date, startTime, now) {
  const { firstDate, lastDate } = bookingWindow(policy, now);
  const day = formatDateInNepal(date);
  const start = getAppointmentStart(date, startTime);
  return day >= firstDate && day <= lastDate && start > now.getTime()
    && start >= now.getTime() + policy.minimumLeadMinutes * 60_000;
}

const quoteVersion = (service) => createHash("sha256").update(JSON.stringify([String(service._id), service.price, service.duration])).digest("hex");
const submissionDigest = (key) => createHash("sha256").update(key).digest("hex");
const requestFingerprint = (request, key) => createHmac("sha256", Buffer.from(key, "hex")).update(JSON.stringify([
  request.serviceId, request.employee, request.date, request.startTime, request.quoteVersion,
  request.contact.name, request.contact.phone, request.contact.email || "",
])).digest("hex");
const makeBookingReference = () => randomBytes(16).toString("hex").toUpperCase();

function bookingReceipt(appointment, now) {
  const snapshot = appointment.receiptSnapshot;
  return {
    reference: appointment.publicReference,
    salonName: snapshot.salonName, serviceName: snapshot.serviceName, employeeName: snapshot.employeeName,
    date: snapshot.date, startTime: snapshot.startTime, price: snapshot.price, duration: snapshot.duration,
    status: effectiveBookingStatus(appointment, now), pendingExpiresAt: appointment.pendingExpiresAt || null,
    timezone: "Asia/Kathmandu",
  };
}

module.exports = {
  HOLD_MS, DEFAULT_POLICY, validBookingPolicy, validDeadline, hasPublicHold, effectiveBookingStatus, effectiveCapacity, deadlineCondition,
  bookingWindow, withinBookingWindow, quoteVersion, submissionDigest, requestFingerprint, makeBookingReference, bookingReceipt,
};
