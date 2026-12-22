const assert = require("node:assert/strict");
const test = require("node:test");
const bcrypt = require("bcryptjs");
const User = require("../src/models/User");
const { updateLanguage, changePassword, getMe } = require("../src/controllers/authController");
const { languagePreferenceSchema, changePasswordSchema } = require("../src/validations/authValidation");

const userId = "507f1f77bcf86cd799439011";
const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, set(name, value) { this[name] = value; return this; }, json(body) { this.body = body; return this; } });
const passwordQuery = (value) => ({ select() { return this; }, then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } });

test("language preference accepts only the supported strict enum and User defaults to English", () => {
  assert.deepEqual(languagePreferenceSchema.parse({ preferredLanguage: "ne" }), { preferredLanguage: "ne" });
  assert.equal(languagePreferenceSchema.safeParse({ preferredLanguage: "fr" }).success, false);
  assert.equal(languagePreferenceSchema.safeParse({ preferredLanguage: "hi", userId }).success, false);
  assert.equal(User.schema.path("preferredLanguage").defaultValue, "en");
});

test("language preference writes only the authenticated identity and /auth/me is sanitized", async (t) => {
  let filter;
  t.mock.method(User, "updateOne", async (query, update) => { filter = query; assert.deepEqual(update, { $set: { preferredLanguage: "hi" } }); return { modifiedCount: 1 }; });
  const req = { userId, body: { preferredLanguage: "hi", userId: "507f191e810c19729de860ea" }, authUser: { _id: userId, name: "Owner", email: "owner@example.test", role: "salonOwner", isActive: true, createdAt: new Date(), password: "secret-hash", sessionVersion: 4 } };
  await updateLanguage(req, response());
  assert.deepEqual(filter, { _id: userId });
  assert.equal(languagePreferenceSchema.safeParse(req.body).success, false);
  const res = response();
  getMe({ authUser: { ...req.authUser, preferredLanguage: "hi" } }, res);
  assert.equal(res.body.user.preferredLanguage, "hi");
  assert.equal(res["Cache-Control"], "no-store");
  assert.doesNotMatch(JSON.stringify(res.body), /password|sessionVersion|secret-hash/i);
});

test("password change verifies current password and atomically writes bcrypt hash with next session version", async (t) => {
  const oldHash = await bcrypt.hash("old-password", 4);
  t.mock.method(User, "findById", () => passwordQuery({ password: oldHash, sessionVersion: 7 }));
  let filter;
  let update;
  t.mock.method(User, "updateOne", async (query, changes) => { filter = query; update = changes; return { modifiedCount: 1 }; });
  const body = { currentPassword: "old-password", newPassword: "new-password", confirmPassword: "new-password" };
  const res = response();
  await changePassword({ userId, body }, res);
  assert.deepEqual(filter, { _id: userId, sessionVersion: 7 });
  assert.equal(await bcrypt.compare("new-password", update.$set.password), true);
  assert.equal(update.$set.sessionVersion, 8);
  assert.equal(res.body.success, true);
  assert.doesNotMatch(JSON.stringify(res.body), /passwordHash|sessionVersion|token|secret/i);
});

test("failed current password does not write password or session version", async (t) => {
  const oldHash = await bcrypt.hash("old-password", 4);
  t.mock.method(User, "findById", () => passwordQuery({ password: oldHash, sessionVersion: 2 }));
  t.mock.method(User, "updateOne", () => assert.fail("Failed verification must not write"));
  const res = response();
  await changePassword({ userId, body: { currentPassword: "wrong-password", newPassword: "new-password", confirmPassword: "new-password" } }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.code, "CURRENT_PASSWORD_INVALID");
});

test("password request enforces matching confirmation, policy, types, and rejects client target IDs", () => {
  assert.equal(changePasswordSchema.safeParse({ currentPassword: "x", newPassword: "new-password", confirmPassword: "no-match" }).success, false);
  assert.equal(changePasswordSchema.safeParse({ currentPassword: "x", newPassword: "short", confirmPassword: "short" }).success, false);
  assert.equal(changePasswordSchema.safeParse({ currentPassword: "x", newPassword: "é".repeat(37), confirmPassword: "é".repeat(37) }).success, false);
  assert.equal(changePasswordSchema.safeParse({ currentPassword: "x", newPassword: "new-password", confirmPassword: "new-password", userId }).success, false);
});
