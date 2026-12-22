const { Types } = require("mongoose");
const Appointment = require("../models/Appointment");
const SalonCustomer = require("../models/SalonCustomer");
const Staff = require("../models/Staff");
const Service = require("../models/Service");
const User = require("../models/User");
const { reportDateRange, reportDays, REPORT_TIMEZONE } = require("./reportDateRange");
const { formatDateInNepal } = require("./appointmentScheduling");
const { salonLookup } = require("./appointmentReports");

function completed(salon, range) {
  return { $match: { salon, status: "completed", appointmentDate: { $gte: range.start, $lt: range.end } } };
}

function ledger(salon, range) {
  return [
    completed(salon, range),
    { $project: {
      paymentStatus: 1, paymentMethod: 1, amountPaid: 1, paidAt: 1, paymentNote: 1,
      customer: 1, customerContact: 1, service: 1, staff: 1, startTime: 1, price: 1, status: 1,
      date: { $dateToString: { date: "$appointmentDate", timezone: REPORT_TIMEZONE, format: "%Y-%m-%d" } },
      guestName: { $cond: [{ $eq: ["$bookingSource", "public"] }, "$guestContact.name", null] },
    } },
    { $sort: { date: -1, startTime: -1, _id: -1 } },
    salonLookup(SalonCustomer.collection.name, "customerContact", salon, "contacts", { name: 1, user: 1 }),
    salonLookup(Staff.collection.name, "staff", salon, "members", { name: 1 }),
    salonLookup(Service.collection.name, "service", salon, "services", { name: 1 }),
    { $lookup: {
      from: User.collection.name, let: { reference: "$customer" },
      pipeline: [
        { $match: { role: "customer", $expr: { $eq: ["$_id", "$$reference"] } } },
        { $project: { _id: 0, name: 1 } },
      ],
      as: "accounts",
    } },
  ];
}

// Mirror the visitor identity order in customerReports. Never infer identity from a name.
function visitor(row) {
  const contact = row.contacts[0];
  if (contact?.user instanceof Types.ObjectId) return "account:" + contact.user;
  if (row.customer instanceof Types.ObjectId) return "account:" + row.customer;
  return contact ? "contact:" + contact._id : null;
}

async function getDailyEarnings(salonId, query, asOf = new Date()) {
  const salon = new Types.ObjectId(salonId);
  const range = reportDateRange(query, asOf);
  const today = formatDateInNepal(asOf);
  const days = new Map(reportDays(range).map(date => [date, { visitors: new Set(), visits: 0, cents: 0, paid: 0, unpaid: 0 }]));
  const visitors = new Set();
  let totalCents = 0;
  let unidentifiedVisits = 0;
  const rows = await Appointment.aggregate(ledger(salon, range));
  const records = rows.map(row => {
    const day = days.get(row.date);
    const key = visitor(row);
    if (key) {
      visitors.add(key);
      day.visitors.add(key);
    } else unidentifiedVisits++;
    const cents = Math.round(row.price * 100);
    const paid = row.paymentStatus === "paid";
    if (paid) day.paid += Math.round((row.amountPaid ?? 0) * 100);
    else day.unpaid++;
    day.cents += cents;
    day.visits++;
    totalCents += cents;
    return {
      id: String(row._id), date: row.date, time: row.startTime,
      customerName: row.contacts[0]?.name || row.accounts[0]?.name || row.guestName || null,
      serviceName: row.services[0]?.name ?? null, staffName: row.members[0]?.name ?? null,
      paymentStatus: paid ? "paid" : "unpaid", paymentMethod: row.paymentMethod ?? null,
      amountPaid: row.amountPaid ?? null, paidAt: row.paidAt ?? null, paymentNote: row.paymentNote ?? "",
      amount: row.price, status: row.status,
    };
  });

  // A historical selection must not silently turn today's earnings into zero.
  let todayVerifiedPaidTotal = (days.get(today)?.paid ?? 0) / 100;
  let todayEarned;
  if (days.has(today)) todayEarned = days.get(today).cents / 100;
  else {
    const [result] = await Appointment.aggregate([
      completed(salon, reportDateRange({ from: today, to: today }, asOf)),
      { $group: { _id: null, total: { $sum: "$price" }, paid: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$amountPaid", 0] } } } },
    ]);
    todayVerifiedPaidTotal = Math.round((result?.paid ?? 0) * 100) / 100;
    todayEarned = Math.round((result?.total ?? 0) * 100) / 100;
  }
  return {
    success: true, range: { from: range.from, to: range.to, timezone: REPORT_TIMEZONE },
    currency: "NPR", earningsBasis: "completed_booked_price", todayVerifiedPaidTotal,
    today, todayEarned, unidentifiedVisits,
    summary: {
      verifiedPaidTotal: [...days.values()].reduce((sum, day) => sum + day.paid, 0) / 100,
      unpaidCount: [...days.values()].reduce((sum, day) => sum + day.unpaid, 0),
      bookedTotal: totalCents / 100, totalEarned: totalCents / 100, totalCompletedAppointments: records.length, totalCustomersServed: visitors.size },
    dailyBreakdown: [...days].map(([date, day]) => ({
      verifiedPaidTotal: day.paid / 100, bookedTotal: day.cents / 100, unpaidCount: day.unpaid,
      date, customersCount: day.visitors.size, completedAppointmentsCount: day.visits, totalEarned: day.cents / 100,
    })),
    records,
  };
}

module.exports = { getDailyEarnings };
