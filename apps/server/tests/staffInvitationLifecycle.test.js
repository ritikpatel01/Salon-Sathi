const assert = require("node:assert/strict");
const test = require("node:test");
const mongoose = require("mongoose");
const Staff = require("../src/models/Staff");
const User = require("../src/models/User");
const Salon = require("../src/models/Salon");

const controller = require("../src/controllers/staffController");

const makeFixture = () => {
  const staff = {
    _id: "staff-test-id",
    salon: "salon-test-id",
    user: null,
    status: "active",
    name: "Test Employee",
    email: "employee@example.test",
    invitation: {
      status: "pending",
      tokenHash: "",
      expiresAt: null,
      invitedAt: null,
      lastSentAt: null,
      acceptedAt: null,
      revokedAt: null,
    },
  };
  const salon = { _id: "salon-test-id", salonName: "Test Salon" };
  const users = [];
  const original = {
    startSession: mongoose.startSession,
    staffFindOne: Staff.findOne,
    staffFindOneAndUpdate: Staff.findOneAndUpdate,
    staffUpdateOne: Staff.updateOne,
    userFindOne: User.findOne,
    userCreate: User.create,
    userUpdate: User.updateOne,
    salonFindOne: Salon.findOne,
  };
  let failUserCreate = false;

  const matches = (filter) => {
    if (filter._id && filter._id !== staff._id) return false;
    if (filter.salon && filter.salon !== staff.salon) return false;
    if (filter.status && filter.status !== staff.status) return false;
    if (filter.user === null && staff.user !== null) return false;
    if (filter.user && filter.user !== staff.user) return false;
    const hash = filter["invitation.tokenHash"];
    if (hash !== undefined && hash !== staff.invitation.tokenHash) return false;
    const invitationStatus = filter["invitation.status"];
    if (typeof invitationStatus === "string" && invitationStatus !== staff.invitation.status) return false;
    if (invitationStatus?.$ne === "accepted" && staff.invitation.status === "accepted") return false;
    const expiry = filter["invitation.expiresAt"];
    if (expiry?.$gt && !(staff.invitation.expiresAt > expiry.$gt)) return false;
    return true;
  };
  const query = (resolve) => ({
    select() { return this; },
    lean() { return Promise.resolve(resolve()); },
    session() { return Promise.resolve(resolve()); },
    then(resolvePromise, rejectPromise) { return Promise.resolve(resolve()).then(resolvePromise, rejectPromise); },
  });
  const assign = (target, updates) => {
    for (const [path, value] of Object.entries(updates.$set || {})) {
      const parts = path.split(".");
      const key = parts.pop();
      const parent = parts.reduce((current, part) => current[part], target);
      parent[key] = value;
    }
  };

  Staff.findOne = (filter) => query(() => matches(filter) ? staff : null);
  Staff.findOneAndUpdate = async (filter, updates) => {
    if (!matches(filter)) return null;
    assign(staff, updates);
    return staff;
  };
  Staff.updateOne = async (filter, updates) => {
    if (!matches(filter)) return { matchedCount: 0 };
    assign(staff, updates);
    return { matchedCount: 1 };
  };
  User.findOne = (filter) => query(() => users.find((user) => user.email === filter.email) || null);
  User.create = async (records) => {
    if (failUserCreate) {
      failUserCreate = false;
      throw new Error("simulated user write failure");
    }
    const user = { _id: "user-test-id", ...records[0], save: async () => {} };
    users.push(user);
    return [user];
  };
  User.updateOne = async (filter, update, options) => {
    assert.ok(options.session);
    assert.ok(filter.sessionVersion !== undefined);
    const user = users.find(({ _id, role, email }) => _id === filter._id && role === filter.role && email === filter.email);
    if (!user) return { matchedCount: 0 };
    Object.assign(user, update.$set);
    delete user.passwordRecovery;
    return { matchedCount: 1 };
  };
  Salon.findOne = async () => salon;
  mongoose.startSession = async () => ({
    withTransaction: async (callback) => {
      const originalStaff = structuredClone(staff);
      const originalUsers = users.map((user) => ({ ...user }));
      try {
        await callback();
      } catch (error) {
        Object.assign(staff, originalStaff);
        users.splice(0, users.length, ...originalUsers);
        throw error;
      }
    },
    endSession: async () => {},
  });

  return {
    staff,
    salon,
    users,
    failNextUserCreate: () => { failUserCreate = true; },
    restore: () => {
      mongoose.startSession = original.startSession;
      Staff.findOne = original.staffFindOne;
      Staff.findOneAndUpdate = original.staffFindOneAndUpdate;
      Staff.updateOne = original.staffUpdateOne;
      User.findOne = original.userFindOne;
      User.create = original.userCreate;
      User.updateOne = original.userUpdate;
      Salon.findOne = original.salonFindOne;
    },
  };
};

