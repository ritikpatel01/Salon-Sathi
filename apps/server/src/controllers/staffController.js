const bcrypt = require("bcryptjs");
const { createHash, randomBytes } = require("crypto");
const mongoose = require("mongoose");
const Appointment = require("../models/Appointment");
const Staff = require("../models/Staff");
const Salon = require("../models/Salon");
const Service = require("../models/Service");
const User = require("../models/User");
const { staffLinkIssue, denyStaffAccess } = require("../services/staffIdentity");
const { sessionGeneration, sessionGenerationFilter, nextSessionGeneration } = require("../services/sessionGeneration");
const { sendStaffInvitation } = require("../services/emailService");

const INVITATION_LIFETIME_HOURS = 72;
const hashInvitationToken = (token) => createHash("sha256").update(token).digest("hex");
const createInvitationToken = () => randomBytes(32).toString("base64url");

const staffResponse = (staff) => {
  if (!staff) return staff;
  const value = typeof staff.toObject === "function" ? staff.toObject() : { ...staff };
  if (value.invitation) delete value.invitation.tokenHash;
  value.permissions = { inventoryManagement: value.permissions?.inventoryManagement === true };
  if (value.invitation?.status === "pending" && value.invitation.expiresAt && value.invitation.expiresAt <= new Date()) {
    value.invitation.status = "expired";
  }
  return value;
};

const staffSelfProfileResponse = (staff) => {
  if (!staff) return null;
  const value = typeof staff.toObject === "function" ? staff.toObject() : staff;
  const scheduleDays = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
  const schedule = Object.fromEntries(scheduleDays.map((day) => {
    const hours = value.schedule?.[day] || {};
    const isWorking = Boolean(hours.isWorking ?? hours.enabled);
    return [day, {
      isWorking,
      enabled: isWorking,
      startTime: hours.startTime,
      endTime: hours.endTime,
      breaks: Array.isArray(hours.breaks) ? hours.breaks.map(({ startTime, endTime }) => ({ startTime, endTime })) : [],
    }];
  }));
  const assignedServices = (value.assignedServices || []).map((service) => {
    const item = service?.toObject ? service.toObject() : service;
    if (!item || typeof item !== "object" || item.name === undefined) return String(item?._id || item);
    return {
      _id: item._id,
      name: item.name,
      category: item.category,
      duration: item.duration,
      price: item.price,
    };
  });

  return {
    _id: value._id,
    name: value.name,
    email: value.email,
    phone: value.phone,
    position: value.position,
    assignedServices,
    permissions: { inventoryManagement: value.permissions?.inventoryManagement === true },
    schedule,
    status: value.status,
  };
};

const ownerSalon = (req) => Salon.findOne({ owner: req.userId });

const validateAssignedServices = async (salonId, serviceIds, session) => {
  if (!serviceIds?.length) return true;
  const query = Service.find({
    _id: { $in: serviceIds },
    salon: salonId,
    isArchived: { $ne: true },
  });
  if (session) query.session(session);
  const services = await query.select("_id").lean();
  return services.length === serviceIds.length;
};

const buildInvitationUrl = (token) => {
  if (!process.env.FRONTEND_URL) {
    const error = new Error("FRONTEND_URL is required to build staff invitation links.");
    error.code = "INVITATION_URL_NOT_CONFIGURED";
    throw error;
  }
  try {
    return new URL(`/staff/invite/${token}`, process.env.FRONTEND_URL).toString();
  } catch {
    throw Object.assign(new Error("Staff invitation URL is not configured."), { code: "INVITATION_URL_NOT_CONFIGURED" });
  }
};

