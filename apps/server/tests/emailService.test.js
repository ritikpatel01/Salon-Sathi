process.env.SALONSATHI_RUNTIME = "primary"; // SMTP is mocked in this test process.
const assert = require("node:assert/strict");
const test = require("node:test");
const nodemailer = require("nodemailer");
const { startupPolicy } = require("../src/bootstrap/startupPolicy");
const { configureEmail, sendAppointmentStatusUpdate, sendPasswordRecoveryCode, sendStaffInvitation, sendWelcomeEmail, sendTestEmail, verifyRecoveryTransport } = require("../src/services/emailService");

const envKeys = ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_USER", "SMTP_PASS", "SMTP_FROM", "EMAIL_TEST_RECIPIENT"];
const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
const originalCreateTransport = nodemailer.createTransport;
process.env.SMTP_HOST = "smtp.test.invalid";
process.env.SMTP_PORT = "587";
process.env.SMTP_SECURE = "false";
process.env.SMTP_USER = "mailer@example.test";
process.env.SMTP_PASS = "test-secret-value";
process.env.SMTP_FROM = "mailer@example.test";

const invitation = {
  email: "recipient@example.test",
  name: "Test Staff",
  salonName: "Test Salon",
  invitationUrl: "https://salon.example.test/staff/invite/placeholder",
};

test("email service reports an explicitly accepted invitation recipient", async () => {
  let mail;
  nodemailer.createTransport = () => ({
    sendMail: async (message) => {
      mail = message;
      return { accepted: [message.to], rejected: [], messageId: "message-id" };
    },
  });
  const result = await sendStaffInvitation(invitation);
  assert.equal(result.success, true);
  assert.equal(result.status, "accepted_by_smtp");
  assert.equal(result.acceptedCount, 1);
  assert.equal(mail.to, invitation.email);
});

test("welcome email uses SalonSathi branding and escapes the customer's name", async () => {
  let mail;
  nodemailer.createTransport = () => ({
    sendMail: async (message) => { mail = message; return { accepted: [message.to], rejected: [] }; },
  });
  const result = await sendWelcomeEmail({ email: "customer@example.test", name: "<Customer>" });
  assert.equal(result.success, true);
  assert.equal(mail.to, "customer@example.test");
  assert.equal(mail.subject, "Welcome to the SalonSathi family!");
  assert.match(mail.text, /bookings, team, and day-to-day work/);
  assert.match(mail.html, /&lt;Customer&gt;/);
  assert.doesNotMatch(mail.html, /<Customer>/);
});

test("welcome email clearly reports when isolated local SMTP is disabled", async () => {
  const originalWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args);
  const restore = configureEmail(startupPolicy({ SALONSATHI_RUNTIME: "isolated" }));
  try {
    const result = await sendWelcomeEmail({ email: "customer@example.test", name: "Customer" });
    assert.equal(result.success, false);
    assert.equal(result.error.code, "LOCAL_SMTP_DISABLED");
    assert.deepEqual(warnings, [["Welcome email delivery skipped.", { category: "LOCAL_SMTP_DISABLED" }]]);
  } finally {
    console.warn = originalWarn;
    restore();
  }
});

test("appointment status email uses the configured transport and appointment details", async () => {
  let mail;
  nodemailer.createTransport = () => ({
    sendMail: async (message) => { mail = message; return { accepted: [message.to], rejected: [] }; },
  });
  const result = await sendAppointmentStatusUpdate({
    email: "customer@example.test", name: "Test Customer", salonName: "Test Salon",
    appointmentDate: new Date("2030-02-03T00:00:00.000Z"), startTime: "11:15", status: "confirmed",
  });
  assert.equal(result.success, true);
  assert.equal(mail.to, "customer@example.test");
  assert.match(mail.subject, /Appointment confirmed/);
  assert.match(mail.text, /February 3, 2030 at 11:15/);
  assert.match(mail.html, /Test Salon/);
});

test("appointment email transport failure returns a failure without throwing", async () => {
  nodemailer.createTransport = () => ({ sendMail: async () => { throw Object.assign(new Error("offline"), { code: "ECONNECTION" }); } });
  const result = await sendAppointmentStatusUpdate({
    email: "customer@example.test", name: "Test Customer", salonName: "Test Salon",
    appointmentDate: new Date("2030-02-03T00:00:00.000Z"), startTime: "11:15", status: "cancelled",
  });
  assert.equal(result.success, false);
  assert.equal(result.error.code, "ECONNECTION");
});

