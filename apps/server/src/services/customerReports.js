const mongoose = require("mongoose");
const Appointment = require("../models/Appointment");
const SalonCustomer = require("../models/SalonCustomer");
const { reportDateRange } = require("./reportDateRange");
const { reportEnvelope, salonLookup } = require("./appointmentReports");

const objectId = (field) => ({ $eq: [{ $type: field }, "objectId"] });
const identityKey = (prefix, field) => ({ $concat: [prefix, { $toString: field }] });
const countWhen = (condition, sum = 1) => ({ $sum: { $cond: [condition, sum, 0] } });

function customerPipeline(salon, range) {
  const guest = { $and: [{ $eq: ["$bookingSource", "public"] }, { $eq: [{ $type: "$guestContact" }, "object"] }] };
  const inRange = { $gte: ["$appointmentDate", range.start] };
  const identified = { $ne: ["$_id", null] };
  const visitor = { $and: [identified, { $gt: ["$visits", 0] }] };

  return [
    // Keep earlier visits to determine first-time status. Exclude appointments after the reporting window.
    { $match: { salon, status: "completed", appointmentDate: { $type: "date", $lt: range.end } } },
    { $project: { customer: 1, customerContact: 1, appointmentDate: 1, guest } },
    salonLookup(SalonCustomer.collection.name, "customerContact", salon, "contact", { user: 1 }),
    { $addFields: { contact: { $arrayElemAt: ["$contact", 0] } } },
    { $project: {
      appointmentDate: 1, guest: 1,
      identity: { $cond: [objectId("$contact.user"), identityKey("account:", "$contact.user"),
        { $cond: [objectId("$customer"), identityKey("account:", "$customer"),
          { $cond: [objectId("$contact._id"), identityKey("contact:", "$contact._id"), null] }] }] },
    } },
    { $group: {
      _id: "$identity", firstVisit: { $min: "$appointmentDate" },
      visits: countWhen(inRange), guestVisits: countWhen({ $and: [inRange, "$guest"] }),
    } },
    { $group: {
      _id: null,
      identifiedVisitors: countWhen(visitor),
      firstTimeVisitors: countWhen({ $and: [visitor, { $gte: ["$firstVisit", range.start] }] }),
      returningVisitors: countWhen({ $and: [visitor, { $lt: ["$firstVisit", range.start] }] }),
      identifiedCompletedAppointments: countWhen(identified, "$visits"),
      unreconciledGuestCompletedAppointments: countWhen({ $eq: ["$_id", null] }, "$guestVisits"),
      otherUnidentifiedCompletedAppointments: countWhen({ $eq: ["$_id", null] }, { $subtract: ["$visits", "$guestVisits"] }),
      oneVisit: countWhen({ $and: [identified, { $eq: ["$visits", 1] }] }),
      twoToThreeVisits: countWhen({ $and: [identified, { $in: ["$visits", [2, 3]] }] }),
      fourOrMoreVisits: countWhen({ $and: [identified, { $gte: ["$visits", 4] }] }),
    } },
    { $project: { _id: 0, identifiedVisitors: 1, firstTimeVisitors: 1, returningVisitors: 1,
      identifiedCompletedAppointments: 1, unreconciledGuestCompletedAppointments: 1, otherUnidentifiedCompletedAppointments: 1,
      oneVisit: 1, twoToThreeVisits: 1, fourOrMoreVisits: 1 } },
  ];
}

async function getCustomerReport(salonId, query, asOf = new Date()) {
  const range = reportDateRange(query, asOf);
  const [result] = await Appointment.aggregate(customerPipeline(new mongoose.Types.ObjectId(salonId), range));
  const { oneVisit = 0, twoToThreeVisits = 0, fourOrMoreVisits = 0, ...counts } = result ?? {};
  const totals = {
    identifiedVisitors: 0, firstTimeVisitors: 0, returningVisitors: 0, identifiedCompletedAppointments: 0,
    unreconciledGuestCompletedAppointments: 0, otherUnidentifiedCompletedAppointments: 0, ...counts,
    frequency: { oneVisit, twoToThreeVisits, fourOrMoreVisits },
  };
  totals.averageVisitsPerIdentifiedVisitor = totals.identifiedVisitors
    ? totals.identifiedCompletedAppointments / totals.identifiedVisitors : null;
  return reportEnvelope(range, asOf, totals, [], { page: 1, limit: 25, total: 0, pages: 0 });
}

module.exports = { getCustomerReport };
