
const mongoose = require("mongoose");

const salonSchema = new mongoose.Schema(
  {
    // The user who owns this salon
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    // Basic salon information
    salonName: {
      type: String,
      required: [true, "Salon name is required"],
      trim: true,
      maxlength: 100,
    },

    description: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: "",
    },

    logo: {
      type: String,
      default: "",
    },

    // Contact information
    phone: {
      type: String,
      required: [true, "Phone number is required"],
      trim: true,
    },

    email: {
      type: String,
      trim: true,
      lowercase: true,
      default: "",
    },

    // Salon address
    address: {
      street: {
        type: String,
        required: true,
        trim: true,
      },

      city: {
        type: String,
        required: true,
        trim: true,
      },

      state: {
        type: String,
        trim: true,
        default: "",
      },

      country: {
        type: String,
        default: "Nepal",
        trim: true,
      },

      postalCode: {
        type: String,
        trim: true,
        default: "",
      },
    },

    // Salon working hours
    workingHours: {
      monday: { type: String, default: "" },
      tuesday: { type: String, default: "" },
      wednesday: { type: String, default: "" },
      thursday: { type: String, default: "" },
      friday: { type: String, default: "" },
      saturday: { type: String, default: "" },
      sunday: { type: String, default: "" },
    },

    // Reservation transactions update this field to serialize writes within a salon.
    schedulingRevision: { type: Number, select: false },

    publicBooking: {
      enabled: { type: Boolean, default: false },
      slug: { type: String, match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/, minlength: 3, maxlength: 64 },
      confirmationMode: { type: String, enum: ["approval", "automatic"], default: "approval" },
      minimumLeadMinutes: { type: Number, min: 0, max: 1440, default: 60 },
      bookingHorizonDays: { type: Number, min: 1, max: 30, default: 30 },
      showPhone: { type: Boolean, default: false },
      cancellationInstructions: { type: String, trim: true, maxlength: 500 },
      reschedulingInstructions: { type: String, trim: true, maxlength: 500 },
    },

    // Profile completion status
    isProfileComplete: {
      type: Boolean,
      default: false,
    },
    // New salons start at false. An absent field identifies a legacy profile.
    onboardingCompleted: { type: Boolean },
  },
  {
    timestamps: true,
    // Index changes are deployed explicitly and verified at startup.
    autoIndex: false,
  }
);

salonSchema.index({ owner: 1 }, { unique: true, name: "owner_1" });

salonSchema.statics.hasCompletedOnboarding = function (salon) {
  // The legacy flow persisted profile completion but had no setup marker.
  return salon.onboardingCompleted === undefined
    ? salon.isProfileComplete === true
    : salon.onboardingCompleted === true;
};

const Salon = mongoose.model("Salon", salonSchema);

module.exports = Salon;
