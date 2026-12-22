const { effectiveCapacity } = require("./publicBookingPolicy");
const { nepalPhoneKeys } = require("./nepalPhone");
const Appointment = require("../models/Appointment");
const SalonCustomer = require("../models/SalonCustomer");
const User = require("../models/User");
const { getNepalDateRange, getTimeInNepalMinutes } = require("./appointmentScheduling");

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function directoryPipeline(salon) {
  return [
    { $match: { salon } },
    { $project: { name: 1, email: 1, phone: 1, phoneKey: 1, status: 1, registeredAt: { $ifNull: ["$registeredAt", "$createdAt"] }, kind: { $literal: "contact" } } },
    { $unionWith: {
      coll: Appointment.collection.name,
      pipeline: [
        { $match: { salon, customer: { $type: "objectId" } } },
        { $group: { _id: "$customer" } },
        { $lookup: {
          from: User.collection.name,
          let: { userId: "$_id" },
          pipeline: [
            { $match: { role: "customer", $expr: { $eq: ["$_id", "$$userId"] } } },
            { $project: { _id: 0, name: 1, email: 1, createdAt: 1, isActive: 1 } },
          ],
          as: "account",
        } },
        { $unwind: "$account" },
        { $lookup: {
          from: SalonCustomer.collection.name,
          let: { userId: "$_id", email: { $toLower: { $ifNull: ["$account.email", ""] } } },
          pipeline: [
            { $match: { salon, $expr: { $or: [
              { $eq: ["$user", "$$userId"] },
              { $and: [
                { $eq: [{ $ifNull: ["$user", null] }, null] },
                { $ne: ["$$email", ""] },
                { $eq: ["$email", "$$email"] },
              ] },
            ] } } },
            { $limit: 1 },
            { $project: { _id: 1 } },
          ],
          as: "contacts",
        } },
        { $match: { "contacts.0": { $exists: false } } },
        { $project: {
          name: "$account.name", email: "$account.email", registeredAt: "$account.createdAt",
          status: { $cond: [{ $eq: ["$account.isActive", false] }, "inactive", "active"] },
          kind: { $literal: "account" },
        } },
      ],
    } },
  ];
}

const directorySort = { $sort: { name: 1, _id: 1 } };
const publicFields = { _id: 1, name: 1, email: 1, phone: 1, status: 1, registeredAt: 1, kind: 1 };

function searchFilter({ search, status }) {
  const filter = status === "all" ? {} : { status };
  if (!search) return filter;
  const literal = { $regex: escapeRegex(search), $options: "i" };
  filter.$or = [{ name: literal }, { email: literal }, { phone: literal }];
  if (/^\+?[\d().\s-]+$/.test(search)) {
    const digits = search.replace(/\D/g, "");
    if (digits) filter.$or.push({ phoneKey: { $regex: digits } });
  }
  return filter;
}

const pageStages = ({ page, limit }) => [{ $skip: (page - 1) * limit }, { $limit: limit }];
const pagination = ({ page, limit }, count) => ({ page, limit, total: count, pages: Math.ceil(count / limit) });

async function listCustomers(salon, query) {
  const filter = searchFilter(query);
  const [result] = await SalonCustomer.aggregate([
    ...directoryPipeline(salon),
    { $facet: {
      customers: [{ $match: filter }, directorySort, ...pageStages(query), { $project: publicFields }],
      filtered: [{ $match: filter }, { $count: "count" }],
      statuses: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
    } },
  ]);
  const statuses = Object.fromEntries(result.statuses.map(({ _id, count }) => [_id, count]));
  const active = statuses.active || 0;
  const inactive = statuses.inactive || 0;
  return {
    customers: result.customers,
    pagination: pagination(query, result.filtered[0]?.count || 0),
    summary: { active, inactive, total: active + inactive },
  };
}

function listBookableCustomers(salon) {
  return SalonCustomer.aggregate([
    ...directoryPipeline(salon),
    { $match: { status: "active" } },
    directorySort,
    { $project: { _id: 1, name: 1, email: 1, phone: 1, kind: 1 } },
  ]);
}

async function countCustomers(salon) {
  const [result] = await SalonCustomer.aggregate([...directoryPipeline(salon), { $count: "total" }]);
  return result?.total || 0;
}

async function bookedAccount(salon, accountFilter) {
  const account = await User.findOne({ ...accountFilter, role: "customer" }).select("_id name email createdAt isActive").lean();
  if (!account || !await Appointment.exists({ salon, customer: account._id })) return null;
  return account;
}

