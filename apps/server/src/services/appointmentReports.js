const mongoose = require("mongoose");
const Appointment = require("../models/Appointment");
const Staff = require("../models/Staff");
const Service = require("../models/Service");
const { APPOINTMENT_REPORT_STATUSES } = require("../validations/reportValidation");
const { REPORT_TIMEZONE, reportDateRange, reportDays } = require("./reportDateRange");

const BOOKED_STATUSES = new Set(["pending", "confirmed", "completed", "noShow"]);
const toId = (value) => new mongoose.Types.ObjectId(value);
const calendarDay = (date) => ({ $dateToString: { date, timezone: REPORT_TIMEZONE, format: "%Y-%m-%d" } });
const completed = { $eq: ["$status", "completed"] };
const effectiveStatus = (asOf) => ({ $cond: [{ $and: [
  { $eq: ["$bookingSource", "public"] },
  { $eq: ["$status", "pending"] },
  { $eq: [{ $type: "$pendingExpiresAt" }, "date"] },
  { $lte: ["$pendingExpiresAt", asOf] },
] }, "expired", "$status"] });

function reportSort(query) {
  const direction = query.direction === "asc" ? 1 : -1;
  if (query.sort === "date") {
    return query.basis === "scheduled"
      ? { scheduledDay: direction, startTime: direction, _id: direction }
      : { createdAt: direction, _id: direction };
  }
  return { [query.sort]: direction, _id: direction };
}

function salonLookup(collection, field, salon, as, fields) {
  return {
    $lookup: {
      from: collection,
      let: { reference: `$${field}` },
      pipeline: [{ $match: { salon, $expr: { $eq: ["$_id", "$$reference"] } } }, { $project: fields }],
      as,
    },
  };
}

