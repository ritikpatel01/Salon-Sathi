process.env.SALONSATHI_RUNTIME = "primary"; // SMTP is mocked in this test process.
const assert = require("node:assert/strict");
const test = require("node:test");
const nodemailer = require("nodemailer");
const Staff = require("../src/models/Staff");
const User = require("../src/models/User");
const Salon = require("../src/models/Salon");
const controller = require("../src/controllers/staffController");

const envKeys = ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_USER", "SMTP_PASS", "SMTP_FROM", "FRONTEND_URL"];
const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
const originalTransport = nodemailer.createTransport;
const originalStaff = { findOne: Staff.findOne, findOneAndUpdate: Staff.findOneAndUpdate, findById: Staff.findById, create: Staff.create, updateOne: Staff.updateOne };
const originalUser = User.findOne;
const originalSalon = Salon.findOne;

const setEmailEnvironment = () => {
  process.env.SMTP_HOST = "smtp.test.invalid";
  process.env.SMTP_PORT = "587";
  process.env.SMTP_SECURE = "false";
  process.env.SMTP_USER = "mailer@example.test";
  process.env.SMTP_PASS = "test-secret-value";
  process.env.SMTP_FROM = "mailer@example.test";
  process.env.FRONTEND_URL = "https://salon.example.test";
};

const responseRecorder = () => {
  let status;
  let body;
  return {
    res: { status(code) { status = code; return this; }, json(value) { body = value; return this; } },
    get: () => ({ status, body }),
  };
};

const staffRecord = () => ({
  _id: "staff-record-id",
  salon: "salon-record-id",
  name: "Test Staff",
  email: "recipient@example.test",
  status: "active",
  user: null,
  invitation: { status: "pending", tokenHash: "", expiresAt: null, invitedAt: null, lastSentAt: null, acceptedAt: null, revokedAt: null },
});

const restore = () => {
  nodemailer.createTransport = originalTransport;
  Object.assign(Staff, originalStaff);
  User.findOne = originalUser;
  Salon.findOne = originalSalon;
  for (const key of envKeys) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
};

test("resend controller returns an accurate recipient rejection and does not mark it sent", async () => {
  setEmailEnvironment();
  const staff = staffRecord();
  let timestampUpdated = false;
  Staff.findOne = async () => staff;
  Staff.findOneAndUpdate = async (_filter, update) => {
    staff.invitation.status = update.$set["invitation.status"];
    staff.invitation.tokenHash = update.$set["invitation.tokenHash"];
    staff.invitation.expiresAt = update.$set["invitation.expiresAt"];
    return staff;
  };
  Staff.updateOne = async () => { timestampUpdated = true; return { matchedCount: 1 }; };
  Salon.findOne = async () => ({ _id: staff.salon, salonName: "Test Salon" });
  nodemailer.createTransport = () => ({ sendMail: async () => ({ accepted: [], rejected: [staff.email] }) });
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const response = responseRecorder();
    await controller.resendStaffInvitation({ userId: "owner-id", params: { id: staff._id } }, response.res);
    assert.equal(response.get().status, 502);
    assert.equal(response.get().body.code, "EMAIL_RECIPIENT_REJECTED");
    assert.match(response.get().body.message, /rejected the invitation recipient/);
    assert.notEqual(response.get().body.message, "Invitation resent successfully.");
    assert.equal(timestampUpdated, false);
  } finally {
    console.warn = originalWarn;
    restore();
  }
});

test("resend controller reports a superseded invitation when its hash no longer matches", async () => {
  setEmailEnvironment();
  const staff = staffRecord();
  Staff.findOne = (filter) => {
    if (filter.salon) return Promise.resolve(staff);
    return { select() { return this; }, lean: async () => ({ ...staff, invitation: { ...staff.invitation, tokenHash: "newer-request-hash" } }) };
  };
  Staff.findOneAndUpdate = async (_filter, update) => {
    staff.invitation.status = update.$set["invitation.status"];
    staff.invitation.tokenHash = update.$set["invitation.tokenHash"];
    staff.invitation.expiresAt = update.$set["invitation.expiresAt"];
    return staff;
  };
  Staff.updateOne = async () => ({ matchedCount: 0 });
  Salon.findOne = async () => ({ _id: staff.salon, salonName: "Test Salon" });
  nodemailer.createTransport = () => ({
    sendMail: async () => {
      staff.invitation.tokenHash = "newer-request-hash";
      return { accepted: [staff.email], rejected: [] };
    },
  });
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const response = responseRecorder();
    await controller.resendStaffInvitation({ userId: "owner-id", params: { id: staff._id } }, response.res);
    assert.equal(response.get().status, 409);
    assert.equal(response.get().body.code, "INVITATION_SUPERSEDED");
    assert.match(response.get().body.message, /superseded by a newer resend/);
  } finally {
    console.warn = originalWarn;
    restore();
  }
});

test("create controller identifies invitation failure without claiming delivery", async () => {
  setEmailEnvironment();
  const staff = staffRecord();
  Staff.findOne = async () => null;
  Staff.create = async (profile) => Object.assign(staff, profile);
  Staff.findOneAndUpdate = async () => staff;
  Staff.findById = () => ({ populate: async () => staff });
  Staff.updateOne = async () => ({ matchedCount: 1 });
  User.findOne = () => ({ select: async () => null });
  Salon.findOne = async () => ({ _id: staff.salon, salonName: "Test Salon" });
  nodemailer.createTransport = () => ({ sendMail: async () => { throw Object.assign(new Error("hidden error"), { code: "ETIMEDOUT" }); } });
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const response = responseRecorder();
    await controller.createStaff({
      userId: "owner-id",
      body: { name: staff.name, email: staff.email, phone: "1234567890", position: "Stylist", salary: 0, serviceIds: [], schedule: {} },
    }, response.res);
    assert.equal(response.get().status, 201);
    assert.equal(response.get().body.invitationSent, false);
    assert.equal(response.get().body.invitationError.code, "ETIMEDOUT");
    assert.match(response.get().body.message, /SMTP server could not send the message/);
    assert.equal(response.get().body.message.includes("hidden error"), false);
  } finally {
    console.warn = originalWarn;
    restore();
  }
});

test.after(restore);
