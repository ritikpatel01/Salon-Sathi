const { z } = require("zod");
const { MAX_REPORT_DAYS, reportDateRange } = require("../services/reportDateRange");
const { parseCalendarDay } = require("../services/appointmentScheduling");

const APPOINTMENT_REPORT_STATUSES = ["pending", "confirmed", "completed", "cancelled", "noShow", "expired"];
const day = z.string().refine((value) => Boolean(parseCalendarDay(value)), "Use a valid date in YYYY-MM-DD format.");
const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Use a valid ID.");
const positiveInteger = (max) => z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().int().min(1).max(max));

const dates = { from: day.optional(), to: day.optional() };
const pagination = {
  page: positiveInteger(10_000).optional().default(1),
  limit: positiveInteger(100).optional().default(25),
  direction: z.enum(["asc", "desc"]).optional().default("desc"),
};
const dateQuery = (fields) => z.strictObject({ ...dates, ...fields }).superRefine(({ from, to }, context) => {
  if (Boolean(from) !== Boolean(to)) {
    context.addIssue({ code: "custom", path: [from ? "to" : "from"], message: "Provide both dates or leave both blank." });
  } else if (from && to && from > to) {
    context.addIssue({ code: "custom", path: ["to"], message: "End date must be on or after the start date." });
  } else if (from && to && !reportDateRange({ from, to })) {
    context.addIssue({ code: "custom", path: ["to"], message: `Choose no more than ${MAX_REPORT_DAYS} calendar days.` });
  }
});

const appointmentReportQuery = dateQuery({
  ...pagination,
  basis: z.enum(["scheduled", "created"]).optional().default("scheduled"),
  staffId: objectId.optional(),
  serviceId: objectId.optional(),
  source: z.enum(["public", "otherOrUnknown"]).optional(),
  status: z.enum(APPOINTMENT_REPORT_STATUSES).optional(),
  sort: z.enum(["date", "startTime", "status", "price", "duration"]).optional().default("date"),
});

const customerReportQuery = dateQuery({});
const performanceQuery = (filters, sorts) => dateQuery({
  ...pagination,
  ...filters,
  sort: z.enum(["name", "scheduled", "completed", "bookedMinutes", "completedAppointmentValueNpr", ...sorts])
    .optional().default("scheduled"),
});
const staffReportQuery = performanceQuery({ staffId: objectId.optional() }, ["noShow", "completedBookedMinutes"]);
const serviceReportQuery = performanceQuery({
  serviceId: objectId.optional(), category: z.string().trim().min(1).optional(),
}, ["category", "averageCompletedAppointmentValueNpr"]);
const inventoryReportQuery = dateQuery({
  page: pagination.page, limit: pagination.limit,
  productId: objectId.optional(), category: z.string().trim().min(1).max(80).optional(),
});

module.exports = { APPOINTMENT_REPORT_STATUSES, appointmentReportQuery, customerReportQuery, staffReportQuery, serviceReportQuery, inventoryReportQuery };
