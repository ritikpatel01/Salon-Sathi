
const User = require("../models/User");
const { requestAuthToken } = require("../config/sessionCookies");
const { verifySessionToken, isSessionRevoked } = require("../services/sessionRevocation");

const reject = (res, status, code, message) => res.status(status).json({ success: false, code, message });

const protect = async (req, res, next) => {
  const token = requestAuthToken(req);
  const invalidSession = () => reject(res, 401, "AUTH_REQUIRED", "Your session is unavailable. Please sign in.");
  try {
    const decoded = verifySessionToken(req, token);
    if (!decoded) return invalidSession();
    const user = await User.findById(decoded.userId, null, { readPreference: "primary" })
      .select("_id name email role isActive preferredLanguage createdAt +sessionVersion");
    if (!user || (user.sessionVersion ?? 0) !== (decoded.sessionVersion ?? 0)
      || (decoded.role !== undefined && decoded.role !== user.role) || await isSessionRevoked(token)) return invalidSession();
    if (user.isActive !== true) return reject(res, 403, "ACCOUNT_INACTIVE", "This account is inactive.");
    req.authUser = user;
    req.userId = decoded.userId;
  } catch {
    return reject(res, 503, "AUTH_UNAVAILABLE", "Unable to verify your session. Please try again.");
  }
  return next();
};

const requireRole = (role) => (req, res, next) => {
  if (!req.authUser) return reject(res, 401, "AUTH_REQUIRED", "Please sign in.");
  if (req.authUser.role !== role) return reject(res, 403, "ROLE_FORBIDDEN", "Your account cannot access this resource.");
  return next();
};

module.exports = protect;
module.exports.protect = protect;
module.exports.requireRole = requireRole;