const sendInvitation = async (staff, salon, sendEmail = sendStaffInvitation) => {
  const token = createInvitationToken();
  const tokenHash = hashInvitationToken(token);
  const now = new Date();
  const invitationStaff = await Staff.findOneAndUpdate(
    { _id: staff._id, salon: salon._id, user: null, status: "active", "invitation.status": { $ne: "accepted" } },
    { $set: {
      "invitation.status": "pending",
      "invitation.tokenHash": tokenHash,
      "invitation.expiresAt": new Date(now.getTime() + INVITATION_LIFETIME_HOURS * 60 * 60 * 1000),
      "invitation.invitedAt": now,
      "invitation.lastSentAt": null,
      "invitation.acceptedAt": null,
      "invitation.revokedAt": null,
    } },
    { returnDocument: "after" }
  );
  if (!invitationStaff) {
    const conflict = new Error("This staff profile can no longer receive an invitation.");
    conflict.code = "INVITATION_NOT_AVAILABLE";
    throw conflict;
  }

  const emailResult = await sendEmail({
    email: invitationStaff.email,
    name: invitationStaff.name,
    salonName: salon.salonName,
    invitationUrl: buildInvitationUrl(token),
  });
  if (!emailResult?.success) {
    const deliveryError = new Error(emailResult?.error?.message || "The invitation recipient was not accepted by the mail server.");
    deliveryError.code = emailResult?.error?.code || "EMAIL_SEND_FAILED";
    deliveryError.diagnostic = emailResult?.error?.diagnostic || {};
    throw deliveryError;
  }

  const sentAtUpdate = await Staff.updateOne(
    { _id: invitationStaff._id, "invitation.tokenHash": tokenHash, "invitation.status": "pending" },
    { $set: { "invitation.lastSentAt": new Date() } }
  );
  if (sentAtUpdate.matchedCount !== 1) {
    const currentInvitation = await Staff.findOne({ _id: invitationStaff._id })
      .select("+invitation.tokenHash invitation.status")
      .lean();
    if (!currentInvitation || currentInvitation.invitation?.tokenHash !== tokenHash) {
      const superseded = new Error("This invitation was superseded by a newer resend. Only the newest link is valid.");
      superseded.code = "INVITATION_SUPERSEDED";
      superseded.statusCode = 409;
      throw superseded;
    }
    const noLongerPending = new Error("This invitation is no longer pending and was not marked as sent.");
    noLongerPending.code = "INVITATION_NOT_PENDING";
    noLongerPending.statusCode = 409;
    throw noLongerPending;
  }
  return emailResult;
};

const createStaff = async (req, res) => {
  try {
    const salon = await ownerSalon(req);
    if (!salon) return res.status(404).json({ success: false, message: "Salon profile not found" });

    const email = req.body.email.toLowerCase();
    const existingStaff = await Staff.findOne({ salon: salon._id, email });
    if (existingStaff) return res.status(409).json({ success: false, message: "This staff member already exists" });

    const existingUser = await User.findOne({ email }).select("role");
    if (existingUser && existingUser.role !== "staff") {
      return res.status(409).json({ success: false, message: "This email already belongs to a non-staff account." });
    }
    if (existingUser && await Staff.exists({ user: existingUser._id })) {
      return res.status(409).json({ success: false, message: "This staff account is already linked to a staff profile." });
    }

    if (!await validateAssignedServices(salon._id, req.body.serviceIds)) {
      return res.status(400).json({ success: false, message: "One or more services do not belong to this salon or are archived." });
    }

    const { serviceIds, ...profile } = req.body;
    const staff = await Staff.create({
      ...profile,
      email,
      salon: salon._id,
      assignedServices: serviceIds,
    });

    let invitationSent = false;
    let invitationMessage = "Staff profile created, but the invitation email was not sent.";
    let invitationError;
    try {
      await sendInvitation(staff, salon);
      invitationSent = true;
      invitationMessage = "Staff profile created and invitation sent.";
    } catch (emailError) {
      invitationMessage = `Staff profile created, but invitation email failed: ${emailError.message || "email service error"}`;
      invitationError = {
        code: emailError.code || "EMAIL_SEND_FAILED",
        message: emailError.message || "The invitation email could not be sent.",
        diagnostic: emailError.diagnostic || {},
      };
      console.warn("Unable to send staff invitation.");
    }
    const responseStaff = await Staff.findById(staff._id)
      .populate("assignedServices", "name category duration price isAvailable isArchived");

    return res.status(201).json({
      success: true,
      message: invitationMessage,
      invitationSent,
      ...(invitationError ? { invitationError } : {}),
      staff: staffResponse(responseStaff),
    });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, message: "A staff profile with this email already exists." });
    console.error("Create staff error.");
    return res.status(500).json({ success: false, message: "Server error while creating staff" });
  }
};

