
const { z } = require("zod");
const accountEmail = require("./accountEmail");
const { newPasswordSchema, signInPasswordSchema } = require("./passwordPolicy");

// Public registration validation
const registerSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(50, "Name cannot exceed 50 characters"),

  email: accountEmail,

  password: newPasswordSchema,

  // Public users can register only as customers or salon owners.
  role: z
    .enum(["customer", "salonOwner"])
    .default("customer"),
});

// Login validation
const loginSchema = z.object({
  email: accountEmail,

  password: signInPasswordSchema,
});

const forgotPasswordSchema = z.object({ email: accountEmail }).strict();

const verifyPasswordOtpSchema = z.object({
  email: accountEmail,
  otp: z.string().length(6).regex(/^[0-9]+$/, "Enter the six-digit code."),
}).strict();

const resetPasswordSchema = z.object({
  email: accountEmail,
  resetAuthorization: z.string().length(64).regex(/^[a-f0-9]+$/, "Verify a new email code to continue."),
  password: newPasswordSchema,
}).strict();

const languagePreferenceSchema = z.object({ preferredLanguage: z.enum(["en", "ne", "hi"]) }).strict();
const notificationPreferencesSchema = z.object({
  appointments: z.boolean().optional(),
  inventory: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "Choose at least one notification category.");
const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(1024),
  newPassword: newPasswordSchema,
  confirmPassword: z.string().min(1).max(1024),
}).strict().refine((value) => value.newPassword === value.confirmPassword, {
  path: ["confirmPassword"], message: "Passwords do not match.",
});

module.exports = {
  forgotPasswordSchema,
  verifyPasswordOtpSchema,
  resetPasswordSchema,
  languagePreferenceSchema,
  notificationPreferencesSchema,
  changePasswordSchema,
  registerSchema,
  loginSchema,
};
