
const {
  generateCsrfToken,
  clearScopedCsrfCookie,
} = require("../middleware/csrfMiddleware");

const { randomBytes, randomUUID } = require("node:crypto");
const { jwtSigningKey } = require("../config/authSecurity");
const { anonymousTab, authAudience, authCookieName, isTabSession, requestedSessionScope, requestAuthToken } = require("../config/sessionCookies");
const { verifySessionToken, revokeSession } = require("../services/sessionRevocation");
const { resolveStaffIdentity, denyStaffAccess } = require("../services/staffIdentity");
const User = require("../models/User");
const emailService = require("../services/emailService");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { sessionGeneration, sessionGenerationFilter, nextSessionGeneration } = require("../services/sessionGeneration");

// Register a new user
const registerUser = async (req, res) => {
  try {
    const { name, email, password, role } = req.body;

    // Check whether email already exists
    const normalizedEmail = email.toLowerCase().trim();

    const existingUser = await User.findOne({
      email: normalizedEmail,
    });

    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: "Email already registered",
      });
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 12);

    // Create user with validated public role
    const user = await User.create({
      name,
      email: normalizedEmail,
      password: hashedPassword,
      role,
    });

    if (user.role === "customer" && user.email) {
      void Promise.resolve()
        .then(() => emailService.sendWelcomeEmail({ email: user.email, name: user.name }))
        .catch(() => console.warn("Welcome email delivery failed.", { category: "UNEXPECTED_ERROR" }));
    }

    // Return user information without password
    return res.status(201).json({
      success: true,
      message: "Registration successful",
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  } catch {
    console.error("Registration failed.");

    return res.status(500).json({
      success: false,
      message: "Server error during registration",
    });
  }
};

// Login an existing user
const loginUser = async (req, res) => {
  try {
    const { email, password } = req.body;

    // Find user by email and include password hash
    const user = await User.findOne({
      email: email.toLowerCase().trim(),
    }, null, { readPreference: "primary" }).select("+password +sessionVersion");

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password",
      });
    }

    // Compare entered password with stored hash
    const isPasswordCorrect = await bcrypt.compare(
      password,
      user.password
    );

    if (!isPasswordCorrect) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password",
      });
    }

    if (user.isActive !== true) {
      return res.status(403).json({
        success: false,
        code: "ACCOUNT_INACTIVE",
        message: "Your account is inactive",
      });
    }
    if (user.role === "staff") {
      const { issue } = await resolveStaffIdentity(user);
      if (issue) return denyStaffAccess(res, issue);
    }

    // Generate JWT
    const audience = authAudience();
    const tabSession = requestedSessionScope(req) === undefined ? undefined : randomBytes(16).toString("hex");
    const token = jwt.sign(
      { userId: user._id, sessionVersion: user.sessionVersion ?? 0, ...(tabSession && { tabSession }) },
      jwtSigningKey(),
      { expiresIn: process.env.JWT_EXPIRES_IN || "1d", jwtid: randomUUID(), ...(audience && { audience }) }
    );

    // Store JWT in HTTP-only cookie
    res.cookie(authCookieName(tabSession), token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
      maxAge: 24 * 60 * 60 * 1000,
      path: "/",
    });

    // Bind CSRF token to the new login session
    req.authSessionScope = tabSession;
    req.csrfSessionIdentifier = token;

    // Generate a fresh CSRF token
    const csrfToken = generateCsrfToken(req, res, {
      overwrite: true,
    });

    return res.status(200).json({
      success: true,
      message: "Login successful",
      ...(tabSession && { sessionScope: tabSession }),
      csrfToken,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        preferredLanguage: ["en", "ne", "hi"].includes(user.preferredLanguage) ? user.preferredLanguage : "en",
      },
    });
  } catch {
    console.error("Login failed.");

    return res.status(500).json({
      success: false,
      message: "Server error during login",
    });
  }
};

// Get currently logged-in user
const getMe = (req, res) => {
  const { _id: id, name, email, role, isActive, preferredLanguage, createdAt } = req.authUser;
  res.set("Cache-Control", "no-store");
  return res.status(200).json({ success: true, user: { id, name, email, role, isActive, preferredLanguage: ["en", "ne", "hi"].includes(preferredLanguage) ? preferredLanguage : "en", ...(createdAt && { createdAt }) } });
};