const getStaff = async (req, res) => {
  try {
    const salon = await ownerSalon(req);
    if (!salon) return res.status(404).json({ success: false, message: "Salon profile not found" });
    const staff = await Staff.find({ salon: salon._id })
      .populate("assignedServices", "name category duration price isAvailable isArchived")
      .sort({ createdAt: -1 });
    return res.status(200).json({ success: true, count: staff.length, staff: staff.map(staffResponse) });
  } catch (error) {
    console.error("Get staff error.");
    return res.status(500).json({ success: false, message: "Server error while fetching staff" });
  }
};

const getStaffById = async (req, res) => {
  try {
    const salon = await ownerSalon(req);
    if (!salon) return res.status(404).json({ success: false, message: "Salon profile not found" });
    const staff = await Staff.findOne({ _id: req.params.id, salon: salon._id })
      .populate("assignedServices", "name category duration price isAvailable isArchived");
    if (!staff) return res.status(404).json({ success: false, message: "Staff member not found" });
    return res.status(200).json({ success: true, staff: staffResponse(staff) });
  } catch (error) {
    console.error("Get staff member error.");
    return res.status(500).json({ success: false, message: "Server error while fetching staff member" });
  }
};

const staffUpdateError = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });

const auditStaffLinks = async (req, res) => {
  const { after } = req.query;
  if (after !== undefined && (typeof after !== "string" || !mongoose.isObjectIdOrHexString(after))) {
    return res.status(400).json({ success: false, message: "Invalid staff audit cursor." });
  }

  let session;
  try {
    session = await mongoose.startSession();
    const result = await session.withTransaction(async () => {
      const salon = await ownerSalon(req).session(session);
      if (!salon) return null;
      const filter = { salon: salon._id, ...(after && { _id: { $gt: after } }) };
      const profiles = await Staff.find(filter).select("_id user email status invitation.status").sort({ _id: 1 }).limit(101).session(session).lean();
      const page = profiles.slice(0, 100);
      const userIds = page.filter((profile) => profile.user).map((profile) => profile.user);
      // Hydrate users as the auth guard does, including the defaults on legacy records.
      const users = await User.find({ _id: { $in: userIds } }).select("_id email role isActive").session(session);
      const usersById = new Map(users.map((user) => [String(user._id), user]));
      const duplicates = await Staff.aggregate([
        { $match: { user: { $in: userIds } } },
        { $group: { _id: "$user", profiles: { $sum: 1 } } },
        { $match: { profiles: { $gt: 1 } } },
      ]).session(session);
      const duplicateLinks = new Set(duplicates.map(({ _id }) => String(_id)));
      const issues = page.flatMap((profile) => {
        const userId = String(profile.user);
        const code = duplicateLinks.has(userId) ? "STAFF_LINK_DUPLICATE" : staffLinkIssue(profile, usersById.get(userId));
        return code ? [{ staffId: profile._id, code }] : [];
      });
      return { scanned: page.length, issues, nextCursor: profiles.length > page.length ? page.at(-1)._id : null };
    }, { readConcern: { level: "snapshot" }, readPreference: "primary" });
    if (!result) return res.status(404).json({ success: false, message: "Salon profile not found" });
    res.set("Cache-Control", "no-store");
    return res.json({ success: true, ...result });
  } catch {
    return res.status(503).json({ success: false, message: "Unable to audit staff accounts. Please try again." });
  } finally {
    if (session) await session.endSession();
  }
};

