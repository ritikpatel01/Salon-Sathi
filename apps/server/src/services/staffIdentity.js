const Staff = require("../models/Staff");
const Salon = require("../models/Salon");

const normalizeEmail = (email) => String(email || "").trim().toLowerCase();

function staffLinkIssue(staff, user) {
  if (!staff.user) return staff.invitation?.status === "accepted" ? "STAFF_LINK_MISSING" : null;
  if (!user) return "STAFF_USER_MISSING";
  if (user.role !== "staff") return "STAFF_USER_WRONG_ROLE";
  if (!["active", "inactive"].includes(staff.status)) return "STAFF_PROFILE_STATUS_INVALID";
  if (!normalizeEmail(staff.email) || normalizeEmail(user.email) !== normalizeEmail(staff.email)) return "STAFF_IDENTITY_MISMATCH";
  if (user.isActive !== (staff.status === "active")) return "STAFF_STATUS_MISMATCH";
  return null;
}

async function resolveStaffIdentity(user) {
  if (user.isActive !== true) return { issue: "ACCOUNT_INACTIVE" };
  const profiles = await Staff.find({ user: user._id }, null, { readPreference: "primary" })
    .select("_id salon user email status permissions").limit(2).lean();
  if (profiles.length === 0) return { issue: "STAFF_PROFILE_MISSING" };
  if (profiles.length > 1) return { issue: "STAFF_LINK_DUPLICATE" };
  const [profile] = profiles;
  const issue = staffLinkIssue(profile, user);
  if (issue) return { issue };
  if (!profile.salon || !await Salon.exists({ _id: profile.salon, owner: { $type: "objectId" } })) {
    return { issue: "STAFF_SALON_MISSING" };
  }
  return { profile };
}

function denyStaffAccess(res, issue) {
  console.warn("Staff authorization denied", { code: issue });
  return res.status(403).json({ success: false, code: "STAFF_ACCESS_DENIED", message: "Staff access is unavailable. Contact your salon owner." });
}

module.exports = { staffLinkIssue, resolveStaffIdentity, denyStaffAccess };
