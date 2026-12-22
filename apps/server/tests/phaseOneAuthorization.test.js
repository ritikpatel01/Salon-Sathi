const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const test = require("node:test");
const { runInNewContext } = require("node:vm");
const jwt = require("jsonwebtoken");
const User = require("../src/models/User");
const Staff = require("../src/models/Staff");
const Salon = require("../src/models/Salon");
const RevokedSession = require("../src/models/RevokedSession");
const InventoryProduct = require("../src/models/InventoryProduct");
const StockRequest = require("../src/models/StockRequest");
const StockReport = require("../src/models/StockReport");
const mongoose = require("mongoose");
const { protect } = require("../src/middleware/authMiddleware");
const { requireLinkedStaff, verifyStaffSession, requireInventoryManagement } = require("../src/middleware/staffIdentityMiddleware");
const appointments = require("../src/routes/appointmentRoutes");
const dashboard = require("../src/routes/dashboardRoutes");
const inventory = require("../src/routes/inventoryRoutes");
const salons = require("../src/routes/salonRoutes");
const services = require("../src/routes/serviceRoutes");
const staff = require("../src/routes/staffRoutes");
const workflow = require("../src/controllers/stockWorkflowController");
const { registerSchema, loginSchema, resetPasswordSchema } = require("../src/validations/authValidation");
const { acceptStaffInvitationSchema } = require("../src/validations/staffValidation");

const userId = "507f1f77bcf86cd799439011";
const salonId = "507f1f77bcf86cd799439012";
const profileId = "507f1f77bcf86cd799439013";
const email = "fixture@example.test";
const secret = "phase-one-test-signing-key";

const response = () => ({
  code: 200,
  status(code) { this.code = code; return this; },
  json(body) { this.body = body; return this; },
});

function routeSecurity(router, path, method = "get") {
  const route = router.stack.find(({ route }) => route?.path === path && route.methods[method]);
  assert.ok(route, `${method} ${path} exists`);
  return route.route.stack.map(({ handle }) => handle).slice(0, 2);
}

const mockQuery = (result) => ({
  select() { return this; },
  limit() { return this; },
  session() { return this; },
  lean: async () => result,
  then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
});

