const mongoose = require("mongoose");

const stockRequestSchema = new mongoose.Schema({
  salon: { type: mongoose.Schema.Types.ObjectId, ref: "Salon", required: true },
  staff: { type: mongoose.Schema.Types.ObjectId, ref: "Staff", required: true },
  product: { type: mongoose.Schema.Types.ObjectId, ref: "InventoryProduct", required: true },
  requestedQuantity: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  reason: { type: String, required: true, trim: true, maxlength: 500 },
  status: { type: String, enum: ["PENDING", "APPROVED", "PARTIALLY_APPROVED", "PARTIALLY_FULFILLED", "FULFILLED", "REJECTED", "CANCELLED"], default: "PENDING", required: true },
  approvedQuantity: { type: Number, default: 0, min: 0, validate: Number.isSafeInteger },
  receivedQuantity: { type: Number, default: 0, min: 0, validate: Number.isSafeInteger },
  decisionNote: { type: String, trim: true, maxlength: 500, default: "" },
  decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  decidedAt: { type: Date, default: null },
  cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  cancelledAt: { type: Date, default: null },
  revision: { type: Number, required: true, default: 0, min: 0, validate: Number.isSafeInteger },
  idempotencyKey: { type: String, required: true, trim: true, maxlength: 128 },
}, { timestamps: true });

stockRequestSchema.index({ salon: 1, staff: 1, idempotencyKey: 1 }, { unique: true });
stockRequestSchema.index({ salon: 1, status: 1, createdAt: -1 });
stockRequestSchema.index({ salon: 1, staff: 1, createdAt: -1 });
stockRequestSchema.index({ salon: 1, product: 1, createdAt: -1 });

module.exports = mongoose.model("StockRequest", stockRequestSchema);
