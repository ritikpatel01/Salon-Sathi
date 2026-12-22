const mongoose = require("mongoose");

const breakPeriodSchema = new mongoose.Schema(
  {
    startTime: { type: String, required: true, match: /^([01]\d|2[0-3]):([0-5]\d)$/ },
    endTime: { type: String, required: true, match: /^([01]\d|2[0-3]):([0-5]\d)$/ },
  },
  { _id: false }
);

const scheduleDaySchema = new mongoose.Schema(
  {
    // `enabled` is retained for existing records and older clients.
    enabled: { type: Boolean, default: false },
    isWorking: { type: Boolean, default: undefined },
    startTime: { type: String, default: "09:00", match: /^([01]\d|2[0-3]):([0-5]\d)$/ },
    endTime: { type: String, default: "17:00", match: /^([01]\d|2[0-3]):([0-5]\d)$/ },
    breaks: { type: [breakPeriodSchema], default: [] },
  },
  { _id: false }
);

const invitationSchema = new mongoose.Schema(
  {
    status: {
      type: String,
      enum: ["pending", "accepted", "revoked", "expired"],
      default: "pending",
    },
    tokenHash: { type: String, default: "", select: false },
    expiresAt: { type: Date, default: null },
    invitedAt: { type: Date, default: null },
    lastSentAt: { type: Date, default: null },
    acceptedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
  },
  { _id: false }
);

const staffPermissionsSchema = new mongoose.Schema({
  // Missing legacy values are treated as false by authorization and notifications.
  inventoryManagement: { type: Boolean, default: false },
}, { _id: false });

const staffSchema = new mongoose.Schema(
  {
    salon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Salon",
      required: true,
      index: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    name: {
      type: String,
      required: [true, "Staff name is required"],
      trim: true,
      maxlength: 100,
    },
    email: {
      type: String,
      required: [true, "Staff email is required"],
      lowercase: true,
      trim: true,
    },
    phone: {
      type: String,
      required: [true, "Staff phone is required"],
      trim: true,
      maxlength: 20,
    },
    position: {
      type: String,
      required: [true, "Staff position is required"],
      trim: true,
      maxlength: 100,
    },
    salary: { type: Number, min: 0, default: 0 },
    assignedServices: [{ type: mongoose.Schema.Types.ObjectId, ref: "Service" }],
    permissions: { type: staffPermissionsSchema, default: () => ({}) },
    schedule: {
      monday: { type: scheduleDaySchema, default: () => ({}) },
      tuesday: { type: scheduleDaySchema, default: () => ({}) },
      wednesday: { type: scheduleDaySchema, default: () => ({}) },
      thursday: { type: scheduleDaySchema, default: () => ({}) },
      friday: { type: scheduleDaySchema, default: () => ({}) },
      saturday: { type: scheduleDaySchema, default: () => ({}) },
      sunday: { type: scheduleDaySchema, default: () => ({}) },
    },
    status: {
      type: String,
      enum: ["active", "inactive"],
      default: "active",
      index: true,
    },
    invitation: { type: invitationSchema, default: () => ({}) },
  },
  { timestamps: true }
);

staffSchema.index({ salon: 1, email: 1 }, { unique: true });
staffSchema.index(
  { user: 1 },
  { unique: true, partialFilterExpression: { user: { $type: "objectId" } } }
);

const Staff = mongoose.model("Staff", staffSchema);

module.exports = Staff;
