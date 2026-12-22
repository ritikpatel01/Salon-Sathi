const mongoose = require("mongoose");

const inventoryWorkflowEventSchema = new mongoose.Schema({
  salon: { type: mongoose.Schema.Types.ObjectId, ref: "Salon", required: true },
  entityType: { type: String, enum: ["StockRequest", "StockReport"], required: true },
  entity: { type: mongoose.Schema.Types.ObjectId, required: true },
  action: { type: String, required: true, trim: true, maxlength: 48 },
  actorUser: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  actorStaff: { type: mongoose.Schema.Types.ObjectId, ref: "Staff", default: null },
  fromStatus: { type: String, default: null },
  toStatus: { type: String, required: true },
  quantity: { type: Number, min: 0, validate: (value) => value === null || Number.isSafeInteger(value), default: null },
  note: { type: String, trim: true, maxlength: 500, default: "" },
  inventoryTransaction: { type: mongoose.Schema.Types.ObjectId, ref: "InventoryTransaction", default: null },
  eventKey: { type: String, required: true, trim: true, maxlength: 180 },
}, { timestamps: { createdAt: true, updatedAt: false } });

inventoryWorkflowEventSchema.index({ salon: 1, entityType: 1, entity: 1, createdAt: 1 });
inventoryWorkflowEventSchema.index({ salon: 1, entityType: 1, entity: 1, eventKey: 1 }, { unique: true });

inventoryWorkflowEventSchema.pre("save", function preventEventRewrite() {
  if (!this.isNew) throw new Error("Inventory workflow events are append-only.");
});
inventoryWorkflowEventSchema.pre(["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "deleteOne", "deleteMany", "findOneAndDelete"], function preventEventMutation() {
  throw new Error("Inventory workflow events are append-only.");
});

module.exports = mongoose.model("InventoryWorkflowEvent", inventoryWorkflowEventSchema);
