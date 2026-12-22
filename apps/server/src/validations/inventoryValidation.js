const { z } = require("zod");
const { formatDateInNepal } = require("../services/appointmentScheduling");
const { DEFAULT_REPORT_DAYS, MAX_REPORT_DAYS, reportDateRange } = require("../services/reportDateRange");

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid ID");
const money = z.number().finite().min(0).max(99999999).refine((value) => Number.isSafeInteger(Math.round(value * 100)), "Invalid monetary value").refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-7, "Use no more than two decimal places.");
const quantity = z.number().int().safe().min(0);
const productFields = {
  name: z.string().trim().min(1).max(120),
  sku: z.string().trim().max(64).optional().or(z.literal("")),
  category: z.string().trim().min(1).max(80),
  description: z.string().trim().max(1000).optional().default(""),
  brand: z.string().trim().max(100).optional().default(""),
  unit: z.string().trim().min(1).max(32),
  costPrice: money,
  sellingPrice: money,
  lowStockThreshold: quantity,
  supplier: objectId.nullable().optional(),
};
const productCreateSchema = z.object(productFields).strict();
const productUpdateSchema = z.object(Object.fromEntries(Object.entries(productFields).map(([key, value]) => [key, value.optional()]))).strict().refine((value) => Object.keys(value).length > 0, "Provide at least one product field to update.");

const supplierFields = {
  name: z.string().trim().min(1).max(120),
  contactPerson: z.string().trim().max(120).optional().default(""),
  email: z.string().trim().email().max(254).optional().or(z.literal("")),
  phone: z.string().trim().max(32).optional().default(""),
  address: z.string().trim().max(500).optional().default(""),
  notes: z.string().trim().max(1000).optional().default(""),
};
const supplierCreateSchema = z.object(supplierFields).strict();
const supplierUpdateSchema = z.object(Object.fromEntries(Object.entries(supplierFields).map(([key, value]) => [key, value.optional()]))).strict().refine((value) => Object.keys(value).length > 0, "Provide at least one supplier field to update.");

const stockMovementSchema = z.object({
  productId: objectId,
  type: z.enum(["STOCK_IN", "STOCK_OUT", "ADJUSTMENT"]),
  quantity: z.number().int().safe().min(1),
  direction: z.enum(["INCREASE", "DECREASE"]).optional(),
  reason: z.string().trim().min(1).max(300),
  notes: z.string().trim().max(1000).optional().default(""),
  reference: z.string().trim().max(120).optional().default(""),
  supplier: objectId.nullable().optional(),
  idempotencyKey: z.string().trim().min(8).max(128),
}).strict().superRefine((value, context) => {
  if (value.type === "ADJUSTMENT" && !value.direction) context.addIssue({ code: "custom", path: ["direction"], message: "Adjustment direction is required." });
  if (value.type !== "ADJUSTMENT" && value.direction) context.addIssue({ code: "custom", path: ["direction"], message: "Direction is only valid for adjustments." });
  if (value.type !== "STOCK_IN" && value.supplier) context.addIssue({ code: "custom", path: ["supplier"], message: "A supplier can only be used for stock-in." });
});

const listQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  category: z.string().trim().max(80).optional(),
  status: z.enum(["active", "archived", "all"]).optional().default("active"),
  lowStock: z.enum(["true", "false"]).optional(),
  page: z.coerce.number().int().min(1).max(100000).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  sort: z.enum(["name", "category", "quantityOnHand", "createdAt", "updatedAt"]).optional().default("name"),
  order: z.enum(["asc", "desc"]).optional().default("asc"),
});
const transactionQuerySchema = z.object({
  productId: objectId.optional(),
  type: z.enum(["STOCK_IN", "STOCK_OUT", "ADJUSTMENT"]).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(100000).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
}).refine((value) => !value.from || !value.to || value.from <= value.to, { message: "Start date must be before end date.", path: ["to"] });
const supplierQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(["active", "archived", "all"]).optional().default("active"),
  page: z.coerce.number().int().min(1).max(100000).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
});
const summaryDays = { today: 1, "7d": 7, "30d": DEFAULT_REPORT_DAYS, "90d": MAX_REPORT_DAYS };
const summaryDay = z.union([
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a calendar date in YYYY-MM-DD format."),
  z.string().datetime().transform((value) => formatDateInNepal(new Date(value))),
]);

function inventorySummaryRange({ period = "30d", from, to }, now = new Date()) {
  if (period === "custom") return from && to ? reportDateRange({ from, to }, now) : null;
  if (!Object.hasOwn(summaryDays, period) || from !== undefined || to !== undefined) return null;
  const lastDay = formatDateInNepal(now);
  const firstDay = new Date(Date.parse(lastDay) - (summaryDays[period] - 1) * 86_400_000);
  return reportDateRange({ from: firstDay.toISOString().slice(0, 10), to: lastDay }, now);
}

const reportQuerySchema = z.strictObject({
  period: z.enum(["today", "7d", "30d", "90d", "custom"]).optional(),
  from: summaryDay.optional(),
  to: summaryDay.optional(),
  productId: objectId.optional(),
  category: z.string().trim().max(80).optional(),
}).transform((value) => ({ ...value, period: value.period ?? (value.from || value.to ? "custom" : "30d") }))
  .refine((value) => Boolean(inventorySummaryRange(value)), {
    message: `Choose a preset or provide both custom dates in order, up to ${MAX_REPORT_DAYS} calendar days.`, path: ["period"],
  });

module.exports = { objectId, productCreateSchema, productUpdateSchema, supplierCreateSchema, supplierUpdateSchema, stockMovementSchema, listQuerySchema, supplierQuerySchema, transactionQuerySchema, reportQuerySchema, inventorySummaryRange };
