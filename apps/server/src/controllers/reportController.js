const Salon = require("../models/Salon");
const Staff = require("../models/Staff");
const Service = require("../models/Service");
const InventoryProduct = require("../models/InventoryProduct");
const { getAppointmentReport, getStaffReport, getServiceReport } = require("../services/appointmentReports");
const { getCustomerReport } = require("../services/customerReports");
const { getInventoryReport } = require("../services/inventoryReports");
const { getOverviewReport } = require("../services/overviewReports");
const { getDailyEarnings } = require("../services/dailyEarnings");

const ownerReport = (report, label, { salonDetails = false } = {}) => async (req, res) => {
  try {
    const salon = await Salon.findOne({ owner: req.userId }).select(salonDetails ? "_id salonName" : "_id").lean();
    if (!salon) return res.status(404).json({ success: false, message: "Salon not found." });

    const query = req.reportQuery;
    const [staff, service, product] = await Promise.all([
      query.staffId ? Staff.exists({ _id: query.staffId, salon: salon._id }) : true,
      query.serviceId ? Service.exists({ _id: query.serviceId, salon: salon._id }) : true,
      query.productId ? InventoryProduct.exists({ _id: query.productId, salon: salon._id }) : true,
    ]);
    if (!staff || !service) {
      return res.status(404).json({ success: false, message: "Selected staff member or service not found in this salon." });
    }
    if (!product) return res.status(404).json({ success: false, message: "Selected product not found in this salon." });

    return res.json(await report(salonDetails ? salon : salon._id, query));
  } catch {
    console.error(`Report query failed (${label}).`);
    return res.status(500).json({ success: false, message: `Unable to load the ${label} report. Please try again.` });
  }
};

module.exports = {
  getDailyEarnings: ownerReport(getDailyEarnings, "daily earnings"),
  getAppointments: ownerReport(getAppointmentReport, "appointment"), getCustomers: ownerReport(getCustomerReport, "customer"),
  getStaff: ownerReport(getStaffReport, "staff performance"), getServices: ownerReport(getServiceReport, "service performance"),
  getInventory: ownerReport(getInventoryReport, "inventory"), getOverview: ownerReport(getOverviewReport, "overview", { salonDetails: true }),
};