function configureTestSigning(t) {
  const previous = { JWT_SECRET: process.env.JWT_SECRET, PORT: process.env.PORT };
  Object.assign(process.env, { JWT_SECRET: secret, PORT: "5000" });
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

function signedSession(claims = {}, expiresIn = 600) {
  return jwt.sign({ userId, sessionVersion: 2, ...claims }, secret, { expiresIn });
}

async function applyPolicies(handlers, token) {
  const req = { headers: {}, cookies: token ? { token } : {} };
  const res = response();
  let allowed = false;
  const dispatch = (index) => index === handlers.length
    ? (allowed = true)
    : handlers[index](req, res, () => dispatch(index + 1));
  await dispatch(0);
  return { allowed, req, res };
}

test("every business route uses the common session guard, preserving the public invitation and customer catalogue", () => {
  for (const router of [appointments, dashboard, salons, services, staff]) {
    for (const { route } of router.stack) {
      if (route.path === "/invitations/accept") {
        assert.ok(route.stack.every(({ handle }) => handle !== protect));
        continue;
      }
      assert.equal(route.stack[0].handle, protect, route.path);
    }
  }
  assert.equal(inventory.stack[0].handle, protect);
  assert.ok(inventory.stack[1].handle);
  assert.deepEqual(routeSecurity(staff, "/me/inventory/products"), [protect, requireLinkedStaff]);
  assert.equal(routeSecurity(services, "/catalogue")[0], protect);
});

test("staff inventory routes require explicit owner-granted inventory permission", () => {
  for (const { route } of staff.stack) {
    if (!route.path.startsWith("/me/") || !/(inventory|stock-)/.test(route.path)) continue;
    assert.ok(route.stack.some(({ handle }) => handle === requireInventoryManagement), route.path);
  }
  for (const permissions of [undefined, {}, { inventoryManagement: false }]) {
    const res = response();
    let reached = false;
    requireInventoryManagement({ staffProfile: { permissions } }, res, () => { reached = true; });
    assert.equal(reached, false);
    assert.equal(res.code, 403);
    assert.equal(res.body.code, "STAFF_PERMISSION_DENIED");
  }
  let reached = false;
  requireInventoryManagement({ staffProfile: { permissions: { inventoryManagement: true } } }, response(), () => { reached = true; });
  assert.equal(reached, true);
});

test("staff notification routes require a linked session independent of inventory access", () => {
  for (const [method, path] of [["get", "/me/notifications"], ["patch", "/me/notifications/:id/read"]]) {
    assert.deepEqual(routeSecurity(staff, path, method), [protect, requireLinkedStaff]);
    const { route } = staff.stack.find(({ route }) => route.path === path);
    assert.ok(route.stack.every(({ handle }) => handle !== requireInventoryManagement));
  }
});

test("the role matrix denies inactive, missing, expired, revoked and wrong-role sessions across routers", async (t) => {
  configureTestSigning(t);
  const activeProfile = { _id: profileId, user: userId, salon: salonId, email, status: "active", permissions: { inventoryManagement: true } };
  let profiles = [activeProfile];
  let current;
  const revoked = signedSession({ jti: "revoked-session" });
  const revokedDigest = createHash("sha256").update(revoked).digest("hex");
  const userLookup = t.mock.method(User, "findById", (id) => {
    assert.equal(id, userId);
    return mockQuery(current);
  });
  t.mock.method(RevokedSession, "findOne", ({ _id }) => mockQuery(_id === revokedDigest));
  t.mock.method(Staff, "find", (filter) => {
    assert.deepEqual(filter, { user: userId });
    return mockQuery(profiles);
  });
  t.mock.method(Salon, "exists", async (filter) => {
    assert.equal(filter._id, salonId);
    return true;
  });
  t.mock.method(console, "warn", () => {});

  const policies = {
    salonOwner: [
      routeSecurity(salons, "/my-salon", "put"),
      routeSecurity(services, "/", "post"),
      routeSecurity(dashboard, "/overview"),
      routeSecurity(appointments, "/salon"),
      routeSecurity(appointments, "/:id/status", "patch"),
      routeSecurity(staff, "/identity-audit"),
      inventory.stack.slice(0, 2).map(({ handle }) => handle),
    ],
    staff: [
      routeSecurity(staff, "/me/profile"),
      routeSecurity(staff, "/me/appointments"),
      routeSecurity(staff, "/me/appointments/:id/status", "patch"),
      routeSecurity(staff, "/me/inventory/products"),
      routeSecurity(staff, "/me/stock-requests", "post"),
      routeSecurity(staff, "/me/stock-reports"),
    ],
    customer: [
      routeSecurity(services, "/catalogue"),
      routeSecurity(appointments, "/my-appointments"),
    ],
  };

  const checkAll = async ({ token, allowedRole, expected, staffDenied }) => {
    for (const [role, groups] of Object.entries(policies)) {
      for (const group of groups) {
        const { allowed, res, req } = await applyPolicies(group, token);
        assert.equal(allowed, role === allowedRole, role);
        if (!allowed) assert.equal(res.code, expected, role);
        if (allowed && role === "staff") assert.equal(req.staffProfile._id, profileId);
        if (staffDenied && role === "staff") assert.equal(res.body.code, "STAFF_ACCESS_DENIED");
      }
    }
  };

  for (const role of Object.keys(policies)) {
    current = { _id: userId, email, role, isActive: true, sessionVersion: 2 };
    const token = signedSession();
    await checkAll({ token, allowedRole: role, expected: 403 });
    current = { ...current, isActive: false };
    await checkAll({ token, expected: 403 });
  }

  current = { _id: userId, email, role: "staff", isActive: true, sessionVersion: 2 };
  for (const token of [undefined, signedSession({}, -1), revoked, signedSession({ sessionVersion: 1 }), signedSession({ role: "salonOwner" })]) {
    await checkAll({ token, expected: 401 });
  }
  profiles = [];
  await checkAll({ token: signedSession(), expected: 403, staffDenied: true });
  current = null;
  await checkAll({ token: signedSession(), expected: 401 });
  assert.ok(userLookup.mock.callCount() > 13);
});

test("staff session checks use one denial response and distinct private codes for each invalid link", async (t) => {
  configureTestSigning(t);
  const user = { _id: userId, email, role: "staff", isActive: true, sessionVersion: 2 };
  const profile = { _id: profileId, salon: salonId, user: userId, email, status: "active", permissions: { inventoryManagement: true } };
  const warnings = t.mock.method(console, "warn", () => {});
  let profiles = [];
  let salonExists = true;
  t.mock.method(Staff, "find", () => mockQuery(profiles));
  t.mock.method(Salon, "exists", async () => salonExists);
  t.mock.method(User, "findById", () => mockQuery(user));
  t.mock.method(RevokedSession, "findOne", () => mockQuery(null));

  for (const [records, hasSalon, expected] of [
    [[], true, "STAFF_PROFILE_MISSING"],
    [[profile, profile], true, "STAFF_LINK_DUPLICATE"],
    [[{ ...profile, status: "inactive" }], true, "STAFF_STATUS_MISMATCH"],
    [[{ ...profile, status: "unknown" }], true, "STAFF_PROFILE_STATUS_INVALID"],
    [[{ ...profile, email: "different@example.test" }], true, "STAFF_IDENTITY_MISMATCH"],
    [[profile], false, "STAFF_SALON_MISSING"],
  ]) {
    profiles = records;
    salonExists = hasSalon;
    const { allowed, res } = await applyPolicies([protect, verifyStaffSession], signedSession());
    assert.equal(allowed, false);
    assert.equal(res.code, 403);
    assert.equal(res.body.code, "STAFF_ACCESS_DENIED");
    assert.equal(warnings.mock.calls.at(-1).arguments[1].code, expected);
    assert.doesNotMatch(res.body.message, /different|duplicate|missing/i);
  }
});

test("stock request and report recheck the scoped identity before writing, with separate private codes", async (t) => {
  const log = t.mock.method(console, "warn", () => {});
  t.mock.method(mongoose, "startSession", async () => ({ withTransaction: (fn) => fn(), endSession: async () => {} }));
  t.mock.method(StockRequest, "findOne", () => mockQuery(null));
  t.mock.method(User, "updateOne", async () => ({ matchedCount: 1 }));
  t.mock.method(RevokedSession, "findOne", () => mockQuery(null));
  t.mock.method(StockReport, "findOne", () => mockQuery(null));
  t.mock.method(InventoryProduct, "findOne", () => mockQuery({ _id: profileId, name: "Fixture" }));
  for (const Model of [StockRequest, StockReport]) {
    t.mock.method(Model, "create", async () => assert.fail("Unauthorized stock action attempted a write"));
  }
  t.mock.method(Staff, "findOneAndUpdate", async (filter) => {
    assert.deepEqual(filter, { _id: profileId, salon: salonId, user: userId, status: "active", email, "permissions.inventoryManagement": true });
    return null;
  });
  const body = { productId: profileId, idempotencyKey: "fixture-key" };
  for (const [method, expected] of [
    [workflow.createStaffStockRequest, "STAFF_REQUEST_LINK_CHANGED"],
    [workflow.createStaffStockReport, "STAFF_REPORT_LINK_CHANGED"],
  ]) {
    const res = response();
    await method({ userId, authUser: { role: "staff", sessionVersion: 2 }, cookies: { token: "fixture" }, staffProfile: { _id: profileId, salon: salonId, email }, body }, res);
    assert.equal(res.body.code, "STAFF_ACCESS_DENIED");
    assert.equal(log.mock.calls.at(-1).arguments[1].code, expected);
  }
  const missing = response();
  await workflow.listStaffProducts({}, missing);
  assert.equal(missing.body.code, "STAFF_ACCESS_DENIED");
  assert.equal(log.mock.calls.at(-1).arguments[1].code, "STAFF_CONTEXT_MISSING");
});

test("every password entry point applies the bcrypt UTF-8 boundary and login retains short legacy compatibility", () => {
  const credentials = [
    [registerSchema, { email, name: "Fixture" }],
    [loginSchema, { email }],
    [resetPasswordSchema, { email, resetAuthorization: "a".repeat(64) }],
    [acceptStaffInvitationSchema, { token: "a".repeat(32) }],
  ];
  for (const [schema, fields] of credentials) {
    assert.equal(schema.safeParse({ ...fields, password: "é".repeat(36) }).success, true);
    assert.equal(schema.safeParse({ ...fields, password: "é".repeat(36) + "x" }).success, false);
    assert.equal(schema.safeParse({ ...fields, password: "a".repeat(72) }).success, true);
    assert.equal(schema.safeParse({ ...fields, password: "a".repeat(73) }).success, false);
  }
  assert.equal(loginSchema.safeParse({ email, password: "legacy" }).success, true);
  assert.equal(registerSchema.safeParse({ email, name: "Fixture", password: "legacy" }).success, false);
});

test("the retired owner reset entry point only emits an error and cannot load a writer", () => {
  const source = readFileSync(require.resolve("../resetOwnerPassword.js"), "utf8");
  const process = {};
  const diagnostics = [];
  runInNewContext(source, { process, console: { error: (message) => diagnostics.push(message) } });
  assert.equal(process.exitCode, 1);
  assert.match(diagnostics.join(" "), /Forgot password/);
});

test("request detail cannot read another staff member's or another salon's request", async (t) => {
  const anotherStaffId = "507f1f77bcf86cd799439014";
  const anotherSalonId = "507f1f77bcf86cd799439015";
  const requestId = "507f1f77bcf86cd799439016";
  const records = [
    { _id: requestId, salon: salonId, staff: anotherStaffId },
    { _id: requestId, salon: anotherSalonId, staff: profileId },
  ];
  const query = t.mock.method(StockRequest, "findOne", (filter) => {
    const result = records.find((record) => Object.entries(filter).every(([key, value]) => record[key] === value));
    return { populate() { return this; }, lean: async () => result };
  });
  const res = response();
  await workflow.getStaffRequest({ params: { id: requestId }, staffProfile: { _id: profileId, salon: salonId } }, res);
  assert.equal(res.code, 404);
  assert.deepEqual(query.mock.calls[0].arguments[0], { _id: requestId, salon: salonId, staff: profileId });
});

test("a revocation store outage fails closed for protected requests", async (t) => {
  configureTestSigning(t);
  t.mock.method(User, "findById", () => mockQuery({ isActive: true, sessionVersion: 2 }));
  t.mock.method(RevokedSession, "findOne", () => ({ lean: async () => { throw new Error("fixture outage"); } }));
  const { allowed, res } = await applyPolicies([protect], signedSession());
  assert.equal(allowed, false);
  assert.equal(res.code, 503);
  assert.equal(res.body.code, "AUTH_UNAVAILABLE");
});

test("staff report detail scopes nested product and staff references to the authenticated salon", async (t) => {
  const populated = [];
  t.mock.method(StockReport, "findOne", (filter) => {
    assert.deepEqual(filter, { _id: profileId, salon: salonId, staff: profileId });
    return {
      populate(options) { populated.push(options); return this; },
      lean: async () => null,
    };
  });
  const res = response();
  await workflow.getStaffReport({ params: { id: profileId }, staffProfile: { _id: profileId, salon: salonId } }, res);
  assert.equal(res.code, 404);
  assert.deepEqual(populated.slice(0, 2).map(({ path, match }) => ({ path, match })), [
    { path: "product", match: { salon: salonId } },
    { path: "staff", match: { salon: salonId } },
  ]);
});

test("pending staff stock writes and notification updates reject a pre-reactivation generation", async (t) => {
  let currentGeneration = 4;
  const log = t.mock.method(console, "warn", () => {});
  t.mock.method(StockRequest, "findOne", (filter) => {
    assert.ok(filter.idempotencyKey, "A stale cancellation must stop before loading its target");
    return mockQuery(null);
  });
  t.mock.method(StockReport, "findOne", () => mockQuery(null));
  t.mock.method(InventoryProduct, "findOne", () => mockQuery({ _id: profileId, name: "Fixture" }));
  t.mock.method(Staff, "findOneAndUpdate", async () => assert.fail("A stale account must not reach the profile lock"));
  t.mock.method(User, "updateOne", async (filter, change, options) => {
    assert.equal(filter._id, userId);
    assert.equal(filter.sessionVersion, 4);
    assert.deepEqual(change, { $inc: { __v: 1 } });
    assert.ok(options.session);
    return { matchedCount: filter.sessionVersion === currentGeneration ? 1 : 0 };
  });
  for (const [Model, action] of [[StockRequest, "create"], [StockRequest, "findOneAndUpdate"], [StockReport, "create"]]) {
    t.mock.method(Model, action, async () => assert.fail("A stale account must not change workflow state"));
  }
  const Notification = require("../src/models/InventoryNotification");
  t.mock.method(Notification, "findOneAndUpdate", async () => assert.fail("A stale account must not mark notifications"));
  const methods = [
    [workflow.createStaffStockRequest, "STAFF_REQUEST_LINK_CHANGED"],
    [workflow.createStaffStockReport, "STAFF_REPORT_LINK_CHANGED"],
    [workflow.cancelStaffRequest, "STAFF_CANCELLATION_LINK_CHANGED"],
    [workflow.markStaffNotificationRead, "STAFF_NOTIFICATION_LINK_CHANGED"],
  ];
  for (const [method, expected] of methods) {
    currentGeneration = 4;
    const entered = Promise.withResolvers();
    const resume = Promise.withResolvers();
    const store = t.mock.method(mongoose, "startSession", async () => ({
      async withTransaction(callback) {
        entered.resolve();
        await resume.promise;
        return callback();
      },
      endSession: async () => {},
    }));
    const res = response();
    const operation = method({
      userId, authUser: { role: "staff", sessionVersion: currentGeneration }, cookies: { token: "fixture" },
      staffProfile: { _id: profileId, salon: salonId, email },
      body: { productId: profileId, idempotencyKey: "fixture-key", note: "" },
      params: { id: profileId },
    }, res);
    await entered.promise;
    currentGeneration += 1; // Deactivate.
    currentGeneration += 1; // Reactivate before the pending write enters its transaction.
    resume.resolve();
    await operation;
    assert.equal(res.code, 403);
    assert.equal(res.body.code, "STAFF_ACCESS_DENIED");
    assert.equal(log.mock.calls.at(-1).arguments[1].code, expected);
    store.mock.restore();
  }
});

test("a revoked scoped session cannot mark a staff notification even with an unchanged account generation", async (t) => {
  t.mock.method(console, "warn", () => {});
  const session = { withTransaction: (callback) => callback(), endSession: async () => {} };
  t.mock.method(mongoose, "startSession", async () => session);
  t.mock.method(User, "updateOne", async () => ({ matchedCount: 1 }));
  t.mock.method(RevokedSession, "findOne", (_filter, _selection, options) => {
    assert.equal(options.session, session);
    return mockQuery({ _id: "revoked-fixture" });
  });
  t.mock.method(Staff, "findOneAndUpdate", async () => assert.fail("A revoked session must stop before the profile lock"));
  const Notification = require("../src/models/InventoryNotification");
  t.mock.method(Notification, "findOneAndUpdate", async () => assert.fail("A revoked session must not mark notifications"));
  const res = response();
  await workflow.markStaffNotificationRead({
    userId, authUser: { role: "staff", sessionVersion: 4 }, cookies: { token: "fixture" },
    staffProfile: { _id: profileId, salon: salonId, email }, params: { id: profileId },
  }, res);
  assert.equal(res.body.code, "STAFF_ACCESS_DENIED");
});
