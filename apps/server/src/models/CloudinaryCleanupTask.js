const mongoose = require("mongoose");

const cloudinaryCleanupTaskSchema = new mongoose.Schema(
  {
    publicId: {
      type: String,
      required: true,
      unique: true,
    },
    status: {
      type: String,
      enum: ["pending", "processing", "completed", "failed"],
      default: "pending",
      required: true,
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    nextAttemptAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
    lockedUntil: {
      type: Date,
      default: null,
    },
    leaseToken: {
      type: String,
      default: "",
      maxlength: 80,
    },
    lastFailureCode: {
      type: String,
      default: "",
      maxlength: 80,
    },
    completedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

cloudinaryCleanupTaskSchema.index({ status: 1, nextAttemptAt: 1 });

module.exports = mongoose.model("CloudinaryCleanupTask", cloudinaryCleanupTaskSchema);