async function setStaffStatus(staff, status, session) {
  if (staff.user) {
    if (await Staff.exists({ user: staff.user, _id: { $ne: staff._id } }).session(session)) {
      throw staffUpdateError(409, "STAFF_LINK_DUPLICATE", "The linked staff account requires review.");
    }
    const user = await User.findById(staff.user).select("_id email role isActive +sessionVersion").session(session);
    const issue = staffLinkIssue(staff, user);
    if (issue && (issue !== "STAFF_STATUS_MISMATCH" || status === "active")) {
      throw staffUpdateError(409, issue, "The linked staff account requires review.");
    }

    const active = status === "active";
    if (staff.status !== status || user.isActive !== active) {
      const generation = sessionGeneration(user.sessionVersion);
      const result = await User.updateOne(
        { _id: staff.user, role: "staff", email: user.email, sessionVersion: sessionGenerationFilter(generation) },
        { $set: { isActive: active, sessionVersion: nextSessionGeneration(generation) }, $unset: { passwordRecovery: 1 } },
        { session }
      );
      if (result.matchedCount !== 1) {
        throw staffUpdateError(409, "STAFF_USER_UPDATE_CONFLICT", "The linked staff account requires review.");
      }
    }
  } else if (status === "active" && staffLinkIssue(staff)) {
    throw staffUpdateError(409, "STAFF_LINK_MISSING", "The linked staff account requires review.");
  }

  if (staff.status !== status) staff.status = status;
  if (status === "inactive" && staff.invitation?.status === "pending") {
    staff.invitation.status = "revoked";
    staff.invitation.tokenHash = "";
    staff.invitation.expiresAt = null;
    staff.invitation.revokedAt = new Date();
  }
}

async function saveStaffUpdate(id, salonId, body, session) {
  const staff = await Staff.findOne({ _id: id, salon: salonId }).session(session);
  if (!staff) throw staffUpdateError(404, "STAFF_NOT_FOUND", "Staff member not found");

  if (body.email && body.email !== staff.email) {
    if (staff.user) throw staffUpdateError(409, "STAFF_EMAIL_LINKED", "Email cannot be changed after the staff account is linked.");
    const existingStaff = await Staff.findOne({ salon: salonId, email: body.email, _id: { $ne: staff._id } }).session(session);
    if (existingStaff) throw staffUpdateError(409, "STAFF_EMAIL_CONFLICT", "This email is already used by another staff member");
    const existingUser = await User.findOne({ email: body.email }).select("role").session(session);
    if (existingUser && existingUser.role !== "staff") {
      throw staffUpdateError(409, "STAFF_EMAIL_CONFLICT", "This email already belongs to a non-staff account.");
    }
    if (existingUser && await Staff.exists({ user: existingUser._id, _id: { $ne: staff._id } }).session(session)) {
      throw staffUpdateError(409, "STAFF_EMAIL_CONFLICT", "This staff account is already linked to another staff profile.");
    }
    staff.invitation.tokenHash = "";
    staff.invitation.status = "revoked";
    staff.invitation.revokedAt = new Date();
    staff.invitation.expiresAt = null;
    staff.email = body.email;
  }

  if (body.serviceIds !== undefined) {
    if (!await validateAssignedServices(salonId, body.serviceIds, session)) {
      throw staffUpdateError(400, "STAFF_SERVICE_INVALID", "One or more services do not belong to this salon or are archived.");
    }
    staff.assignedServices = body.serviceIds;
  }

  for (const field of ["name", "phone", "position", "salary", "schedule", "permissions"]) {
    if (body[field] !== undefined) staff[field] = body[field];
  }
  if (body.status !== undefined) await setStaffStatus(staff, body.status, session);
  await staff.save({ session });
  await staff.populate("assignedServices", "name category duration price isAvailable isArchived");
  return staff;
}

async function changeStaff(req, res, body, message) {
  let session;
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid staff identifier." });
    }
    const salon = await ownerSalon(req);
    if (!salon) return res.status(404).json({ success: false, message: "Salon profile not found" });
    const save = () => saveStaffUpdate(req.params.id, salon._id, body, session);
    if (body.status !== undefined) session = await mongoose.startSession();
    const staff = session ? await session.withTransaction(save) : await save();
    return res.status(200).json({ success: true, message, staff: staffResponse(staff) });
  } catch (error) {
    if (error.statusCode) {
      console.warn("Staff update denied", { code: error.code });
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    if (error.code === 11000) return res.status(409).json({ success: false, message: "This email is already used by another staff member." });
    if (error.code === 20 || error.codeName === "IllegalOperation") {
      return res.status(503).json({ success: false, message: "Staff status could not be changed safely. Please try again later." });
    }
    console.error("Staff update failed.");
    return res.status(500).json({ success: false, message: "Server error while updating staff" });
  } finally {
    if (session) await session.endSession();
  }
}

