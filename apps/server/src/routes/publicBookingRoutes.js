const express = require("express");
const validate = require("../middleware/validateMiddleware");
const { bookingRateLimit } = require("../middleware/publicBookingRateLimit");
const { bookingOrigin } = require("../config/bookingReadiness");
const { slug, staffQuery, availabilityQuery, submission, idempotencyKey } = require("../validations/publicBookingValidation");
const controller = require("../controllers/publicBookingController");

const router = express.Router();
router.use((req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
router.param("slug", (req, res, next, value) => {
  const result = slug.safeParse(value);
  if (!result.success || !bookingOrigin()) return res.status(404).json({ success: false, message: "Booking page not found." });
  req.bookingSlug = result.data;
  return next();
});
const query = (schema) => (req, res, next) => {
  const parsed = schema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Invalid booking query." });
  req.bookingQuery = parsed.data;
  return next();
};
function submissionBoundary(req, res, next) {
  if (req.get("Origin") !== bookingOrigin() || req.get("X-SalonSathi-Session") !== "anonymous") {
    return res.status(403).json({ success: false, message: "Invalid booking origin or session." });
  }
  if (!req.is("application/json")) return res.status(415).json({ success: false, message: "JSON body required." });
  const parsed = idempotencyKey.safeParse(req.get("Idempotency-Key"));
  if (!parsed.success) return res.status(400).json({ success: false, message: "A valid submission key is required." });
  req.bookingKey = parsed.data;
  return next();
}
router.get("/:slug", bookingRateLimit("salon", 45), controller.catalogue);
router.get("/:slug/staff", bookingRateLimit("staff", 45), query(staffQuery), controller.staff);
router.get("/:slug/availability", bookingRateLimit("availability", 90), query(availabilityQuery), controller.availability);
router.post("/:slug/appointments", bookingRateLimit("submit", 12), submissionBoundary,
  bookingRateLimit("salon-submissions", 60, { salon: true }), validate(submission), controller.submit);
module.exports = router;
