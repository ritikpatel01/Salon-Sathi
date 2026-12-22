process.env.SALONSATHI_RUNTIME = "primary"; // SMTP is mocked in this test process.
const assert = require("node:assert/strict");
const { createHash, createHmac } = require("node:crypto");
const test = require("node:test");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");
const User = require("../src/models/User");
const RevokedSession = require("../src/models/RevokedSession");
const { forgotPassword, verifyPasswordOtp, resetPassword } = require("../src/controllers/passwordRecoveryController");
const { protect } = require("../src/middleware/authMiddleware");
const { forgotPasswordSchema, verifyPasswordOtpSchema, resetPasswordSchema } = require("../src/validations/authValidation");

const userId = "507f1f77bcf86cd799439011";
const email = "recovery@example.test";
const secret = "a".repeat(64);
const fixtureCode = "012345";

function response() {
  return {
    statusCode: 200,
    set(name, value) { this[name] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; this.headersSent = true; return this; },
  };
}

function setEnv(t, values) {
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  t.after(() => {
    for (const key of Object.keys(values)) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
}

function configureMail(t, sendMail, verify = async () => true) {
  setEnv(t, { SMTP_HOST: "smtp.example.test", SMTP_PORT: "587", SMTP_FROM: "mailer@example.test", SMTP_USER: "", SMTP_PASS: "", JWT_SECRET: "unit-test-key" });
  t.mock.method(nodemailer, "createTransport", () => ({ sendMail, verify, close() {} }));
}

const query = (value) => ({
  select() { return this; },
  lean: async () => value,
  then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
});
const digest = (value) => createHmac("sha256", process.env.JWT_SECRET).update(`salonsathi:password-recovery-otp:${email}:${value}`).digest("hex");

test("recovery validates six ASCII digits including leading zero and the bcrypt UTF-8 limit", () => {
  assert.deepEqual(forgotPasswordSchema.parse({ email: " Recover@Example.Test " }), { email: "recover@example.test" });
  assert.equal(verifyPasswordOtpSchema.safeParse({ email, otp: fixtureCode }).success, true);
  assert.equal(verifyPasswordOtpSchema.safeParse({ email, otp: "012345\n" }).success, false);
  assert.equal(verifyPasswordOtpSchema.safeParse({ email, otp: 123456 }).success, false);
  assert.equal(resetPasswordSchema.safeParse({ email, resetAuthorization: `${userId}.${secret}`, password: "valid-password" }).success, false);
  assert.equal(resetPasswordSchema.safeParse({ email, resetAuthorization: secret, password: "é".repeat(37) }).success, false);
  assert.equal(resetPasswordSchema.safeParse({ email, resetAuthorization: secret, password: "é".repeat(36) }).success, true);
});

test("sends only a code, stores a keyed digest, and applies the same response for unknown or cooled-down requests", async (t) => {
  const successLogs = [];
  t.mock.method(console, "info", (...args) => successLogs.push(args));
  const messages = [];
  configureMail(t, async (message) => {
    messages.push(message);
    return { accepted: [message.to], rejected: [] };
  });
  let state = { tokenHash: "legacy-hash", issuedAt: new Date() };
  t.mock.method(User, "findOne", (filter) => query(filter.email === email ? { passwordRecovery: state } : null));
  t.mock.method(User, "findOneAndUpdate", (filter, update) => {
    const cutoff = filter.$or[1]["passwordRecovery.otpIssuedAt"].$lte;
    assert.equal(filter.isActive, true);
    assert.equal(filter.$or[0]["passwordRecovery.otpIssuedAt"].$exists, false);
    if (filter.email !== email || state.otpIssuedAt > cutoff) return query(null);
    state = update.$set.passwordRecovery;
    return query({ _id: userId, email });
  });

  const eligible = response();
  await forgotPassword({ body: { email } }, eligible);
  assert.equal(eligible.statusCode, 202);
  assert.equal(eligible["Cache-Control"], "no-store");
  assert.equal(eligible.body.resendAfterSeconds, 60);
  assert.equal(messages.length, 1);
  const code = messages[0].text.match(/code is ([0-9]{6})/)[1];
  assert.equal(messages[0].to, email);
  assert.doesNotMatch(messages[0].html + messages[0].text, /https?:|<a\s/i);
  assert.equal(state.otpHash, digest(code));
  assert.equal(state.otpExpiresAt - state.otpIssuedAt, 600_000);
  assert.equal(state.attemptsRemaining, 5);
  assert.deepEqual(successLogs, []);

  for (const address of [email, "unknown@example.test"]) {
    const suppressed = response();
    await forgotPassword({ body: { email: address } }, suppressed);
    assert.equal(suppressed.statusCode, eligible.statusCode);
    assert.deepEqual(suppressed.body, eligible.body);
  }
  assert.equal(messages.length, 1);

  state.otpIssuedAt = new Date(Date.now() - 61_000);
  await forgotPassword({ body: { email } }, response());
  assert.equal(messages.length, 2);
  assert.notEqual(state.otpHash, digest(code));
});

test("isolated local SMTP success is logged without recipient or OTP", async (t) => {
  setEnv(t, {
    SALONSATHI_RUNTIME: "isolated", SALONSATHI_LOCAL_SMTP_ENABLED: "true",
    SMTP_HOST: "smtp.invalid", SMTP_PORT: "465", SMTP_SECURE: "true",
    SMTP_USER: "", SMTP_PASS: "", SMTP_FROM: "sender.invalid", JWT_SECRET: "unit-test-key",
  });
  let mail;
  t.mock.method(nodemailer, "createTransport", () => ({
    async verify() {},
    async sendMail(message) { mail = message; return { accepted: [message.to], rejected: [] }; },
    close() {},
  }));
  t.mock.method(User, "findOne", () => query(null));
  t.mock.method(User, "findOneAndUpdate", () => query({ _id: userId, email }));
  const info = t.mock.method(console, "info", () => {});
  await forgotPassword({ body: { email } }, response());
  const deliveredCode = mail.text.match(/code is ([0-9]{6})/)[1];
  const safeLog = JSON.stringify(info.mock.calls.map((call) => call.arguments));
  assert.match(safeLog, /Local SMTP password recovery email accepted/);
  assert.equal(safeLog.includes(deliveredCode), false);
  assert.equal(safeLog.includes(email), false);
});

test("an unavailable SMTP transport is reported for all addresses before account lookup", async (t) => {
  configureMail(t, async () => assert.fail("SMTP send must not be attempted"), async () => {
    throw Object.assign(new Error("private diagnostic"), { code: "EAUTH", responseCode: 535, command: "AUTH PLAIN" });
  });
  const warn = t.mock.method(console, "warn", () => {});
  t.mock.method(User, "findOne", () => assert.fail("Account lookup must not precede the transport check"));
  const responses = [response(), response()];
  await forgotPassword({ body: { email } }, responses[0]);
  await forgotPassword({ body: { email: "unknown@example.test" } }, responses[1]);
  assert.equal(responses[0].statusCode, 503);
  assert.deepEqual(responses[0].body, responses[1].body);
  assert.equal(warn.mock.calls[0].arguments[1].diagnostic.responseCode, 535);
  assert.doesNotMatch(JSON.stringify(warn.mock.calls.map((call) => call.arguments)), /private diagnostic/);
});

test("recipient rejection expires only the unsent generation and logs sanitized SMTP status", async (t) => {
  configureMail(t, async () => {
    throw Object.assign(new Error("raw status must stay private"), {
      code: "EENVELOPE", command: "RCPT TO", responseCode: 550, rejected: [email],
    });
  });
  const warn = t.mock.method(console, "warn", () => {});
  t.mock.method(User, "findOne", () => query(null));
  let issued;
  t.mock.method(User, "findOneAndUpdate", (_filter, update) => {
    issued = update.$set.passwordRecovery;
    return query({ _id: userId, email });
  });
  const invalidate = t.mock.method(User, "updateOne", async (filter, update) => {
    assert.equal(filter["passwordRecovery.otpHash"], issued.otpHash);
    assert.equal(filter["passwordRecovery.otpIssuedAt"], issued.otpIssuedAt);
    assert.ok(update.$set["passwordRecovery.otpExpiresAt"] <= new Date());
  });
  const res = response();
  await forgotPassword({ body: { email } }, res);
  assert.equal(res.statusCode, 202);
  assert.equal(invalidate.mock.callCount(), 1);
  const diagnostic = warn.mock.calls.find(call => call.arguments[1]?.stage === "sendMail")?.arguments[1];
  assert.ok(diagnostic);
  assert.equal(diagnostic.responseCode, 550);
  assert.equal(diagnostic.rejectedCount, 1);
  assert.doesNotMatch(JSON.stringify(diagnostic), /raw status|@example\.test/);
});

test("five wrong attempts exhaust the current code even with concurrent requests", async (t) => {
  setEnv(t, { JWT_SECRET: "unit-test-key" });
  const otpIssuedAt = new Date();
  let attemptsRemaining = 5;
  t.mock.method(User, "findOne", (filter) => {
    assert.equal(filter["passwordRecovery.attemptsRemaining"].$gt, 0);
    assert.ok(filter["passwordRecovery.otpExpiresAt"].$gt instanceof Date);
    return query(attemptsRemaining > 0 ? { _id: userId, passwordRecovery: { otpHash: digest(fixtureCode), otpIssuedAt } } : null);
  });
  t.mock.method(User, "updateOne", async (filter, update) => {
    assert.equal(filter["passwordRecovery.otpIssuedAt"], otpIssuedAt);
    assert.equal(filter["passwordRecovery.otpHash"], digest(fixtureCode));
    assert.equal(filter["passwordRecovery.attemptsRemaining"].$gt, 0);
    assert.equal(update.$inc["passwordRecovery.attemptsRemaining"], -1);
    if (attemptsRemaining > 0) attemptsRemaining--;
    return { modifiedCount: 1 };
  });
  const results = Array.from({ length: 6 }, response);
  await Promise.all(results.map((res) => verifyPasswordOtp({ body: { email, otp: "999999" } }, res)));
  assert.equal(attemptsRemaining, 0);
  assert.ok(results.every((res) => res.statusCode === 400));
  const exhausted = response();
  await verifyPasswordOtp({ body: { email, otp: fixtureCode } }, exhausted);
  assert.equal(exhausted.statusCode, 400);
});

test("verification claims the OTP once and stores only a five-minute reset authorization hash", async (t) => {
  setEnv(t, { JWT_SECRET: "unit-test-key" });
  const otpHash = digest(fixtureCode);
  let issued;
  t.mock.method(User, "findOne", () => query({ _id: userId, passwordRecovery: { otpHash, otpIssuedAt: new Date() } }));
  t.mock.method(User, "updateOne", async (filter, update) => {
    assert.equal(filter["passwordRecovery.otpHash"], otpHash);
    assert.equal(filter["passwordRecovery.resetHash"].$exists, false);
    if (issued) return { modifiedCount: 0 };
    issued = update.$set;
    return { modifiedCount: 1 };
  });
  const attempts = [response(), response()];
  await Promise.all(attempts.map((res) => verifyPasswordOtp({ body: { email, otp: fixtureCode } }, res)));
  assert.deepEqual(attempts.map((res) => res.statusCode).sort(), [200, 400]);
  const { resetAuthorization } = attempts.find((res) => res.statusCode === 200).body;
  assert.equal(issued["passwordRecovery.resetHash"], createHash("sha256").update(resetAuthorization).digest("hex"));
  assert.ok(issued["passwordRecovery.resetExpiresAt"] - new Date() <= 300_000);
  assert.ok(issued["passwordRecovery.resetExpiresAt"] > new Date());
});

test("reset consumes the authorization atomically, hashes the password, and advances the session version", async (t) => {
  const hash = createHash("sha256").update(secret).digest("hex");
  const input = { body: { email, resetAuthorization: secret, password: "new-valid-password" } };
  t.mock.method(User, "findOne", (filter) => {
    assert.equal(filter["passwordRecovery.resetHash"], hash);
    assert.ok(filter["passwordRecovery.resetExpiresAt"].$gt instanceof Date);
    return query({ _id: userId });
  });
  let used = false;
  t.mock.method(User, "updateOne", async (filter, update) => {
    assert.equal(filter.email, email);
    assert.equal(filter.isActive, true);
    assert.equal(filter["passwordRecovery.resetHash"], hash);
    assert.ok(filter["passwordRecovery.resetExpiresAt"].$gt instanceof Date);
    assert.equal(update.$unset.passwordRecovery, 1);
    assert.deepEqual(filter.sessionVersion, { $in: [0, null] });
    assert.equal(update.$set.sessionVersion, 1);
    assert.equal(await bcrypt.compare(input.body.password, update.$set.password), true);
    if (used) return { modifiedCount: 0 };
    used = true;
    return { modifiedCount: 1 };
  });
  const responses = [response(), response()];
  await Promise.all(responses.map((res) => resetPassword(input, res)));
  assert.deepEqual(responses.map((res) => res.statusCode).sort(), [200, 400]);
});

test("protect accepts pre-rollout sessions for unchanged accounts and rejects them after reset", async (t) => {
  setEnv(t, { JWT_SECRET: "unit-test-jwt-key", PORT: "5000" });
  let sessionVersion;
  t.mock.method(User, "findById", () => query({ sessionVersion, isActive: true }));
  t.mock.method(RevokedSession, "findOne", () => ({ lean: async () => null }));
  const legacy = { cookies: { token: jwt.sign({ userId }, process.env.JWT_SECRET, { expiresIn: "1h" }) } };
  await protect(legacy, response(), () => {});
  assert.equal(legacy.userId, userId);
  sessionVersion = null;
  const nullVersion = { cookies: legacy.cookies };
  await protect(nullVersion, response(), () => {});
  assert.equal(nullVersion.userId, userId);
  sessionVersion = 1;
  const expired = response();
  await protect(legacy, expired, () => assert.fail("previous session must be revoked"));
  assert.equal(expired.statusCode, 401);
  const current = { cookies: { token: jwt.sign({ userId, sessionVersion }, process.env.JWT_SECRET, { expiresIn: "1h" }) } };
  await protect(current, response(), () => {});
  assert.equal(current.userId, userId);
});

test("registration, staff provisioning, login and recovery accept the same normalized legacy long address", () => {
  const { registerSchema, loginSchema } = require("../src/validations/authValidation");
  const { createStaffSchema } = require("../src/validations/staffValidation");
  const legacyAddress = "a".repeat(250) + "@example.test";
  const submitted = `  ${legacyAddress.toUpperCase()}  `;
  const password = "synthetic-password";
  for (const [schema, fields] of [
    [registerSchema, { name: "Fixture", password }],
    [createStaffSchema, { name: "Fixture", phone: "5550123", position: "Fixture" }],
    [loginSchema, { password }],
    [forgotPasswordSchema, {}],
    [verifyPasswordOtpSchema, { otp: fixtureCode }],
    [resetPasswordSchema, { resetAuthorization: secret, password }],
  ]) {
    assert.equal(schema.parse({ ...fields, email: submitted }).email, legacyAddress);
  }
});

test("password recovery normalizes a stored null session version before incrementing it", async (t) => {
  t.mock.method(User, "findOne", () => query({ _id: userId, sessionVersion: null }));
  t.mock.method(User, "updateOne", async (filter, update) => {
    assert.deepEqual(filter.sessionVersion, { $in: [0, null] });
    assert.equal(update.$set.sessionVersion, 1);
    return { modifiedCount: 1 };
  });
  const res = response();
  await resetPassword({ body: { email, resetAuthorization: secret, password: "synthetic-password" } }, res);
  assert.equal(res.statusCode, 200);
});
