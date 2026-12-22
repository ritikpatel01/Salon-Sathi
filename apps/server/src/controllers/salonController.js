
const Salon = require("../models/Salon");
const { ReservationError, inSalonTransaction } = require("../services/appointmentReservations");
const { checkBusinessHours } = require("../services/salonHours");

// Create salon profile
const createSalon = async (req, res) => {
  try {
    const ownerId = req.userId;

    // Check whether this owner already has a salon
    const existingSalon = await Salon.findOne({
      owner: ownerId,
    });

    if (existingSalon) {
      return res.status(409).json({
        success: false,
        message: "You have already created a salon profile",
      });
    }

    // Create salon using authenticated user's ID
    const salon = await Salon.create({
      ...req.body,
      owner: ownerId,
      isProfileComplete: true,
      onboardingCompleted: false,
    });

    return res.status(201).json({
      success: true,
      message: "Salon profile created successfully",
      salon,
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "You have already created a salon profile",
      });
    }
    console.error("Create salon error.");

    return res.status(500).json({
      success: false,
      message: "Server error while creating salon profile",
    });
  }
};

// Get salon belonging to logged-in owner
const getMySalon = async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  try {
    const salon = await Salon.findOne({
      owner: req.userId,
    }).lean();

    if (!salon) {
      return res.status(404).json({
        success: false,
        code: "SALON_PROFILE_NOT_FOUND",
        message: "Salon profile not found",
      });
    }

    return res.status(200).json({
      success: true,
      salon: {
        ...salon,
        onboardingCompleted: Salon.hasCompletedOnboarding(salon),
      },
    });
  } catch {
    console.error("Get salon error.");

    return res.status(500).json({
      success: false,
      message: "Server error while fetching salon profile",
    });
  }
};

// Update salon profile
const updateMySalon = async (req, res) => {
  try {
    const owner = req.userId;
    const { address = {}, workingHours, ...fields } = req.body;
    for (const [key, value] of Object.entries(address)) fields[`address.${key}`] = value;

    let salon;
    if (workingHours) {
      const ownedSalon = await Salon.findOne({ owner }).select("_id").lean();
      if (ownedSalon) {
        for (const [day, hours] of Object.entries(workingHours)) fields[`workingHours.${day}`] = hours;
        salon = await inSalonTransaction({ salonId: ownedSalon._id, ownerId: owner }, async (current, session) => {
          await checkBusinessHours(current, workingHours, session);
          return Salon.findOneAndUpdate({ _id: current._id, owner }, { $set: fields }, { returnDocument: "after", runValidators: true, session });
        });
      }
    } else {
      salon = await Salon.findOneAndUpdate({ owner }, { $set: fields }, { returnDocument: "after", runValidators: true });
    }
    if (!salon) return res.status(404).json({ success: false, message: "Salon profile not found" });

    return res.status(200).json({
      success: true,
      message: "Salon profile updated successfully",
      salon,
    });
  } catch (error) {
    if (error instanceof ReservationError) {
      const message = error.statusCode === 503 ? "Could not verify the business hours update. Reload your hours before retrying." : error.message;
      return res.status(error.statusCode).json({ success: false, code: error.code, message });
    }
    if (error.name === "ValidationError") return res.status(400).json({ success: false, message: "Invalid salon profile data." });
    console.error("Update salon error.");

    return res.status(500).json({
      success: false,
      message: "Server error while updating salon profile",
    });
  }
};

module.exports = {
  createSalon,
  getMySalon,
  updateMySalon,
};