const updateLanguage = async (req, res) => {
  try {
    const { preferredLanguage } = req.body;
    const result = await User.updateOne({ _id: req.userId }, { $set: { preferredLanguage } });
    if (result.matchedCount === 0) return res.status(401).json({ success: false, code: "AUTH_REQUIRED", message: "Please sign in again." });
    const { _id: id, name, email, role, isActive, createdAt } = req.authUser;
    res.set("Cache-Control", "no-store");
    return res.status(200).json({ success: true, user: { id, name, email, role, isActive, preferredLanguage, ...(createdAt && { createdAt }) } });
  } catch {
    return res.status(503).json({ success: false, message: "Unable to save your language preference. Please retry." });
  }
};

const getNotificationPreferences = async (req, res) => {
  try {
    const user = await User.findById(req.userId).select("notificationPreferences").lean();
    if (!user) return res.status(401).json({ success: false, code: "AUTH_REQUIRED", message: "Please sign in again." });
    res.set("Cache-Control", "no-store");
    return res.json({ success: true, preferences: {
      appointments: user.notificationPreferences?.appointments !== false,
      inventory: user.notificationPreferences?.inventory !== false,
      security: true,
    } });
  } catch {
    return res.status(503).json({ success: false, message: "Unable to load notification preferences. Please retry." });
  }
};

const updateNotificationPreferences = async (req, res) => {
  try {
    const fields = Object.fromEntries(Object.entries(req.body).map(([key, value]) => [`notificationPreferences.${key}`, value]));
    const result = await User.updateOne({ _id: req.userId }, { $set: fields });
    if (result.matchedCount === 0) return res.status(401).json({ success: false, code: "AUTH_REQUIRED", message: "Please sign in again." });
    const user = await User.findById(req.userId).select("notificationPreferences").lean();
    res.set("Cache-Control", "no-store");
    return res.json({ success: true, preferences: {
      appointments: user.notificationPreferences?.appointments !== false,
      inventory: user.notificationPreferences?.inventory !== false,
      security: true,
    } });
  } catch {
    return res.status(503).json({ success: false, message: "Unable to save notification preferences. Please retry." });
  }
};

const changePassword = async (req, res) => {
  try {
    const user = await User.findById(req.userId).select("+password +sessionVersion");
    if (!user) return res.status(401).json({ success: false, code: "AUTH_REQUIRED", message: "Please sign in again." });
    const matches = await bcrypt.compare(req.body.currentPassword, user.password);
    if (!matches) return res.status(400).json({ success: false, code: "CURRENT_PASSWORD_INVALID", message: "Current password is incorrect." });
    const generation = sessionGeneration(user.sessionVersion);
    const nextGeneration = nextSessionGeneration(generation);
    const password = await bcrypt.hash(req.body.newPassword, 12);
    const updated = await User.updateOne(
      { _id: req.userId, sessionVersion: sessionGenerationFilter(generation) },
      { $set: { password, sessionVersion: nextGeneration }, $unset: { passwordRecovery: 1 } },
    );
    if (updated.modifiedCount !== 1) return res.status(409).json({ success: false, message: "Your account changed during this request. Sign in again and retry." });
    res.set("Cache-Control", "no-store");
    return res.status(200).json({ success: true, message: "Password changed. Please sign in again." });
  } catch {
    return res.status(503).json({ success: false, message: "Unable to change your password. Please try again." });
  }
};

// Logout user
const logoutUser = async (req, res) => {
  const scope = requestedSessionScope(req);
  const token = requestAuthToken(req);
  try {
    const claims = verifySessionToken(req, token);
    if (claims) await revokeSession(token, claims);
  } catch {
    return res.status(503).json({ success: false, message: "Unable to sign out. Please try again." });
  }
  if (scope !== anonymousTab) {
    res.clearCookie(authCookieName(scope), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
      path: "/",
    });
  }
  if (isTabSession(scope)) clearScopedCsrfCookie(res, scope);
  req.authSessionScope = scope === undefined ? undefined : anonymousTab;
  req.csrfSessionIdentifier = "anonymous";

  // Generate a fresh anonymous CSRF token
  const csrfToken = generateCsrfToken(req, res, {
    overwrite: true,
  });

  return res.status(200).json({
    success: true,
    message: "Logout successful",
    ...(scope !== undefined && { sessionScope: null }),
    csrfToken,
  });
};

module.exports = {
  registerUser,
  loginUser,
  getMe,
  updateLanguage,
  getNotificationPreferences,
  updateNotificationPreferences,
  changePassword,
  logoutUser,
};