function buildAppointmentReportPipeline(salon, query, range, asOf, includeDetails) {
  const dateField = query.basis === "created" ? "createdAt" : "appointmentDate";
  const match = { salon, [dateField]: { $gte: range.start, $lt: range.end } };
  if (query.staffId) match.staff = toId(query.staffId);
  if (query.serviceId) match.service = toId(query.serviceId);
  if (query.source) match.bookingSource = query.source === "public" ? "public" : { $ne: "public" };

  const statusMatch = query.status ? [{ $match: { status: query.status } }] : [];
  const completedValue = { $cond: [completed, "$price", 0] };
  const trend = (key) => ({
    $group: { _id: key, count: { $sum: 1 }, completedAppointmentValueNpr: { $sum: completedValue } },
  });

  return [
    { $match: match },
    { $project: {
      staff: 1, service: 1, createdAt: 1, appointmentDate: 1, startTime: 1, price: 1, duration: 1,
      source: { $cond: [{ $eq: ["$bookingSource", "public"] }, "public", "otherOrUnknown"] },
      status: effectiveStatus(asOf),
      malformedPublicHold: { $and: [
        { $eq: ["$bookingSource", "public"] },
        { $eq: ["$status", "pending"] },
        { $ne: [{ $type: "$pendingExpiresAt" }, "date"] },
      ] },
      scheduledDay: calendarDay("$appointmentDate"),
    } },
    { $facet: {
      status: [...statusMatch, {
        $group: {
          _id: "$status", count: { $sum: 1 }, minutes: { $sum: "$duration" },
          completedAppointmentValueNpr: { $sum: completedValue },
          malformedPublicHolds: { $sum: { $cond: ["$malformedPublicHold", 1, 0] } },
        },
      }],
      // A table status filter must not change the rate denominator.
      ...(query.status && { ratePopulation: [{ $group: { _id: "$status", count: { $sum: 1 } } }] }),
      daily: [...statusMatch, trend(query.basis === "scheduled" ? "$scheduledDay" : calendarDay("$createdAt"))],
      ...(includeDetails && query.basis === "scheduled" && { hours: [
        ...statusMatch, { $match: { startTime: /^([01]\d|2[0-3]):[0-5]\d$/ } },
        { $group: { _id: { $substrBytes: ["$startTime", 0, 2] }, count: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ] }),
      ...(includeDetails && { rows: [
        ...statusMatch, { $sort: reportSort(query) }, { $skip: (query.page - 1) * query.limit }, { $limit: query.limit },
        salonLookup(Staff.collection.name, "staff", salon, "staff", { _id: 0, name: 1 }),
        salonLookup(Service.collection.name, "service", salon, "service", { _id: 0, name: 1 }),
        { $project: {
          _id: 0, appointmentId: { $toString: "$_id" }, createdAt: 1, scheduledDay: 1, startTime: 1, status: 1, source: 1,
          staffName: { $ifNull: [{ $arrayElemAt: ["$staff.name", 0] }, null] },
          serviceName: { $ifNull: [{ $arrayElemAt: ["$service.name", 0] }, null] },
          priceNpr: "$price", durationMinutes: "$duration",
        } },
      ] }),
    } },
  ];
}

const statusCountsFor = (groups) => {
  const counts = new Map(groups.map(({ _id, count }) => [_id, count]));
  return Object.fromEntries(APPOINTMENT_REPORT_STATUSES.map((status) => [status, counts.get(status) ?? 0]));
};

function formatReport(result, query, range, asOf) {
  const { status = [], ratePopulation = status, daily = [], hours = [], rows = [] } = result;
  const statusCounts = statusCountsFor(status);
  const population = statusCountsFor(ratePopulation);
  const total = status.reduce((sum, group) => sum + group.count, 0);
  const attendanceBase = population.completed + population.noShow;
  const cancellationBase = attendanceBase + population.cancelled;
  const totals = {
    appointments: total,
    completed: statusCounts.completed,
    completedAppointmentValueNpr: status.reduce((sum, group) => sum + group.completedAppointmentValueNpr, 0),
    bookedMinutes: status.reduce((sum, group) => sum + (BOOKED_STATUSES.has(group._id) ? group.minutes : 0), 0),
    malformedPublicHolds: status.reduce((sum, group) => sum + group.malformedPublicHolds, 0),
    attendanceRate: attendanceBase ? population.completed / attendanceBase : null,
    cancellationRate: cancellationBase ? population.cancelled / cancellationBase : null,
    ratePopulation: { completed: population.completed, noShow: population.noShow, cancelled: population.cancelled },
  };
  const byDay = new Map(daily.map((group) => [group._id, group]));
  return {
    success: true,
    range: { from: range.from, to: range.to, timezone: range.timezone },
    asOf: asOf.toISOString(),
    data: {
      totals, statusCounts,
      daily: reportDays(range).map((date) => ({
        date, count: byDay.get(date)?.count ?? 0,
        completedAppointmentValueNpr: byDay.get(date)?.completedAppointmentValueNpr ?? 0,
      })),
      hours: hours.map(({ _id, count }) => ({ hour: Number(_id), count })),
      rows,
    },
    pagination: { page: query.page, limit: query.limit, total, pages: Math.ceil(total / query.limit) },
  };
}

async function getAppointmentReport(salonId, query, asOf = new Date(), { includeDetails = true } = {}) {
  const salon = toId(salonId);
  const range = reportDateRange(query, asOf);
  const [result] = await Appointment.aggregate(buildAppointmentReportPipeline(salon, query, range, asOf, includeDetails));
  return formatReport(result ?? {}, query, range, asOf);
}

function performancePipeline(salon, query, range, asOf, dimension) {
  const isStaff = dimension === "staff";
  const collection = isStaff ? Staff.collection.name : Service.collection.name;
  const selected = query[`${dimension}Id`];
  const subgroup = isStaff ? {
    noShow: { $sum: { $cond: [{ $eq: ["$status", "noShow"] }, 1, 0] } },
    completedBookedMinutes: { $sum: { $cond: [completed, "$duration", 0] } },
  } : {};
  const metrics = {
    scheduled: { $sum: 1 },
    completed: { $sum: { $cond: [completed, 1, 0] } },
    bookedMinutes: { $sum: { $cond: [{ $in: ["$status", [...BOOKED_STATUSES]] }, "$duration", 0] } },
    completedAppointmentValueNpr: { $sum: { $cond: [completed, "$price", 0] } },
    ...subgroup,
  };
  const sumMetrics = Object.fromEntries(Object.keys(metrics).map((key) => [key, { $sum: `$${key}` }]));
  const rowMetrics = Object.fromEntries(Object.keys(metrics).map((key) => [key, 1]));
  const catalogueFields = isStaff ? { staffStatus: "$catalogue.status" } : {
    category: { $ifNull: ["$catalogue.category", null] },
    isArchived: { $cond: [{ $eq: ["$catalogue._id", null] }, null, { $ifNull: ["$catalogue.isArchived", false] }] },
  };
  const aliases = Object.keys(catalogueFields);
  const averageValue = { $cond: [{ $gt: ["$completed", 0] }, { $divide: ["$completedAppointmentValueNpr", "$completed"] }, null] };
  const groupId = { $ifNull: ["$catalogue._id", isStaff ? { $cond: [{ $eq: ["$_id", null] }, "unassigned", "unavailable"] } : "unavailable"] };
  const direction = query.direction === "asc" ? 1 : -1;

  return [
    { $match: { salon, appointmentDate: { $gte: range.start, $lt: range.end }, ...(selected && { [dimension]: toId(selected) }) } },
    { $project: { [dimension]: 1, price: 1, duration: 1, status: effectiveStatus(asOf) } },
    { $group: { _id: { $ifNull: [`$${dimension}`, null] }, ...metrics } },
    salonLookup(collection, "_id", salon, "catalogue", isStaff ? { name: 1, status: 1 } : { name: 1, category: 1, isArchived: 1 }),
    { $addFields: { catalogue: { $ifNull: [{ $arrayElemAt: ["$catalogue", 0] }, { $literal: { _id: null } }] } } },
    ...(query.category ? [{ $match: { "catalogue.category": query.category } }] : []),
    { $group: {
      _id: groupId, ...sumMetrics, name: { $first: "$catalogue.name" },
      ...Object.fromEntries(aliases.map((key) => [key, { $first: catalogueFields[key] }])),
    } },
    { $project: {
      _id: 0, id: { $toString: "$_id" },
      name: { $ifNull: ["$name", isStaff
        ? { $cond: [{ $eq: ["$_id", "unassigned"] }, "Unassigned", "Staff unavailable"] }
        : "Service unavailable"] },
      ...rowMetrics,
      ...Object.fromEntries(aliases.map((key) => [key, { $ifNull: [`$${key}`, null] }])),
      ...(!isStaff && { averageCompletedAppointmentValueNpr: averageValue }),
    } },
    { $facet: {
      summary: [{ $group: { _id: null, groups: { $sum: 1 }, ...sumMetrics } }, { $project: { _id: 0, groups: 1, ...rowMetrics } }],
      rows: [{ $sort: { [query.sort]: direction, id: 1 } }, { $skip: (query.page - 1) * query.limit }, { $limit: query.limit }],
    } },
  ];
}

function reportEnvelope(range, asOf, totals, rows, pagination) {
  return {
    success: true, range: { from: range.from, to: range.to, timezone: range.timezone }, asOf: asOf.toISOString(),
    data: { totals, statusCounts: {}, daily: [], hours: [], rows }, pagination,
  };
}

async function getPerformanceReport(dimension, salonId, query, asOf = new Date()) {
  const range = reportDateRange(query, asOf);
  const [result] = await Appointment.aggregate(performancePipeline(toId(salonId), query, range, asOf, dimension));
  const { groups = 0, ...counts } = result?.summary[0] ?? {};
  const totals = { scheduled: 0, completed: 0, bookedMinutes: 0, completedAppointmentValueNpr: 0, ...counts };
  if (dimension === "staff") {
    totals.noShow ??= 0;
    totals.completedBookedMinutes ??= 0;
  } else {
    totals.averageCompletedAppointmentValueNpr = totals.completed ? totals.completedAppointmentValueNpr / totals.completed : null;
  }
  return reportEnvelope(range, asOf, totals, result?.rows ?? [], {
    page: query.page, limit: query.limit, total: groups, pages: Math.ceil(groups / query.limit),
  });
}

const getStaffReport = (salon, query, asOf) => getPerformanceReport("staff", salon, query, asOf);
const getServiceReport = (salon, query, asOf) => getPerformanceReport("service", salon, query, asOf);

module.exports = { getAppointmentReport, getStaffReport, getServiceReport, reportEnvelope, salonLookup };
