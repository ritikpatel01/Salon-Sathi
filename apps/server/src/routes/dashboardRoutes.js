const express = require("express");
const { protect, requireRole } = require("../middleware/authMiddleware");
const { getDashboardOverview } = require("../controllers/dashboardController");

const router = express.Router();
router.get("/overview", protect, requireRole("salonOwner"), getDashboardOverview);

module.exports = router;
