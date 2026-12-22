const express = require("express");
const { protect, requireRole } = require("../middleware/authMiddleware");
const { appointmentReportQuery, customerReportQuery, staffReportQuery, serviceReportQuery, inventoryReportQuery } = require("../validations/reportValidation");
const { getAppointments, getCustomers, getStaff, getServices, getInventory, getOverview, getDailyEarnings } = require("../controllers/reportController");

const router = express.Router();

const validateReport = (schema, message) => (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  const parsed = schema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      message,
      errors: parsed.error.issues.map(({ path, message }) => ({ field: path.join("."), message })),
    });
  }
  req.reportQuery = parsed.data;
  return next();
};

router.use(protect, requireRole("salonOwner"));
router.get("/appointments", validateReport(appointmentReportQuery, "Invalid appointment report filters."), getAppointments);
router.get("/customers", validateReport(customerReportQuery, "Invalid customer report filters."), getCustomers);
router.get("/staff", validateReport(staffReportQuery, "Invalid staff report filters."), getStaff);
router.get("/services", validateReport(serviceReportQuery, "Invalid service report filters."), getServices);
router.get("/inventory", validateReport(inventoryReportQuery, "Invalid inventory report filters."), getInventory);
router.get("/overview", validateReport(customerReportQuery, "Invalid overview dates."), getOverview);
router.get("/daily-earnings", validateReport(customerReportQuery, "Invalid earnings dates."), getDailyEarnings);

module.exports = router;