const updateStaff = (req, res) => changeStaff(req, res, req.body, "Staff updated successfully");
const deleteStaff = (req, res) => changeStaff(req, res, { status: "inactive" }, "Staff member deactivated. Appointment history is preserved.");

const resendStaffInvitation = async (req, res) => {
  try {
    const salon = await ownerSalon(req);
    if (!salon) return res.status(404).json({ success: false, message: "Salon profile not found" });
    const staff = await Staff.findOne({ _id: req.params.id, salon: salon._id, status: "active", user: null });
    if (!staff) return res.status(404).json({ success: false, message: "Active unlinked staff profile not found" });
    if (staff.invitation?.status === "accepted") return res.status(409).json({ success: false, message: "This invitation has already been accepted." });

    try {
      await sendInvitation(staff, salon);
    } catch (emailError) {
      const deliveryError = {
        code: emailError.code || "EMAIL_SEND_FAILED",
        message: emailError.message || "The invitation email could not be sent.",
        diagnostic: emailError.diagnostic || {},
      };
      console.warn("Unable to resend staff invitation.");
      if (["INVITATION_NOT_AVAILABLE", "INVITATION_SUPERSEDED", "INVITATION_NOT_PENDING"].includes(emailError.code)) {
        return res.status(409).json({ success: false, code: emailError.code, message: emailError.message });
      }
      return res.status(emailError.code === "EMAIL_NOT_CONFIGURED" || emailError.code === "INVITATION_URL_NOT_CONFIGURED" || emailError.code === "EMAIL_TEST_RECIPIENT_NOT_CONFIGURED" ? 503 : 502).json({
        success: false,
        message: emailError.message || "Unable to send invitation email. Please try again.",
        code: deliveryError.code,
        diagnostic: deliveryError.diagnostic,
      });
    }
    return res.status(200).json({ success: true, message: "Invitation resent successfully." });
  } catch (error) {
    console.error("Resend staff invitation error.");
    return res.status(500).json({ success: false, message: "Server error while resending invitation" });
  }
};

const revokeStaffInvitation = async (req, res) => {
  try {
    const salon = await ownerSalon(req);
    if (!salon) return res.status(404).json({ success: false, message: "Salon profile not found" });
    const staff = await Staff.findOneAndUpdate(
      { _id: req.params.id, salon: salon._id, user: null, "invitation.status": "pending" },
      { $set: { "invitation.status": "revoked", "invitation.tokenHash": "", "invitation.expiresAt": null, "invitation.revokedAt": new Date() } },
      { returnDocument: "after" }
    );
    if (!staff) return res.status(409).json({ success: false, message: "There is no pending invitation to revoke." });
    return res.status(200).json({ success: true, message: "Invitation revoked.", staff: staffResponse(staff) });
  } catch (error) {
    console.error("Revoke staff invitation error.");
    return res.status(500).json({ success: false, message: "Server error while revoking invitation" });
  }
};

