const { z } = require("zod");
const accountEmail = require("./accountEmail");

const customerId = z.string().regex(/^[a-f0-9]{24}$/i, "Invalid customer ID.");
const customerStatus = z.enum(["active", "inactive"]);
const email = z.string().trim().length(0).transform(() => null)
  .or(accountEmail).or(z.null());
const phone = z.string().trim().max(32)
  .regex(/^(?:\+?[\d().\s-]+)?$/, "Enter a valid phone number.")
  .transform((value) => value ? (value.startsWith("+") ? "+" : "") + value.replace(/\D/g, "") : null)
  .refine((value) => value === null || /^\+?\d{7,15}$/.test(value), "Use 7–15 phone digits.")
  .or(z.null());

const fields = z.object({
  name: z.string().trim().min(1).max(100),
  email: email.optional(),
  phone: phone.optional(),
  status: customerStatus.optional(),
}).strict();

const createCustomer = fields.refine(({ email, phone }) => email || phone, {
  path: ["email"], message: "Provide an email address or phone number.",
});
const updateCustomer = fields.partial().refine((data) => Object.keys(data).length > 0, "Provide at least one field to update.");
const pageNumber = (fallback, max) => z.union([z.string().regex(/^\d+$/), z.number()])
  .pipe(z.coerce.number().int().min(1).max(max)).default(fallback);
const paging = z.object({ page: pageNumber(1, 10000), limit: pageNumber(20, 100) }).strict();
const historyQuery = paging.extend({ period: z.enum(["all", "upcoming"]).default("all") });
const listing = paging.extend({
  search: z.string().trim().max(320).default(""),
  status: z.enum(["all", "active", "inactive"]).default("all"),
});

module.exports = { customerId, createCustomer, updateCustomer, historyQuery, listing };
