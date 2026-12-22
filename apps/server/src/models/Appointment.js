
const mongoose = require("mongoose");
const { HOLD_MS } = require("../services/publicBookingPolicy");
const statuses = ["pending", "confirmed", "cancelled", "completed", "noShow", "expired"];

const statusEventSchema = new mongoose.Schema({
  from: { type: String, enum: [...statuses, null], default: null },
  to: { type: String, enum: statuses, required: true },
  at: { type: Date, required: true },
  actor: { type: String, enum: ["owner", "staff", "customer", "public", "system"], required: true },
  change: { type: String, enum: ["status", "rescheduled"], default: "status" },
  oldDate: Date,
  oldStartTime: String,
  newDate: Date,
  newStartTime: String,
  note: { type: String, trim: true, maxlength: 200 },
}, { _id: false });

const appointmentSchema = new mongoose.Schema(
  {
    // Salon where the appointment is booked
    salon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Salon",
      required: true,
    },

    // Customer who booked the appointment
    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required() { return !this.customerContact && !(this.bookingSource === "public" && this.guestContact?.phone); },
    },

    customerContact: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SalonCustomer",
    },

    // Service selected by the customer
    service: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Service",
      required: true,
    },

    // Staff member assigned to the appointment
    staff: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Staff",
      default: null,
    },

    customerRequest: Boolean,
    preferredStaff: { type: mongoose.Schema.Types.ObjectId, ref: "Staff" },
    suggestion: {
      type: new mongoose.Schema({
        token: { type: String, required: true },
        date: { type: String, required: true },
        startTime: { type: String, required: true },
        note: { type: String, maxlength: 200 },
      }, { _id: false }),
      default: undefined,
    },

    // Appointment date
    appointmentDate: {
      type: Date,
      required: true,
    },

    // Appointment start time, e.g. 10:30
    startTime: {
      type: String,
      required: true,
    },

    // Service price at the time of booking
    price: {
      type: Number,
      required: true,
      min: 0,
    },

    // Service duration at the time of booking (minutes)
    duration: {
      type: Number,
      required: true,
      min: 1,
    },

    // Additional customer instructions
    notes: {
      type: String,
      trim: true,
      maxlength: 500,
      default: "",
    },

    bookingSource: { type: String, enum: ["public"] },
    publicReference: { type: String, match: /^[A-F0-9]{32}$/, select: false },
    guestContact: { type: new mongoose.Schema({
      name: { type: String, required: true, maxlength: 100 },
      phone: { type: String, required: true, match: /^\+977[0-9]+$/ },
      email: { type: String, maxlength: 254 },
    }, { _id: false }), select: false },
    needsContactReview: { type: Boolean, select: false },
    idempotencyDigest: { type: String, match: /^[a-f0-9]{64}$/, select: false },
    requestFingerprint: { type: String, match: /^[a-f0-9]{64}$/, select: false },
    receiptSnapshot: { type: new mongoose.Schema({
      salonName: String, serviceName: String, employeeName: String, date: String, startTime: String, price: Number, duration: Number,
    }, { _id: false }), select: false },
    reservedAt: Date,
    pendingExpiresAt: Date,
    expiredAt: Date,
    bookingDecision: { type: new mongoose.Schema({
      at: Date, by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      reason: { type: String, enum: ["owner_confirmed", "owner_rejected", "staff_confirmed", "staff_rejected", "hold_expired"] },
    }, { _id: false }), select: false },

    paymentStatus: { type: String, enum: ["unpaid", "paid"], default: "unpaid", select: false },
    paymentMethod: { type: String, enum: ["cash", "esewa", "khalti", "bank_transfer", null], default: null, select: false },
    amountPaid: { type: Number, min: 0, default: null, select: false },
    paidAt: { type: Date, default: null, select: false },
    paymentNote: { type: String, trim: true, maxlength: 160, default: "", select: false },

    // Appointment status
    status: {
      type: String,
      enum: statuses,
      default: "pending",
    },
    statusHistory: { type: [statusEventSchema], default: undefined, select: false },
  },
  { timestamps: true }
);

// Helps find appointments for a salon on a particular date
appointmentSchema.index({
  salon: 1,
  appointmentDate: 1,
});
appointmentSchema.index({ salon: 1, staff: 1, appointmentDate: 1, status: 1 });
appointmentSchema.index({ salon: 1, customer: 1, appointmentDate: -1, startTime: -1, _id: -1 });
appointmentSchema.index({ salon: 1, customerContact: 1, appointmentDate: -1, startTime: -1, _id: -1 }, {
  partialFilterExpression: { customerContact: { $type: "objectId" } },
});

appointmentSchema.pre("validate", function validatePublicBooking() {
  if (this.bookingSource !== "public" || !this.isNew) return;
  for (const field of ["staff", "publicReference", "guestContact", "idempotencyDigest", "requestFingerprint", "receiptSnapshot", "reservedAt"]) {
    if (!this[field]) this.invalidate(field, "Required for a public reservation.");
  }
  if (this.status === "pending" && this.pendingExpiresAt?.getTime() - this.reservedAt?.getTime() !== HOLD_MS) {
    this.invalidate("pendingExpiresAt", "Pending reservations require a thirty-minute deadline.");
  }
  if (this.status === "confirmed" && this.pendingExpiresAt) {
    this.invalidate("pendingExpiresAt", "Initially confirmed reservations do not have pending deadlines.");
  }
});

const Appointment = mongoose.model("Appointment", appointmentSchema);

module.exports = Appointment;
