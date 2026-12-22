const assert = require("node:assert/strict");
const test = require("node:test");
const User = require("../src/models/User");
const controller = require("../src/controllers/authController");
const { notificationPreferencesSchema } = require("../src/validations/authValidation");

const response = () => ({ headers: {}, set(key, value) { this.headers[key] = value; return this; }, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });

test("notification preferences default optional categories on and keep security locked on", async () => {
  const original = User.findById;
  User.findById = () => ({ select() { return this; }, lean: async () => ({ _id: "user-a", notificationPreferences: {} }) });
  try {
    const res = response();
    await controller.getNotificationPreferences({ userId: "user-a" }, res);
    assert.deepEqual(res.body.preferences, { appointments: true, inventory: true, security: true });
    assert.equal(res.headers["Cache-Control"], "no-store");
  } finally { User.findById = original; }
});

test("preferences accept only optional appointment and inventory booleans", () => {
  assert.equal(notificationPreferencesSchema.safeParse({ appointments: false }).success, true);
  assert.equal(notificationPreferencesSchema.safeParse({ inventory: true }).success, true);
  assert.equal(notificationPreferencesSchema.safeParse({ security: false }).success, false);
  assert.equal(notificationPreferencesSchema.safeParse({ appointments: "false" }).success, false);
  assert.equal(notificationPreferencesSchema.safeParse({}).success, false);
});

test("preference endpoints require authentication before reading or writing", () => {
  const router = require("../src/routes/authRoutes");
  for (const method of ["get", "patch"]) {
    const route = router.stack.find((layer) => layer.route?.path === "/me/notification-preferences" && layer.route.methods[method]);
    assert.ok(route);
    assert.equal(route.route.stack[0].handle.name, "protect");
  }
});

test("preference updates use only the authenticated user id", async () => {
  const originals = { updateOne: User.updateOne, findById: User.findById };
  let filter;
  let update;
  User.updateOne = async (query, change) => { filter = query; update = change; return { matchedCount: 1 }; };
  User.findById = () => ({ select() { return this; }, lean: async () => ({ notificationPreferences: { appointments: false, inventory: true } }) });
  try {
    const res = response();
    await controller.updateNotificationPreferences({ userId: "auth-user", body: { appointments: false } }, res);
    assert.deepEqual(filter, { _id: "auth-user" });
    assert.deepEqual(update, { $set: { "notificationPreferences.appointments": false } });
    assert.equal(res.body.preferences.security, true);
  } finally { Object.assign(User, originals); }
});
