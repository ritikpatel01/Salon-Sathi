
const express = require("express");
const router = express.Router();

const { protect, requireRole } = require("../middleware/authMiddleware");
const validate = require("../middleware/validateMiddleware");

const {
  createSalon,
  getMySalon,
  updateMySalon,
} = require("../controllers/salonController");
const { createSalonSchema, updateSalonSchema } = require("../validations/salonValidation");

const requireSalonOwner = requireRole("salonOwner");

// Create salon profile
router.post(
  "/",
  protect,
  requireSalonOwner,
  validate(createSalonSchema),
  createSalon
);

// Get logged-in owner's salon
router.get(
  "/my-salon",
  protect,
  requireSalonOwner,
  getMySalon
);

// Update logged-in owner's salon profile
router.put(
  "/my-salon",
  protect,
  requireSalonOwner,
  validate(updateSalonSchema),
  updateMySalon
);

const booking = require("../controllers/bookingSettingsController");
const { bookingSettings } = require("../validations/publicBookingValidation");
router.get("/my-salon/booking-settings", protect, requireSalonOwner, booking.read);
router.patch("/my-salon/booking-settings", protect, requireSalonOwner, validate(bookingSettings), booking.update);

module.exports = router;
