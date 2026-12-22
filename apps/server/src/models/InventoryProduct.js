const mongoose = require("mongoose");

const inventoryProductSchema = new mongoose.Schema({
  salon: { type: mongoose.Schema.Types.ObjectId, ref: "Salon", required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  sku: { type: String, trim: true, uppercase: true, maxlength: 64, default: null },
  category: { type: String, required: true, trim: true, maxlength: 80 },
  description: { type: String, trim: true, maxlength: 1000, default: "" },
  brand: { type: String, trim: true, maxlength: 100, default: "" },
  unit: { type: String, required: true, trim: true, maxlength: 32 },
  // Integer minor currency units avoid floating-point rounding in inventory values.
  costPriceCents: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
  sellingPriceCents: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
  quantityOnHand: { type: Number, required: true, min: 0, validate: Number.isSafeInteger, default: 0 },
  lowStockThreshold: { type: Number, required: true, min: 0, validate: Number.isSafeInteger, default: 0 },
  supplier: { type: mongoose.Schema.Types.ObjectId, ref: "Supplier", default: null },
  isActive: { type: Boolean, default: true, index: true },
}, { timestamps: true });

inventoryProductSchema.index({ salon: 1, sku: 1 }, { unique: true, partialFilterExpression: { sku: { $type: "string" } } });
inventoryProductSchema.index({ salon: 1, isActive: 1, category: 1, createdAt: -1 });
inventoryProductSchema.index({ salon: 1, isActive: 1, quantityOnHand: 1, lowStockThreshold: 1 });

module.exports = mongoose.model("InventoryProduct", inventoryProductSchema);
