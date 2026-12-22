const mongoose = require("mongoose");

const salonCustomerSchema = new mongoose.Schema({
  salon: { type: mongoose.Schema.Types.ObjectId, ref: "Salon", required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  email: { type: String, trim: true, lowercase: true },
  phone: { type: String, match: /^\+?\d{7,15}$/ },
  registeredAt: { type: Date, immutable: true },
  phoneKey: { type: String, match: /^\d{7,15}$/ },
  status: { type: String, enum: ["active", "inactive"], default: "active", required: true },
}, { timestamps: true });

for (const [field, type] of [["user", "objectId"], ["email", "string"], ["phoneKey", "string"]]) {
  salonCustomerSchema.index({ salon: 1, [field]: 1 }, {
    unique: true,
    partialFilterExpression: { [field]: { $type: type } },
  });
}
salonCustomerSchema.index({ salon: 1, status: 1, name: 1, _id: 1 });

module.exports = mongoose.model("SalonCustomer", salonCustomerSchema);
