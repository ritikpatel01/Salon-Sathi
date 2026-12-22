
const express = require("express");

const {
  registerUser,
  loginUser,
  getMe,
  logoutUser,
  updateLanguage,
  getNotificationPreferences,
  updateNotificationPreferences,
  changePassword,
} = require("../controllers/authController");

const { forgotPassword, verifyPasswordOtp, resetPassword } = require("../controllers/passwordRecoveryController");

const validate = require("../middleware/validateMiddleware");

const {
  registerSchema,
  loginSchema,
  forgotPasswordSchema,
  verifyPasswordOtpSchema,
  resetPasswordSchema,
  languagePreferenceSchema,
  notificationPreferencesSchema,
  changePasswordSchema,
} = require("../validations/authValidation");

const { protect } = require("../middleware/authMiddleware");
const { verifyStaffSession } = require("../middleware/staffIdentityMiddleware");

const {
  registerLimiter,
  loginLimiter,
  forgotPasswordLimiter,
  verifyPasswordOtpLimiter,
  resetPasswordLimiter,
  passwordChangeIpLimiter,
  passwordChangeLimiter,
} = require("../middleware/rateLimitMiddleware");

const router = express.Router();

// Register
router.post(
  "/register",
  registerLimiter,
  validate(registerSchema),
  registerUser
);

// Login
router.post(
  "/login",
  loginLimiter,
  validate(loginSchema),
  loginUser
);

router.post("/forgot-password", forgotPasswordLimiter, validate(forgotPasswordSchema), forgotPassword);
router.post("/verify-password-otp", verifyPasswordOtpLimiter, validate(verifyPasswordOtpSchema), verifyPasswordOtp);
router.post("/reset-password", resetPasswordLimiter, validate(resetPasswordSchema), resetPassword);

// Get logged-in user (protected)
router.get("/me", protect, verifyStaffSession, getMe);
router.patch("/me/language", protect, validate(languagePreferenceSchema), updateLanguage);
router.get("/me/notification-preferences", protect, getNotificationPreferences);
router.patch("/me/notification-preferences", protect, validate(notificationPreferencesSchema), updateNotificationPreferences);
router.post("/change-password", protect, passwordChangeIpLimiter, passwordChangeLimiter, validate(changePasswordSchema), changePassword);

// Logout
router.post("/logout", logoutUser);

module.exports = router;
