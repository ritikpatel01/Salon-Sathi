const mongoose = require("mongoose");

const inventoryTransactionSchema = new mongoose.Schema({
  salon: { type: mongoose.Schema.Types.ObjectId, ref: "Salon", required: true, index: true },
  product: { type: mongoose.Schema.Types.ObjectId, ref: "InventoryProduct", required: true, index: true },
  type: { type: String, enum: ["STOCK_IN", "STOCK_OUT", "ADJUSTMENT"], required: true },
  quantity: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  quantityBefore: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
  quantityAfter: {
    type: Number,
    required: true,
    min: 0,
    validate: [Number.isSafeInteger, "Quantity after must be a nonnegative whole number."],
  },
  reason: { type: String, required: true, trim: true, maxlength: 300 },
  notes: { type: String, trim: true, maxlength: 1000, default: "" },
  reference: { type: String, trim: true, maxlength: 120, default: "" },
  supplier: { type: mongoose.Schema.Types.ObjectId, ref: "Supplier", default: null },
  stockRequest: { type: mongoose.Schema.Types.ObjectId, ref: "StockRequest", default: null, index: true },
  performedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  idempotencyKey: { type: String, required: true, trim: true, maxlength: 128 },
}, { timestamps: { createdAt: true, updatedAt: false } });

inventoryTransactionSchema.path("quantityAfter").validate(function validMovementBalance(value) {
  if (this.type === "STOCK_IN") return value === this.quantityBefore + this.quantity;
  if (this.type === "STOCK_OUT") return this.quantityBefore >= this.quantity && value === this.quantityBefore - this.quantity;
  return Math.abs(value - this.quantityBefore) === this.quantity;
}, "Transaction quantity does not match its before/after balance.");

inventoryTransactionSchema.index({ salon: 1, idempotencyKey: 1 }, { unique: true });
inventoryTransactionSchema.index({ salon: 1, createdAt: -1 });
inventoryTransactionSchema.index({ salon: 1, product: 1, createdAt: -1 });
inventoryTransactionSchema.index({ salon: 1, type: 1, createdAt: -1 });
inventoryTransactionSchema.index({ salon: 1, stockRequest: 1, createdAt: 1 });

module.exports = mongoose.model("InventoryTransaction", inventoryTransactionSchema);
