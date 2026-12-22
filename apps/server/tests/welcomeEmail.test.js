const assert = require("node:assert/strict");
const test = require("node:test");
const bcrypt = require("bcryptjs");
const User = require("../src/models/User");
const emailService = require("../src/services/emailService");
const { registerUser } = require("../src/controllers/authController");

function mockRegistration(t) {
  t.mock.method(User, "findOne", async () => null);
  t.mock.method(bcrypt, "hash", async () => "fixture-hash");
  t.mock.method(User, "create", async (data) => ({ _id: "new-user", ...data }));
}

function response() {
  return {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test("customer registration sends a welcome email asynchronously and keeps email failure non-blocking", async (t) => {
  mockRegistration(t);
  const sent = [];
  t.mock.method(emailService, "sendWelcomeEmail", async (message) => {
    sent.push(message);
    throw new Error("private transport details");
  });
  const warnings = [];
  t.mock.method(console, "warn", (...args) => warnings.push(args));

  const res = response();
  await registerUser({ body: { name: "New Customer", email: "Customer@example.test", password: "fixture-password", role: "customer" } }, res);

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.success, true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(sent, [{ email: "customer@example.test", name: "New Customer" }]);
  assert.deepEqual(warnings, [["Welcome email delivery failed.", { category: "UNEXPECTED_ERROR" }]]);
});

test("non-customer registrations do not receive the customer welcome email", async (t) => {
  mockRegistration(t);
  const send = t.mock.method(emailService, "sendWelcomeEmail", async () => ({ success: true }));
  const res = response();
  await registerUser({ body: { name: "Salon Owner", email: "owner@example.test", password: "fixture-password", role: "salonOwner" } }, res);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(res.statusCode, 201);
  assert.equal(send.mock.callCount(), 0);
});
