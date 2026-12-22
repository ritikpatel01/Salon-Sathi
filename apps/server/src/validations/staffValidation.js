const { z } = require("zod");
const accountEmail = require("./accountEmail");
const { newPasswordSchema } = require("./passwordPolicy");

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid ID");
const time = z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, "Time must use HH:MM format");
const days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

const breakPeriodSchema = z.object({
  startTime: time,
  endTime: time,
});

const scheduleDaySchema = z.object({
  isWorking: z.boolean().optional(),
  enabled: z.boolean().optional(),
  startTime: time,
  endTime: time,
  breaks: z.array(breakPeriodSchema).max(12, "A day cannot have more than 12 breaks.").optional().default([]),
}).superRefine((day, context) => {
  const isWorking = day.isWorking ?? day.enabled ?? false;
  if (isWorking && day.startTime >= day.endTime) {
    context.addIssue({ code: "custom", path: ["endTime"], message: "End time must be after start time." });
  }
  if (!isWorking && day.breaks.length) {
    context.addIssue({ code: "custom", path: ["breaks"], message: "Days off cannot have working breaks." });
  }

  day.breaks.forEach((period, index) => {
    if (period.startTime >= period.endTime) {
      context.addIssue({ code: "custom", path: ["breaks", index, "endTime"], message: "Break end must be after break start." });
    }
    if (period.startTime < day.startTime || period.endTime > day.endTime) {
      context.addIssue({ code: "custom", path: ["breaks", index], message: "Breaks must fall within working hours." });
    }
    const overlapsPrevious = day.breaks.slice(0, index).some((other) =>
      period.startTime < other.endTime && other.startTime < period.endTime
    );
    if (overlapsPrevious) {
      context.addIssue({ code: "custom", path: ["breaks", index], message: "Breaks cannot overlap." });
    }
  });
}).transform((day) => ({
  isWorking: day.isWorking ?? day.enabled ?? false,
  startTime: day.startTime,
  endTime: day.endTime,
  breaks: day.breaks,
}));

const defaultSchedule = Object.fromEntries(
  days.map((day) => [day, { isWorking: false, startTime: "09:00", endTime: "17:00", breaks: [] }])
);

const scheduleSchema = z.object(Object.fromEntries(days.map((day) => [day, scheduleDaySchema])));
const serviceIdsSchema = z.array(objectId).max(100).refine(
  (values) => new Set(values).size === values.length,
  "A service may only be assigned once."
);
const permissionsSchema = z.object({ inventoryManagement: z.boolean().optional() }).strict();

const createStaffSchema = z.object({
  name: z.string().trim().min(2, "Staff name must be at least 2 characters").max(100),
  email: accountEmail,
  phone: z.string().trim().min(7, "Enter a valid phone number").max(20),
  position: z.string().trim().min(2, "Position must be at least 2 characters").max(100),
  salary: z.number().finite().min(0, "Salary cannot be negative").optional().default(0),
  serviceIds: serviceIdsSchema.optional().default([]),
  schedule: scheduleSchema.optional().default(defaultSchedule),
  permissions: permissionsSchema.optional().default({ inventoryManagement: false }),
});

const updateStaffSchema = z.object({
  name: createStaffSchema.shape.name.optional(),
  email: createStaffSchema.shape.email.optional(),
  phone: createStaffSchema.shape.phone.optional(),
  position: createStaffSchema.shape.position.optional(),
  salary: z.number().finite().min(0, "Salary cannot be negative").optional(),
  serviceIds: serviceIdsSchema.optional(),
  schedule: scheduleSchema.optional(),
  permissions: permissionsSchema.optional(),
  status: z.enum(["active", "inactive"]).optional(),
}).refine((value) => Object.keys(value).length > 0, "Provide at least one field to update.");

const acceptStaffInvitationSchema = z.object({
  token: z.string().min(32).max(256),
  password: newPasswordSchema,
});

module.exports = {
  createStaffSchema,
  updateStaffSchema,
  acceptStaffInvitationSchema,
};
