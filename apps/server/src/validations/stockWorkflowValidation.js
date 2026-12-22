const { z } = require("zod");

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid ID.").toLowerCase();
const idempotencyKey = z.string().trim().min(8).max(128);
const note = z.string().trim().max(500).optional().default("");
const positiveQuantity = z.number().int().safe().min(1);
const listQuery = z.object({
  status: z.enum(["PENDING", "APPROVED", "PARTIALLY_APPROVED", "PARTIALLY_FULFILLED", "FULFILLED", "REJECTED", "CANCELLED", "OPEN", "ACKNOWLEDGED", "RESOLVED", "DISMISSED"]).optional(),
  productId: objectId.optional(),
  reportType: z.enum(["LOW_STOCK", "OUT_OF_STOCK"]).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict();
const staffProductQuery = z.object({ search: z.string().trim().max(100).optional(), category: z.string().trim().max(80).optional(), page: z.coerce.number().int().min(1).max(100000).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) }).strict();

const createStockRequestSchema = z.object({ productId: objectId, quantity: positiveQuantity, reason: z.string().trim().min(1).max(500), idempotencyKey }).strict();
const cancelStockRequestSchema = z.object({ note }).strict();
const cancelOwnerStockRequestSchema = z.object({ note, revision: z.number().int().safe().min(0) }).strict();
const decideStockRequestSchema = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
  approvedQuantity: positiveQuantity.optional(),
  note,
  revision: z.number().int().safe().min(0),
}).strict().superRefine((value, context) => {
  if (value.decision === "APPROVE" && !value.approvedQuantity) context.addIssue({ code: "custom", path: ["approvedQuantity"], message: "Approved quantity is required." });
  if (value.decision === "REJECT" && value.approvedQuantity !== undefined) context.addIssue({ code: "custom", path: ["approvedQuantity"], message: "A rejection cannot include an approved quantity." });
  if (value.decision === "REJECT" && !value.note) context.addIssue({ code: "custom", path: ["note"], message: "A rejection reason is required." });
});
const receiveStockSchema = z.object({ quantity: positiveQuantity, reason: z.string().trim().min(1).max(300).default("Stock request receipt"), notes: note, reference: z.string().trim().max(120).optional().default(""), supplier: objectId.nullable().optional(), idempotencyKey, revision: z.number().int().safe().min(0) }).strict();
const createStockReportSchema = z.object({ productId: objectId, note, idempotencyKey }).strict();
const updateStockReportSchema = z.object({ action: z.enum(["ACKNOWLEDGE", "RESOLVE", "DISMISS"]), note, revision: z.number().int().safe().min(0) }).strict();
const notificationQuerySchema = z.object({ unreadOnly: z.enum(["true", "false"]).optional().default("false"), page: z.coerce.number().int().min(1).max(100000).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) }).strict();

module.exports = { objectId, listQuery, staffProductQuery, createStockRequestSchema, cancelStockRequestSchema, cancelOwnerStockRequestSchema, decideStockRequestSchema, receiveStockSchema, createStockReportSchema, updateStockReportSchema, notificationQuerySchema };
