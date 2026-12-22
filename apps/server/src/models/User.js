
const mongoose = require("mongoose");

const notificationPreferencesSchema = new mongoose.Schema({
  appointments: { type: Boolean, default: true },
  inventory: { type: Boolean, default: true },
}, { _id: false });

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Name is required"],
      trim: true,
    },

    email: {
      type: String,
      required: [true, "Email is required"],
      unique: true,
      lowercase: true,
      trim: true,
    },

    password: {
      type: String,
      required: [true, "Password is required"],
      minlength: 8,
      select: false,
    },

    passwordRecovery: {
      type: new mongoose.Schema({
        otpHash: { type: String, required: true },
        otpIssuedAt: { type: Date, required: true },
        otpExpiresAt: { type: Date, required: true },
        attemptsRemaining: { type: Number, required: true },
        resetHash: String,
        resetExpiresAt: Date,
      }, { _id: false }),
      select: false,
    },

    sessionVersion: { type: Number, default: 0, select: false },

    preferredLanguage: { type: String, enum: ["en", "ne", "hi"], default: "en" },

    notificationPreferences: { type: notificationPreferencesSchema, default: () => ({}) },

    role: {
      type: String,
      enum: ["customer", "salonOwner", "staff", "admin"],
      default: "customer",
    },

    isActive: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  }
);

const User = mongoose.model("User", userSchema);

module.exports = User;
