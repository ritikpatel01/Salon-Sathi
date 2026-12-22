
const { z } = require("zod");

const createServiceSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Service name must be at least 2 characters")
    .max(100, "Service name cannot exceed 100 characters"),

  description: z
    .string()
    .trim()
    .max(500, "Description cannot exceed 500 characters")
    .optional()
    .default(""),

  price: z
    .number()
    .int("Price must be a whole number")
    .min(1, "Price must be greater than zero"),

  duration: z
    .number()
    .int("Duration must be a whole number")
    .min(1, "Duration must be at least 1 minute"),

  category: z
    .string()
    .trim()
    .min(2, "Category is required"),

  isAvailable: z
    .boolean()
    .optional()
    .default(true),
});

module.exports = {
  createServiceSchema,
};
