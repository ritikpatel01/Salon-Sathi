
const express = require("express");
const { z } = require("zod");
const router = express.Router();
const paymentRoutes = express.Router();
const { doubleCsrfProtection } = require("../middleware/csrfMiddleware");

const { protect, requireRole } = require("../middleware/authMiddleware");
const { verifyStaffSession } = require("../middleware/staffIdentityMiddleware");
const validate = require("../middleware/validateMiddleware");
const workflow = require("../controllers/stockWorkflowController");
const { notificationQuerySchema } = require("../validations/stockWorkflowValidation");

const {
  suggestOwnerTime, replyToSuggestion,
  getSalonStaffCounts,
  getServiceStaff,
  createAppointment,
  createSalonAppointment,
  getAppointmentAvailability,
  getMyAppointments,
  getSalonAppointments,
  getSalonCustomers,
  getAppointmentById,
  updateAppointment,
  updateAppointmentStatus, updatePayment,
  deleteAppointment,
  rescheduleAppointment,
} = require("../controllers/appointmentController");

const {
  suggestionSchema, replySchema,
  createAppointmentSchema,
  createSalonAppointmentSchema,
  updateAppointmentSchema,
  appointmentStatusUpdateSchema, paymentSchema,
} = require("../validations/appointmentValidation");

const requireCustomer = requireRole("customer");
const requireSalonOwner = requireRole("salonOwner");
const rescheduleSchema = z.object({
  date: z.iso.date(),
  startTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
  note: z.string().trim().max(200).optional().default(""),
}).strict();
const requireAppointmentRescheduler = (req, res, next) => {
  if (["staff", "salonOwner"].includes(req.authUser?.role)) return next();
  return res.status(403).json({ success: false, message: "Only assigned staff or the salon owner can reschedule appointments." });
};
const validateNotificationQuery = (req, res, next) => {
  const result = notificationQuerySchema.safeParse(req.query);
  if (!result.success) return res.status(400).json({ success: false, message: "Invalid query parameters." });
  Object.defineProperty(req, "query", { value: result.data, configurable: true, enumerable: true });
  return next();
};

// Customer creates an appointment
router.post(
  "/",
  protect,
  requireCustomer,
  validate(createAppointmentSchema),
  createAppointment
);

router.get("/services/:serviceId/staff-counts", protect, requireCustomer, getSalonStaffCounts);
router.get("/services/:serviceId/staff", protect, requireCustomer, getServiceStaff);

// Customer views their appointments
router.get(
  "/my-appointments",
  protect,
  requireCustomer,
  getMyAppointments
);

router.get("/my-notifications", protect, requireCustomer, validateNotificationQuery, workflow.customerNotifications);
router.patch("/my-notifications/:id/read", protect, requireCustomer, workflow.markCustomerNotificationRead);

// Salon owners create appointments for customers already associated with their salon.
router.post(
  "/salon",
  protect,
  requireSalonOwner,
  validate(createSalonAppointmentSchema),
  createSalonAppointment
);

// Salon owner views all salon appointments
router.get(
  "/salon",
  protect,
  requireSalonOwner,
  getSalonAppointments
);

router.get("/salon/customers", protect, requireSalonOwner, getSalonCustomers);

router.get("/availability", protect, requireSalonOwner, getAppointmentAvailability);
router.patch("/:id/reschedule", protect, verifyStaffSession, requireAppointmentRescheduler, validate(rescheduleSchema), rescheduleAppointment);
router.patch("/:id/suggestion", protect, requireSalonOwner, validate(suggestionSchema), suggestOwnerTime);
router.patch("/:id/reply", protect, requireCustomer, validate(replySchema), replyToSuggestion);
paymentRoutes.patch("/:id/payment", protect, requireSalonOwner, doubleCsrfProtection, validate(paymentSchema), updatePayment);
router.patch("/:id/status", protect, requireSalonOwner, validate(appointmentStatusUpdateSchema), updateAppointmentStatus);

// Salon owner views one appointment
router.get(
  "/:id",
  protect,
  requireSalonOwner,
  getAppointmentById
);

// Salon owner updates an appointment
router.put(
  "/:id",
  protect,
  requireSalonOwner,
  validate(updateAppointmentSchema),
  updateAppointment
);

// Salon owner deletes an appointment
router.delete(
  "/:id",
  protect,
  requireSalonOwner,
  deleteAppointment
);

module.exports = router;
module.exports.paymentRoutes = paymentRoutes;
module.exports.requireCustomer = requireCustomer;
module.exports.requireSalonOwner = requireSalonOwner;