test("email service reports a rejected invitation recipient", async () => {
  nodemailer.createTransport = () => ({ sendMail: async (message) => ({ accepted: [], rejected: [message.to] }) });
  const result = await sendStaffInvitation(invitation);
  assert.equal(result.success, false);
  assert.equal(result.error.code, "EMAIL_RECIPIENT_REJECTED");
  assert.equal(result.rejectedCount, 1);
});

test("email service fails when Nodemailer returns no accepted recipients", async () => {
  nodemailer.createTransport = () => ({ sendMail: async () => ({ accepted: [], rejected: [] }) });
  const result = await sendStaffInvitation(invitation);
  assert.equal(result.success, false);
  assert.equal(result.error.code, "EMAIL_NO_ACCEPTED_RECIPIENTS");
});

test("SMTP send exceptions return sanitized diagnostics", async () => {
  const originalWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args);
  nodemailer.createTransport = () => ({
    sendMail: async () => {
      const error = new Error("Authentication failed for test-secret-value at mailer@example.test");
      error.code = "EAUTH";
      error.responseCode = 535;
      error.command = "AUTH PLAIN";
      error.syscall = "connect";
      error.address = "203.0.113.10";
      error.port = 465;
      throw error;
    },
  });
  try {
    const result = await sendStaffInvitation(invitation);
    assert.equal(result.success, false);
    assert.equal(result.error.code, "EAUTH");
    assert.equal(result.error.diagnostic.responseCode, 535);
    assert.equal(result.error.diagnostic.safeMessage, "SMTP authentication failed.");
    assert.equal(result.error.diagnostic.syscall, "connect");
    assert.equal(result.error.diagnostic.address, "203.0.113.10");
    assert.equal(result.error.diagnostic.port, 465);
    assert.equal(JSON.stringify(result).includes("test-secret-value"), false);
    assert.equal(JSON.stringify(result).includes("mailer@example.test"), false);
    assert.equal(warnings[0][0], "SMTP message delivery failed.");
    assert.deepEqual(warnings[0][1], {
      stage: "sendMail", name: "Error", code: "EAUTH", originalCode: undefined, guardReason: undefined,
      message: "SMTP authentication failed.",
      responseCode: 535, command: "AUTH",
      syscall: "connect", address: "203.0.113.10", port: 465, acceptedCount: 0, rejectedCount: 0,
    });
    assert.equal(JSON.stringify(warnings).includes("test-secret-value"), false);
    assert.equal(JSON.stringify(warnings).includes("mailer@example.test"), false);
  } finally {
    console.warn = originalWarn;
  }
});

test("email service preserves only sanitized local network guard diagnostics", async () => {
  const originalWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args);
  nodemailer.createTransport = () => ({
    sendMail: async () => {
      const error = new Error("Managed local network guard refused the SMTP connection.");
      error.name = "LocalNetworkGuardError";
      error.code = "ECONNECTION";
      error.originalCode = "LOCAL_SMTP_GUARD_DENIED";
      error.guardReason = "smtp-tls-handshake-state-invalid";
      throw error;
    },
  });
  try {
    const result = await sendStaffInvitation(invitation);
    assert.equal(result.error.code, "ECONNECTION");
    assert.deepEqual(result.error.diagnostic, {
      name: "LocalNetworkGuardError", originalCode: "LOCAL_SMTP_GUARD_DENIED",
      guardReason: "smtp-tls-handshake-state-invalid",
      safeMessage: "Local network guard rejected SMTP connection (smtp-tls-handshake-state-invalid).",
      responseCode: undefined, command: undefined,
      syscall: undefined, address: undefined, port: undefined,
    });
    assert.deepEqual(warnings[0][1], {
      stage: "sendMail", name: "LocalNetworkGuardError", code: "ECONNECTION",
      originalCode: "LOCAL_SMTP_GUARD_DENIED", guardReason: "smtp-tls-handshake-state-invalid",
      message: "Local network guard rejected SMTP connection (smtp-tls-handshake-state-invalid).",
      responseCode: undefined, command: undefined, syscall: undefined, address: undefined,
      port: undefined, acceptedCount: 0, rejectedCount: 0,
    });
  } finally {
    console.warn = originalWarn;
  }
});

test("manual test mailer sends only to EMAIL_TEST_RECIPIENT", async () => {
  process.env.EMAIL_TEST_RECIPIENT = "test-recipient@example.test";
  let mail;
  nodemailer.createTransport = () => ({
    sendMail: async (message) => {
      mail = message;
      return { accepted: [message.to], rejected: [] };
    },
  });
  const result = await sendTestEmail();
  assert.equal(result.success, true);
  assert.equal(mail.to, "test-recipient@example.test");
});

