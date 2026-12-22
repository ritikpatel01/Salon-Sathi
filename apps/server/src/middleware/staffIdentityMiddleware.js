const { requireRole } = require("./authMiddleware");
const { resolveStaffIdentity, denyStaffAccess } = require("../services/staffIdentity");

const requireStaffRole = requireRole("staff");

function requireLinkedStaff(req, res, next) {
  return requireStaffRole(req, res, async () => {
    try {
      const { profile, issue } = await resolveStaffIdentity(req.authUser);
      if (issue) return denyStaffAccess(res, issue);
      req.staffProfile = profile;
    } catch {
      return res.status(503).json({ success: false, code: "AUTH_UNAVAILABLE", message: "Unable to verify staff access. Please try again." });
    }
    return next();
  });
}

function verifyStaffSession(req, res, next) {
  return req.authUser.role === "staff" ? requireLinkedStaff(req, res, next) : next();
}

function requireInventoryManagement(req, res, next) {
  if (req.staffProfile?.permissions?.inventoryManagement !== true) {
    return res.status(403).json({ success: false, code: "STAFF_PERMISSION_DENIED", message: "Inventory access has not been granted by your salon owner." });
  }
  return next();
}

module.exports = { requireLinkedStaff, verifyStaffSession, requireInventoryManagement };
