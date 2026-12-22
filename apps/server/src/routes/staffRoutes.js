const express = require("express");
const router = express.Router();

const { protect, requireRole } = require("../middleware/authMiddleware");
const validate = require("../middleware/validateMiddleware");
const { requireLinkedStaff, requireInventoryManagement } = require("../middleware/staffIdentityMiddleware");
const {
  createStaff,
  auditStaffLinks,
  getStaff,
  getStaffById,
  updateStaff,
  deleteStaff,
  resendStaffInvitation,
  revokeStaffInvitation,
  acceptStaffInvitation,
  getMyStaffProfile,
  getMyStaffAppointments,
} = require("../controllers/staffController");
const { suggestStaffTime, updateStaffAppointmentStatus } = require("../controllers/appointmentController");
const {
  createStaffSchema,
  updateStaffSchema,
  acceptStaffInvitationSchema,
} = require("../validations/staffValidation");
const stockWorkflow = require("../controllers/stockWorkflowController");
const {
  listQuery: workflowListQuerySchema, staffProductQuery: staffProductQuerySchema, createStockRequestSchema, cancelStockRequestSchema,
  createStockReportSchema, notificationQuerySchema,
} = require("../validations/stockWorkflowValidation");
const { suggestionSchema, appointmentStatusUpdateSchema } = require("../validations/appointmentValidation");

const validateWorkflowQuery = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.query);
  if (!result.success) return res.status(400).json({ success: false, message: "Invalid query parameters.", errors: result.error.issues.map((issue) => ({ field: issue.path.join("."), message: issue.message })) });
  Object.defineProperty(req, "query", { value: result.data, configurable: true, enumerable: true });
  return next();
};

const requireSalonOwner = requireRole("salonOwner");

// Invitation acceptance is token-authorized; role, salon and staff ID come only from the stored invitation.
router.post("/invitations/accept", validate(acceptStaffInvitationSchema), acceptStaffInvitation);

// Staff can read only their own linked profile and assigned appointments.
router.get("/me/profile", protect, requireLinkedStaff, getMyStaffProfile);
router.get("/me/appointments", protect, requireLinkedStaff, getMyStaffAppointments);
router.patch("/me/appointments/:id/suggestion", protect, requireLinkedStaff, validate(suggestionSchema), suggestStaffTime);
router.patch("/me/appointments/:id/status", protect, requireLinkedStaff, validate(appointmentStatusUpdateSchema), updateStaffAppointmentStatus);
const requireInventoryStaff = [protect, requireLinkedStaff, requireInventoryManagement];
router.get("/me/inventory/products", ...requireInventoryStaff, validateWorkflowQuery(staffProductQuerySchema), stockWorkflow.listStaffProducts);
router.get("/me/stock-requests", ...requireInventoryStaff, validateWorkflowQuery(workflowListQuerySchema), stockWorkflow.listStaffRequests);
router.post("/me/stock-requests", ...requireInventoryStaff, validate(createStockRequestSchema), stockWorkflow.createStaffStockRequest);
router.get("/me/stock-requests/:id", ...requireInventoryStaff, stockWorkflow.getStaffRequest);
router.post("/me/stock-requests/:id/cancel", ...requireInventoryStaff, validate(cancelStockRequestSchema), stockWorkflow.cancelStaffRequest);
router.get("/me/stock-reports", ...requireInventoryStaff, validateWorkflowQuery(workflowListQuerySchema), stockWorkflow.listStaffReports);
router.post("/me/stock-reports", ...requireInventoryStaff, validate(createStockReportSchema), stockWorkflow.createStaffStockReport);
router.get("/me/stock-reports/:id", ...requireInventoryStaff, stockWorkflow.getStaffReport);
router.get("/me/notifications", protect, requireLinkedStaff, validateWorkflowQuery(notificationQuerySchema), stockWorkflow.staffNotifications);
router.patch("/me/notifications/:id/read", protect, requireLinkedStaff, stockWorkflow.markStaffNotificationRead);

// All owner-managed staff APIs require an active salon owner.
router.post("/", protect, requireSalonOwner, validate(createStaffSchema), createStaff);
router.get("/", protect, requireSalonOwner, getStaff);
router.get("/identity-audit", protect, requireSalonOwner, auditStaffLinks);
router.get("/:id", protect, requireSalonOwner, getStaffById);
router.put("/:id", protect, requireSalonOwner, validate(updateStaffSchema), updateStaff);
router.post("/:id/invitation/resend", protect, requireSalonOwner, resendStaffInvitation);
router.post("/:id/invitation/revoke", protect, requireSalonOwner, revokeStaffInvitation);
router.delete("/:id", protect, requireSalonOwner, deleteStaff);

module.exports = router;