test("password recovery OTP is logged in isolated mode and never in primary or production mode", async () => {
  const crypto = require("node:crypto");
  const originalInfo = console.info;
  const originalRuntime = process.env.SALONSATHI_RUNTIME;
  const code = () => String(crypto.randomInt(1_000_000)).padStart(6, "0");
  const lines = [];
  console.info = (...args) => lines.push(args);
  nodemailer.createTransport = () => ({
    sendMail: async (message) => ({ accepted: [message.to], rejected: [] }),
  });
  try {
    process.env.SALONSATHI_RUNTIME = "isolated";
    let restore = configureEmail(startupPolicy({ SALONSATHI_RUNTIME: "isolated" }));
    const isolatedCode = code();
    await sendPasswordRecoveryCode({ email: crypto.randomBytes(12).toString("hex"), code: isolatedCode, expiresInMinutes: 10 });
    restore();
    assert.equal(lines.length, 1);
    assert.equal(lines[0][0], "SalonSathi isolated password recovery OTP");
    assert.deepEqual(lines[0][1], { code: isolatedCode, expiresInMinutes: 10 });

    lines.length = 0;
    process.env.SALONSATHI_RUNTIME = "primary";
    for (const nodeEnv of ["development", "production"]) {
      restore = configureEmail(startupPolicy({ SALONSATHI_RUNTIME: "primary", NODE_ENV: nodeEnv }));
      await sendPasswordRecoveryCode({ email: crypto.randomBytes(12).toString("hex"), code: code(), expiresInMinutes: 10 });
      restore();
    }
    assert.deepEqual(lines, []);
  } finally {
    console.info = originalInfo;
    if (originalRuntime === undefined) delete process.env.SALONSATHI_RUNTIME;
    else process.env.SALONSATHI_RUNTIME = originalRuntime;
    // Clear any provider installed if an assertion or mocked send failed.
    configureEmail(startupPolicy({ SALONSATHI_RUNTIME: "primary" }))();
  }
});

test("isolated local SMTP opt-in uses Nodemailer and suppresses OTP logging", async () => {
  const crypto = require("node:crypto");
  const originalInfo = console.info;
  const originalRuntime = process.env.SALONSATHI_RUNTIME;
  const originalLocalSmtp = process.env.SALONSATHI_LOCAL_SMTP_ENABLED;
  const previousSmtp = Object.fromEntries(envKeys.slice(0, 6).map((key) => [key, process.env[key]]));
  const randomValue = () => crypto.randomBytes(18).toString("hex");
  const smtp = {
    SMTP_HOST: "smtp.invalid", SMTP_PORT: "465", SMTP_SECURE: "true",
    SMTP_USER: randomValue(), SMTP_PASS: randomValue(), SMTP_FROM: randomValue(),
  };
  const logs = [];
  let transportCount = 0;
  let sendCount = 0;
  console.info = (...args) => logs.push(args);
  process.env.SALONSATHI_RUNTIME = "isolated";
  Object.assign(process.env, smtp, { SALONSATHI_LOCAL_SMTP_ENABLED: "true" });
  nodemailer.createTransport = (options) => {
    transportCount++;
    assert.equal(options.host, smtp.SMTP_HOST);
    assert.equal(options.port, Number(smtp.SMTP_PORT));
    assert.equal(options.secure, true);
    assert.equal(options.family, 4);
    assert.equal(options.tls.family, 4);
    assert.equal(options.tls.rejectUnauthorized, true);
    return {
      async verify() {},
      async sendMail(message) { sendCount++; return { accepted: [message.to], rejected: [] }; },
      close() {},
    };
  };
  try {
    const policy = startupPolicy({ SALONSATHI_RUNTIME: "isolated", SALONSATHI_LOCAL_SMTP_ENABLED: "true", ...smtp });
    const restore = configureEmail(policy);
    assert.equal((await verifyRecoveryTransport()).success, true);
    const code = String(crypto.randomInt(1_000_000)).padStart(6, "0");
    assert.equal((await sendPasswordRecoveryCode({ email: randomValue(), code, expiresInMinutes: 10 })).success, true);
    assert.equal(transportCount, 2);
    assert.equal(sendCount, 1);
    assert.deepEqual(logs, []);
    restore();
  } finally {
    console.info = originalInfo;
    if (originalRuntime === undefined) delete process.env.SALONSATHI_RUNTIME;
    else process.env.SALONSATHI_RUNTIME = originalRuntime;
    if (originalLocalSmtp === undefined) delete process.env.SALONSATHI_LOCAL_SMTP_ENABLED;
    else process.env.SALONSATHI_LOCAL_SMTP_ENABLED = originalLocalSmtp;
    for (const [key, value] of Object.entries(previousSmtp)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test.after(() => {
  nodemailer.createTransport = originalCreateTransport;
  for (const key of envKeys) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});
