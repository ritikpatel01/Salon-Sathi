const mongoose = require("mongoose");

const stockReportSchema = new mongoose.Schema({
  salon: { type: mongoose.Schema.Types.ObjectId, ref: "Salon", required: true },
  staff: { type: mongoose.Schema.Types.ObjectId, ref: "Staff", required: true },
  product: { type: mongoose.Schema.Types.ObjectId, ref: "InventoryProduct", required: true },
  reportType: { type: String, enum: ["LOW_STOCK", "OUT_OF_STOCK"], required: true },
  observedQuantity: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
  thresholdAtReport: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
  reportedAt: { type: Date, required: true, default: Date.now },
  note: { type: String, trim: true, maxlength: 500, default: "" },
  status: { type: String, enum: ["OPEN", "ACKNOWLEDGED", "RESOLVED", "DISMISSED"], default: "OPEN", required: true },
  resolutionNote: { type: String, trim: true, maxlength: 500, default: "" },
  resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  resolvedAt: { type: Date, default: null },
  revision: { type: Number, required: true, default: 0, min: 0, validate: Number.isSafeInteger },
  idempotencyKey: { type: String, required: true, trim: true, maxlength: 128 },
}, { timestamps: true });

stockReportSchema.index({ salon: 1, staff: 1, idempotencyKey: 1 }, { unique: true });
stockReportSchema.index({ salon: 1, status: 1, reportType: 1, reportedAt: -1 });
stockReportSchema.index({ salon: 1, staff: 1, reportedAt: -1 });
stockReportSchema.index({ salon: 1, product: 1, reportedAt: -1 });

module.exports = mongoose.model("StockReport", stockReportSchema);
