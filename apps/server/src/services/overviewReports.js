const { Types } = require("mongoose");
const { getAppointmentReport } = require("./appointmentReports");
const { getCustomerReport } = require("./customerReports");
const { inventorySnapshot } = require("./inventoryReports");

async function getOverviewReport(salon, query, asOf = new Date()) {
  const [appointments, customers, inventory] = await Promise.all([
    getAppointmentReport(salon._id, { ...query, basis: "scheduled", page: 1, limit: 25 }, asOf, { includeDetails: false }),
    getCustomerReport(salon._id, query, asOf),
    inventorySnapshot(new Types.ObjectId(salon._id)),
  ]);
  const { totals, statusCounts, daily } = appointments.data;
  const { identifiedVisitors, unreconciledGuestCompletedAppointments } = customers.data.totals;
  return {
    success: true, range: appointments.range, asOf: appointments.asOf,
    data: {
      salonName: salon.salonName,
      appointments: { count: totals.appointments, completedAppointmentValueNpr: totals.completedAppointmentValueNpr, statusCounts, daily },
      customers: { identifiedVisitors, unreconciledGuestCompletedAppointments },
      inventory,
    },
  };
}

module.exports = { getOverviewReport };
