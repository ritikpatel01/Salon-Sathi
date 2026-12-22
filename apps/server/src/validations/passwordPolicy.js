const { z } = require("zod");

const withinBcryptLimit = (value) => Buffer.byteLength(value, "utf8") <= 72;
const newPasswordSchema = z.string()
  .min(8, "Password must be at least 8 characters")
  .refine(withinBcryptLimit, "Password cannot exceed 72 bytes.");
const signInPasswordSchema = z.string()
  .min(1, "Password is required")
  .refine(withinBcryptLimit, "This password exceeds 72 bytes. Use Forgot password to set a new password.");

module.exports = { newPasswordSchema, signInPasswordSchema };
