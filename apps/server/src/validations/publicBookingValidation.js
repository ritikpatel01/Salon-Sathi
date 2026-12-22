const { z } = require("zod");
const accountEmail = require("./accountEmail");
const { parseCalendarDay } = require("../services/appointmentScheduling");
const { nepalPhoneKeys } = require("../services/nepalPhone");

const objectId = z.string().regex(/^[a-f\d]{24}$/i).toLowerCase();
const slug = z.string().trim().toLowerCase().min(3).max(64).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const date = z.string().refine((value) => Boolean(parseCalendarDay(value)), "Invalid Kathmandu calendar date.");
const employee = z.union([objectId, z.literal("any")]);
const staffQuery = z.object({ serviceId: objectId }).strict();
const availabilityQuery = staffQuery.extend({ employee, date }).strict();
const submission = availabilityQuery.extend({
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  quoteVersion: z.string().regex(/^[a-f\d]{64}$/),
  contact: z.object({
    name: z.string().trim().min(1).max(100).regex(/^[^\p{Cc}]+$/u),
    phone: z.string().max(32).refine((value) => Boolean(nepalPhoneKeys(value)), "Enter a valid Nepalese phone number.")
      .transform((value) => nepalPhoneKeys(value).phone),
    email: z.string().trim().max(254).pipe(accountEmail).optional(),
  }).strict(),
}).strict();
const bookingSettings = z.object({
  enabled: z.boolean(), slug, confirmationMode: z.enum(["approval", "automatic"]),
  minimumLeadMinutes: z.number().int().min(0).max(1440), bookingHorizonDays: z.number().int().min(1).max(30),
  showPhone: z.boolean(),
  cancellationInstructions: z.string().trim().max(500),
  reschedulingInstructions: z.string().trim().max(500),
}).strict().partial().refine((value) => Object.keys(value).length > 0);
const idempotencyKey = z.string().regex(/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i).toLowerCase();
module.exports = { objectId, slug, staffQuery, availabilityQuery, submission, bookingSettings, idempotencyKey };
