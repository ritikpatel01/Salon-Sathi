
const { z } = require("zod");

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid ID");
const staffPreference = z.union([objectId, z.literal("any")]);
const customerPreference = z.union([staffPreference, z.literal("Any available staff"), z.literal("")])
  .transform(value => !value || value === "Any available staff" ? "any" : value).optional();
const appointmentDay = z.union([z.iso.date(), z.iso.datetime({ offset: true })]).transform((value) => new Date(value));

const createAppointmentSchema = z.object({
  salon: z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid salon ID"),

  service: z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid service ID"),

  staff: customerPreference,
  staffId: customerPreference,
  assignedStaff: customerPreference,

  appointmentDate: appointmentDay,

  startTime: z
    .string()
    .regex(
      /^([01]\d|2[0-3]):([0-5]\d)$/,
      "Start time must be in HH:MM format"
    ),

  notes: z
    .string()
    .trim()
    .max(500, "Notes cannot exceed 500 characters")
    .optional()
    .default(""),
});

const createSalonAppointmentSchema = z.object({
  customer: z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid customer ID").optional(),
  customerContact: z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid contact ID").optional(),
  service: z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid service ID"),
  staff: staffPreference,
  appointmentDate: appointmentDay,
  startTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, "Start time must be in HH:MM format"),
  notes: z.string().trim().max(500, "Notes cannot exceed 500 characters").optional().default(""),
}).refine((value) => Boolean(value.customer) !== Boolean(value.customerContact), {
  path: ["customer"], message: "Select one customer.",
});

const updateAppointmentSchema = z.object({
  staff: staffPreference.optional(),

  appointmentDate: appointmentDay.optional(),

  startTime: z
    .string()
    .regex(
      /^([01]\d|2[0-3]):([0-5]\d)$/,
      "Start time must be in HH:MM format"
    )
    .optional(),

  status: z
    .enum(["pending", "confirmed", "cancelled", "completed", "noShow"])
    .optional(),

  notes: z
    .string()
    .trim()
    .max(500, "Notes cannot exceed 500 characters")
    .optional(),
}).refine((value) => Object.keys(value).length > 0, "Provide at least one appointment field to update.");

const appointmentStatusUpdateSchema = z.object({
  status: z.enum(["confirmed", "cancelled", "completed"]),
}).strict();

const proposalTime = {
  date: z.iso.date(),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
};
const suggestionSchema = z.object({ ...proposalTime, note: z.string().trim().max(200).optional() }).strict();
const replySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("accept"), token: z.uuid() }).strict(),
  z.object({ action: z.literal("request"), token: z.uuid(), ...proposalTime }).strict(),
]);

const paymentNote = z.string().trim().max(160).optional();
const paymentSchema = z.discriminatedUnion("paymentStatus", [
  z.strictObject({
    paymentStatus: z.literal("paid"),
    paymentMethod: z.enum(["cash", "esewa", "khalti", "bank_transfer"]),
    amountPaid: z.number().nonnegative().max(Number.MAX_SAFE_INTEGER / 100).multipleOf(0.01).optional(),
    paymentNote,
  }),
  z.strictObject({
    paymentStatus: z.literal("unpaid"),
    paymentMethod: z.null().optional(),
    amountPaid: z.null().optional(),
    paymentNote,
  }),
]);

module.exports = {
  paymentSchema,
  suggestionSchema, replySchema,
  createAppointmentSchema,
  createSalonAppointmentSchema,
  updateAppointmentSchema,
  appointmentStatusUpdateSchema,
};
