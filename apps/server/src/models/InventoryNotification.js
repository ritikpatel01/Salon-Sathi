const mongoose = require("mongoose");

const rescheduleDetailsSchema = new mongoose.Schema({
  salonName: { type: String, trim: true, maxlength: 120 },
  serviceName: { type: String, trim: true, maxlength: 120 },
  oldDate: { type: String, trim: true, maxlength: 10 },
  oldStartTime: { type: String, trim: true, maxlength: 5 },
  newDate: { type: String, trim: true, maxlength: 10 },
  newStartTime: { type: String, trim: true, maxlength: 5 },
  staffName: { type: String, trim: true, maxlength: 100 },
  note: { type: String, trim: true, maxlength: 200, default: "" },
}, { _id: false });

const inventoryNotificationSchema = new mongoose.Schema({
  salon: { type: mongoose.Schema.Types.ObjectId, ref: "Salon", required: true },
  recipientUser: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  actorUser: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  category: { type: String, enum: ["appointments", "inventory", "security"], default: "inventory", required: true },
  type: { type: String, enum: ["STOCK_REQUEST", "STOCK_REPORT", "APPOINTMENT_BOOKING", "APPOINTMENT_CONFIRMED", "APPOINTMENT_CANCELLED", "APPOINTMENT_COMPLETED", "APPOINTMENT_RESCHEDULED", "LOW_STOCK"], required: true },
  entityType: { type: String, enum: ["StockRequest", "StockReport", "Appointment", "InventoryProduct"], required: true },
  entity: { type: mongoose.Schema.Types.ObjectId, required: true },
  title: { type: String, required: true, trim: true, maxlength: 120 },
  message: { type: String, required: true, trim: true, maxlength: 300 },
  details: { type: rescheduleDetailsSchema, default: undefined },
  dedupeKey: { type: String, required: true, trim: true, maxlength: 180 },
  readAt: { type: Date, default: null },
}, { timestamps: { createdAt: true, updatedAt: false } });

inventoryNotificationSchema.index({ salon: 1, recipientUser: 1, dedupeKey: 1 }, { unique: true });
inventoryNotificationSchema.index({ recipientUser: 1, readAt: 1, createdAt: -1 });

module.exports = mongoose.model("InventoryNotification", inventoryNotificationSchema);
