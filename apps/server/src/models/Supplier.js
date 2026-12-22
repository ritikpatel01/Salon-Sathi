const mongoose = require("mongoose");

const supplierSchema = new mongoose.Schema({
  salon: { type: mongoose.Schema.Types.ObjectId, ref: "Salon", required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  contactPerson: { type: String, trim: true, maxlength: 120, default: "" },
  email: { type: String, trim: true, lowercase: true, maxlength: 254, default: "" },
  phone: { type: String, trim: true, maxlength: 32, default: "" },
  address: { type: String, trim: true, maxlength: 500, default: "" },
  notes: { type: String, trim: true, maxlength: 1000, default: "" },
  isActive: { type: Boolean, default: true, index: true },
}, { timestamps: true });

supplierSchema.index({ salon: 1, isActive: 1, name: 1 });
module.exports = mongoose.model("Supplier", supplierSchema);