const acceptStaffInvitation = async (req, res) => {
  let session;
  const tokenHash = hashInvitationToken(req.body.token);
  let linkedStaff;
  try {
    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      const now = new Date();
      const staff = await Staff.findOne({
        "invitation.tokenHash": tokenHash,
        "invitation.status": "pending",
        "invitation.expiresAt": { $gt: now },
        status: "active",
        user: null,
      }).select("+invitation.tokenHash").session(session);

      if (!staff) {
        const invalidToken = new Error("This invitation is invalid, expired, revoked, or already used.");
        invalidToken.statusCode = 400;
        throw invalidToken;
      }

      const passwordHash = await bcrypt.hash(req.body.password, 12);

      let user = await User.findOne({ email: staff.email }).select("+sessionVersion").session(session);
      if (user && user.role !== "staff") {
        const conflict = new Error("This email already belongs to a non-staff account.");
        conflict.statusCode = 409;
        throw conflict;
      }
      if (user) {
        const linkedProfile = await Staff.findOne({ user: user._id }).session(session);
        if (linkedProfile) {
          const conflict = new Error("This account is already linked to a staff profile.");
          conflict.statusCode = 409;
          throw conflict;
        }
        const generation = sessionGeneration(user.sessionVersion);
        const result = await User.updateOne(
          { _id: user._id, role: "staff", email: staff.email, sessionVersion: sessionGenerationFilter(generation) },
          { $set: { name: staff.name, password: passwordHash, isActive: true, sessionVersion: nextSessionGeneration(generation) }, $unset: { passwordRecovery: 1 } },
          { session }
        );
        if (result.matchedCount !== 1) throw staffUpdateError(409, "STAFF_LINK_CONFLICT", "This staff account could not be linked.");
      } else {
        [user] = await User.create([{
          name: staff.name,
          email: staff.email,
          password: passwordHash,
          role: "staff",
          isActive: true,
        }], { session });
      }

      linkedStaff = await Staff.findOneAndUpdate(
        {
          _id: staff._id,
          salon: staff.salon,
          user: null,
          status: "active",
          "invitation.tokenHash": tokenHash,
          "invitation.status": "pending",
          "invitation.expiresAt": { $gt: now },
        },
        {
          $set: {
            user: user._id,
            "invitation.status": "accepted",
            "invitation.acceptedAt": now,
            "invitation.tokenHash": "",
            "invitation.expiresAt": null,
          },
        },
        { returnDocument: "after", session }
      );
      if (!linkedStaff) {
        const invalidToken = new Error("This invitation is invalid, expired, revoked, or already used.");
        invalidToken.statusCode = 400;
        throw invalidToken;
      }
    });

    return res.status(200).json({
      success: true,
      message: "Invitation accepted. You can now sign in as a staff member.",
      user: { id: linkedStaff.user, role: "staff" },
    });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
    if (error.code === 11000) return res.status(409).json({ success: false, message: "This email or staff account is already linked." });
    console.error("Staff invitation acceptance failed.");
    return res.status(500).json({ success: false, message: "Unable to accept staff invitation." });
  } finally {
    if (session) await session.endSession();
  }
};

const getMyStaffProfile = async (req, res) => {
  try {
    const staff = await Staff.findOne({ _id: req.staffProfile._id, salon: req.staffProfile.salon, user: req.userId, status: "active" })
      .populate({ path: "assignedServices", match: { salon: req.staffProfile.salon }, select: "name category duration price" });
    if (!staff) return denyStaffAccess(res, "STAFF_PROFILE_LINK_CHANGED");
    return res.status(200).json({ success: true, staff: staffSelfProfileResponse(staff) });
  } catch (error) {
    console.error("Get staff profile error.");
    return res.status(500).json({ success: false, message: "Unable to load your staff profile." });
  }
};

const getMyStaffAppointments = async (req, res) => {
  try {
    const appointments = await Appointment.find({
      staff: req.staffProfile._id,
      salon: req.staffProfile.salon,
    })
      .select("+statusHistory")
      .populate("customer", "name")
      .populate({ path: "customerContact", match: { salon: req.staffProfile.salon }, select: "name -_id" })
      .populate("service", "name category")
      .sort({ appointmentDate: 1, startTime: 1 });
    return res.status(200).json({ success: true, count: appointments.length, appointments });
  } catch (error) {
    console.error("Get staff appointments error.");
    return res.status(500).json({ success: false, message: "Unable to load your appointments." });
  }
};

module.exports = {
  createStaff,
  auditStaffLinks,
  getStaff,
  getStaffById,
  updateStaff,
  deleteStaff,
  resendStaffInvitation,
  revokeStaffInvitation,
  acceptStaffInvitation,
  sendInvitation,
  createInvitationToken,
  hashInvitationToken,
  getMyStaffProfile,
  getMyStaffAppointments,
};