async function findCustomer(salon, id) {
  const contact = await SalonCustomer.findOne({ salon, _id: id }).lean();
  if (contact) return { kind: "contact", record: contact };

  const account = await bookedAccount(salon, { _id: id });
  if (!account) return null;
  const overlay = await SalonCustomer.findOne({
    salon,
    $or: [{ user: account._id }, ...(account.email ? [{ user: null, email: account.email }] : [])],
  }).lean();
  return overlay ? { kind: "contact", record: overlay } : { kind: "account", record: account };
}

function customerResponse({ kind, record }) {
  return {
    _id: record._id, name: record.name, email: record.email || null, phone: record.phone || null,
    status: kind === "account" ? (record.isActive === false ? "inactive" : "active") : record.status,
    registeredAt: record.registeredAt || record.createdAt || null, kind,
  };
}

async function findContactAccount(salon, contact) {
  if (contact.user) return contact.user;
  if (!contact.email) return null;
  return (await bookedAccount(salon, { email: contact.email }))?._id ?? null;
}

async function appointmentScope(salon, customer) {
  if (customer.kind === "account") return { salon, customer: customer.record._id };
  const user = await findContactAccount(salon, customer.record);
  return {
    salon,
    $or: [{ customerContact: customer.record._id }, ...(user ? [{ customer: user }] : [])],
  };
}

function appointmentTimeWindow(now) {
  const { start, end } = getNepalDateRange(now);
  const minutes = getTimeInNepalMinutes(now);
  const time = [Math.floor(minutes / 60), minutes % 60].map((part) => String(part).padStart(2, "0")).join(":");
  return { start, end, time };
}

function upcomingAppointmentFilter(now = new Date()) {
  const { start, end, time } = appointmentTimeWindow(now);
  return {
    status: { $in: ["pending", "confirmed"] },
    $expr: effectiveCapacity(),
    $or: [{ appointmentDate: { $gte: end } }, { appointmentDate: { $gte: start, $lt: end }, startTime: { $gt: time } }],
  };
}

async function customerStatistics(scope, now = new Date()) {
  const { start, end, time } = appointmentTimeWindow(now);
  const [lastVisit, totalAppointments, completedAppointments, upcomingAppointments] = await Promise.all([
    Appointment.findOne({ ...scope, status: "completed", $and: [{ $or: [
      { appointmentDate: { $lt: start } }, { appointmentDate: { $gte: start, $lt: end }, startTime: { $lte: time } },
    ] }] }).sort({ appointmentDate: -1, startTime: -1, _id: -1 }).select("appointmentDate startTime -_id").lean(),
    Appointment.countDocuments(scope),
    Appointment.countDocuments({ ...scope, status: "completed" }),
    Appointment.countDocuments({ $and: [scope, upcomingAppointmentFilter(now)] }),
  ]);
  return { totalAppointments, completedAppointments, upcomingAppointments, lastVisit: lastVisit || null };
}

async function appointmentHistory(scope, query) {
  const upcoming = query.period === "upcoming";
  const filter = upcoming ? { $and: [scope, upcomingAppointmentFilter()] } : scope;
  const direction = upcoming ? 1 : -1;
  const [appointments, count] = await Promise.all([Appointment.find(filter)
    .select("_id appointmentDate startTime status service")
    .populate({ path: "service", match: { salon: scope.salon }, select: "name -_id" })
    .sort({ appointmentDate: direction, startTime: direction, _id: direction })
    .skip((query.page - 1) * query.limit).limit(query.limit).lean(), Appointment.countDocuments(filter)]);
  return { appointments, pagination: pagination(query, count) };
}

const contactFields = ({ name, email, phone, status }) => ({
  name, ...(email && { email }), ...(phone && { phone, phoneKey: nepalPhoneKeys(phone)?.keys[0] || phone.replace(/\D/g, "") }), status,
});

async function emailConflicts(salon, email, linkedUser) {
  if (!email) return false;
  const account = await bookedAccount(salon, { email });
  return Boolean(account && String(account._id) !== String(linkedUser));
}

module.exports = {
  listCustomers, listBookableCustomers, countCustomers, findCustomer, customerResponse, findContactAccount,
  appointmentScope, customerStatistics, appointmentHistory, contactFields, emailConflicts,
};