const captureInvitation = (fixture) => {
  let latestUrl;
  const send = async () => fixture.staff;
  return {
    get url() { return latestUrl; },
    mailer: async ({ invitationUrl }) => { latestUrl = invitationUrl; return { success: true, acceptedCount: 1 }; },
    send,
  };
};

const accept = async (token) => {
  let status;
  let body;
  const res = {
    status(code) { status = code; return this; },
    json(value) { body = value; return this; },
  };
  await controller.acceptStaffInvitation({ body: { token, password: "test-password-123" } }, res);
  return { status, body };
};

const issueInvitation = async (fixture, mailer) => {
  const previousFrontendUrl = process.env.FRONTEND_URL;
  process.env.FRONTEND_URL = "http://localhost:5173";
  try {
    await controller.sendInvitation(fixture.staff, fixture.salon, mailer);
  } finally {
    if (previousFrontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = previousFrontendUrl;
  }
};

test("new invitation accepts the exact emailed token whose hash was persisted", async () => {
  const fixture = makeFixture();
  try {
    let emailedUrl;
    await issueInvitation(fixture, async ({ invitationUrl }) => { emailedUrl = invitationUrl; return { success: true, acceptedCount: 1 }; });
    const token = new URL(emailedUrl).pathname.split("/").at(-1);
    assert.equal(fixture.staff.invitation.tokenHash, controller.hashInvitationToken(token));
    assert.equal(fixture.staff.invitation.status, "pending");
    const result = await accept(token);
    assert.equal(result.status, 200);
    assert.equal(fixture.staff.invitation.status, "accepted");
  } finally { fixture.restore(); }
});

test("a resent invitation accepts only the newest emailed token", async () => {
  const fixture = makeFixture();
  try {
    let oldUrl;
    let latestUrl;
    await issueInvitation(fixture, async ({ invitationUrl }) => { oldUrl = invitationUrl; return { success: true, acceptedCount: 1 }; });
    await issueInvitation(fixture, async ({ invitationUrl }) => { latestUrl = invitationUrl; return { success: true, acceptedCount: 1 }; });
    const oldToken = new URL(oldUrl).pathname.split("/").at(-1);
    const latestToken = new URL(latestUrl).pathname.split("/").at(-1);
    assert.notEqual(controller.hashInvitationToken(oldToken), fixture.staff.invitation.tokenHash);
    assert.equal(controller.hashInvitationToken(latestToken), fixture.staff.invitation.tokenHash);
    assert.equal((await accept(oldToken)).status, 400);
    assert.equal((await accept(latestToken)).status, 200);
  } finally { fixture.restore(); }
});

test("a concurrent older resend reports superseded after a newer resend succeeds", async () => {
  const fixture = makeFixture();
  let releaseOlderSend;
  let olderSendStarted;
  const olderStarted = new Promise((resolve) => { olderSendStarted = resolve; });
  const olderSendGate = new Promise((resolve) => { releaseOlderSend = resolve; });
  try {
    const olderRequest = issueInvitation(fixture, async () => {
      olderSendStarted();
      await olderSendGate;
      return { success: true, acceptedCount: 1 };
    });
    await olderStarted;
    await issueInvitation(fixture, async () => ({ success: true, acceptedCount: 1 }));
    releaseOlderSend();

    await assert.rejects(olderRequest, (error) => {
      assert.equal(error.code, "INVITATION_SUPERSEDED");
      assert.equal(error.statusCode, 409);
      return true;
    });
    assert.equal(fixture.staff.invitation.status, "pending");
    assert.ok(fixture.staff.invitation.lastSentAt instanceof Date);
  } finally {
    releaseOlderSend();
    fixture.restore();
  }
});

test("expired invitation is rejected", async () => {
  const fixture = makeFixture();
  try {
    let emailedUrl;
    await issueInvitation(fixture, async ({ invitationUrl }) => { emailedUrl = invitationUrl; return { success: true, acceptedCount: 1 }; });
    fixture.staff.invitation.expiresAt = new Date(Date.now() - 1000);
    assert.equal((await accept(new URL(emailedUrl).pathname.split("/").at(-1))).status, 400);
  } finally { fixture.restore(); }
});

test("revoked invitation is rejected", async () => {
  const fixture = makeFixture();
  try {
    let emailedUrl;
    await issueInvitation(fixture, async ({ invitationUrl }) => { emailedUrl = invitationUrl; return { success: true, acceptedCount: 1 }; });
    const token = new URL(emailedUrl).pathname.split("/").at(-1);
    fixture.staff.invitation.status = "revoked";
    fixture.staff.invitation.tokenHash = "";
    assert.equal((await accept(token)).status, 400);
  } finally { fixture.restore(); }
});

test("reused invitation is rejected after first acceptance", async () => {
  const fixture = makeFixture();
  try {
    let emailedUrl;
    await issueInvitation(fixture, async ({ invitationUrl }) => { emailedUrl = invitationUrl; return { success: true, acceptedCount: 1 }; });
    const token = new URL(emailedUrl).pathname.split("/").at(-1);
    assert.equal((await accept(token)).status, 200);
    assert.equal((await accept(token)).status, 400);
  } finally { fixture.restore(); }
});

test("failed acceptance leaves the invitation available for a later attempt", async () => {
  const fixture = makeFixture();
  try {
    let emailedUrl;
    await issueInvitation(fixture, async ({ invitationUrl }) => { emailedUrl = invitationUrl; return { success: true, acceptedCount: 1 }; });
    const token = new URL(emailedUrl).pathname.split("/").at(-1);
    fixture.failNextUserCreate();
    assert.equal((await accept(token)).status, 500);
    assert.equal(fixture.staff.invitation.status, "pending");
    assert.equal(fixture.staff.invitation.tokenHash, controller.hashInvitationToken(token));
    assert.equal((await accept(token)).status, 200);
  } finally { fixture.restore(); }
});


test("acceptance for an existing unlinked staff identity replaces credentials and invalidates prior recovery and sessions", async () => {
  const fixture = makeFixture();
  const invitation = captureInvitation(fixture);
  const user = {
    _id: "existing-staff-user", email: fixture.staff.email, role: "staff", isActive: false,
    sessionVersion: 3, passwordRecovery: { attemptsRemaining: 2 },
  };
  fixture.users.push(user);
  try {
    await issueInvitation(fixture, invitation.mailer);
    const token = new URL(invitation.url).pathname.split("/").at(-1);
    const result = await accept(token);
    assert.equal(result.status, 200);
    assert.equal(fixture.staff.user, user._id);
    assert.equal(user.sessionVersion, 4);
    assert.equal(user.passwordRecovery, undefined);
    assert.equal(user.isActive, true);
    const bcrypt = require("bcryptjs");
    assert.equal(await bcrypt.compare("test-password-123", user.password), true);
    assert.deepEqual(Object.keys(result.body.user).sort(), ["id", "role"]);
  } finally {
    fixture.restore();
  }
});
