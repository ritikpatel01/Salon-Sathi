const assert = require("node:assert/strict");
const test = require("node:test");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const User = require("../src/models/User");
const Salon = require("../src/models/Salon");
const Appointment = require("../src/models/Appointment");
const SalonCustomer = require("../src/models/SalonCustomer");
const RevokedSession = require("../src/models/RevokedSession");
const routes = require("../src/routes/customerRoutes");
const directory = require("../src/services/customerDirectory");
const { generateCsrfToken, doubleCsrfProtection } = require("../src/middleware/csrfMiddleware");
const { authCookieName } = require("../src/config/sessionCookies");

const id = (value) => new mongoose.Types.ObjectId(value.toString(16).padStart(24, "0"));
const owner = id(1), otherOwner = id(2), salon = id(3), otherSalon = id(4), customer = id(5);
const jwtSecret = "test-jwt-fixture-only";
const csrfSecret = "test-csrf-fixture-only";
const query = (result) => ({
  select() { return this; }, sort() { return this; }, populate() { return this; },
  skip() { return this; }, limit() { return this; }, lean: async () => result,
  then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
});

function testIdentity(t, role = "salonOwner", authenticatedOwner = owner) {
  const previous = {};
  for (const [key, value] of Object.entries({
    JWT_SECRET: jwtSecret, CSRF_SECRET: csrfSecret, NODE_ENV: "test", SALONSATHI_RUNTIME: "primary",
  })) {
    previous[key] = process.env[key];
    process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  t.mock.method(User, "findById", () => query({ role, isActive: true, sessionVersion: 0 }));
  t.mock.method(RevokedSession, "findOne", () => query(null));
  t.mock.method(Salon, "findOne", ({ owner: ownerId }) => query({ _id: ownerId === String(owner) ? salon : otherSalon }));
  return jwt.sign({ userId: String(authenticatedOwner) }, jwtSecret, { expiresIn: "5m" });
}

function request(method, url, options = {}) {
  const cookies = {};
  const headers = {};
  if (options.token) cookies[authCookieName()] = options.token;
  const req = { method, url, headers, cookies, body: options.body, query: options.query || {} };
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      set() { return this; },
      cookie(name, value) { req.cookies[name] = value; return this; },
      json(data) { resolve({ status: this.statusCode, data }); return this; },
    };
    if (options.csrf) req.headers["x-csrf-token"] = generateCsrfToken(req, res);
    doubleCsrfProtection(req, res, (error) => {
      if (error) return resolve({ status: error.statusCode, code: error.code });
      routes(req, res, (routeError) => routeError ? reject(routeError) : resolve({ status: 404 }));
    });
  });
}

const profile = {
  _id: customer, salon, name: "Fixture customer", email: "customer@example.test", phone: "+9779812345678",
  status: "active", createdAt: new Date("2025-03-01"), __v: 0, internal: "private fixture",
};

test("creation normalizes a scoped contact, omits internal fields, and maps duplicate writes to 409", async (t) => {
  const token = testIdentity(t);
  t.mock.method(User, "findOne", () => query(null));
  let alreadyCreated = false;
  t.mock.method(SalonCustomer, "create", async (values) => {
    assert.deepEqual(values, { salon, name: "Fixture customer", email: "customer@example.test",
      phone: "+9779812345678", phoneKey: "9779812345678", status: undefined });
    if (alreadyCreated) throw Object.assign(new Error("fixture conflict"), { code: 11000 });
    alreadyCreated = true;
    return profile;
  });
  const body = { name: "  Fixture customer ", email: " Customer@Example.Test ", phone: "+977 981-234-5678" };
  const created = await request("POST", "/", { token, csrf: true, body });
  assert.equal(created.status, 201);
  assert.deepEqual(Object.keys(created.data.customer).sort(), ["_id", "email", "kind", "name", "phone", "registeredAt", "status"].sort());
  assert.equal((await request("POST", "/", { token, csrf: true, body })).status, 409);
  const indexes = SalonCustomer.schema.indexes();
  for (const field of ["email", "phoneKey", "user"]) {
    assert.ok(indexes.some(([keys, options]) => keys.salon === 1 && keys[field] === 1 && options.unique && options.partialFilterExpression));
  }
});

test("edit is owner-scoped, preserves the account, and rejects a stale version", async (t) => {
  const token = testIdentity(t);
  t.mock.method(SalonCustomer, "findOne", (filter) => {
    assert.deepEqual(filter, { salon, _id: String(customer) });
    return query(profile);
  });
  t.mock.method(User, "findOne", () => query(null));
  let stale = false;
  t.mock.method(SalonCustomer, "findOneAndUpdate", (filter, update, options) => {
    assert.deepEqual(filter, { salon, _id: customer, __v: 0 });
    assert.equal(update.$set.status, "inactive");
    assert.equal(update.$set.name, "Edited");
    assert.deepEqual(update.$inc, { __v: 1 });
    assert.equal(options.runValidators, true);
    assert.equal(options.returnDocument, "after");
    assert.equal(Object.hasOwn(options, "new"), false);
    return query(stale ? null : { ...profile, ...update.$set });
  });
  t.mock.method(User, "updateOne", async () => assert.fail("Owner edits must not change account records."));
  const options = { token, csrf: true, body: { name: " Edited ", status: "inactive" } };
  assert.equal((await request("PATCH", `/${customer}`, options)).data.customer.status, "inactive");
  stale = true;
  assert.equal((await request("PATCH", `/${customer}`, options)).status, 409);
});

test("editing an appointment-derived account creates a local overlay and keeps its original date", async (t) => {
  const token = testIdentity(t);
  t.mock.method(SalonCustomer, "findOne", () => query(null));
  t.mock.method(User, "findOne", () => query({ _id: customer, name: profile.name, email: profile.email, createdAt: profile.createdAt }));
  t.mock.method(Appointment, "exists", async (filter) => {
    assert.deepEqual(filter, { salon, customer });
    return true;
  });
  t.mock.method(SalonCustomer, "create", async (values) => {
    assert.deepEqual(values, { salon, user: customer, registeredAt: profile.createdAt,
      name: profile.name, email: profile.email, phone: "+9779812345678", phoneKey: "9779812345678", status: "active" });
    return { ...values, _id: id(6), createdAt: new Date() };
  });
  const result = await request("PATCH", `/${customer}`, { token, csrf: true, body: { phone: "+977 9812345678" } });
  assert.equal(result.status, 200);
  assert.equal(result.data.customer.registeredAt, profile.createdAt);
});

test("listing sends escaped name, email and phone search, status, stable pagination and separate totals", async (t) => {
  const token = testIdentity(t);
  const run = t.mock.method(SalonCustomer, "aggregate", async (pipeline) => {
    assert.deepEqual(pipeline[0], { $match: { salon } });
    assert.equal(pipeline[2].$unionWith.coll, Appointment.collection.name);
    assert.equal(pipeline[2].$unionWith.pipeline[0].$match.salon, salon);
    return [{ customers: [{ _id: customer, name: profile.name }], filtered: [{ count: 3 }],
      statuses: [{ _id: "active", count: 4 }, { _id: "inactive", count: 3 }] }];
  });
  const result = await request("GET", "/", { token, query: { search: "+977 (98)", status: "inactive", page: "2", limit: "2" } });
  assert.equal(result.status, 200);
  assert.deepEqual(result.data.pagination, { page: 2, limit: 2, total: 3, pages: 2 });
  assert.deepEqual(result.data.summary, { active: 4, inactive: 3, total: 7 });
  const { customers, filtered } = run.mock.calls[0].arguments[0].at(-1).$facet;
  assert.equal(customers[0].$match.status, "inactive");
  assert.deepEqual(customers[0].$match.$or.map((item) => Object.keys(item)[0]), ["name", "email", "phone", "phoneKey"]);
  assert.equal(customers[0].$match.$or[0].name.$regex, "\\+977 \\(98\\)");
  assert.equal(customers[0].$match.$or[3].phoneKey.$regex, "97798");
  assert.deepEqual(customers.slice(1, 4), [{ $sort: { name: 1, _id: 1 } }, { $skip: 2 }, { $limit: 2 }]);
  assert.deepEqual(filtered[0], customers[0]);
});

test("detail and pagination scope history and statistics to the salon and linked identities", async (t) => {
  const token = testIdentity(t);
  const user = id(7);
  t.mock.method(SalonCustomer, "findOne", () => query({ ...profile, user }));
  const scope = { salon, $or: [{ customerContact: customer }, { customer: user }] };
  t.mock.method(Appointment, "findOne", (filter) => {
    const { $and: [past], ...base } = filter;
    assert.deepEqual(base, { ...scope, status: "completed" });
    assert.ok(past.$or[0].appointmentDate.$lt instanceof Date);
    assert.match(past.$or[1].startTime.$lte, /^\d{2}:\d{2}$/);
    return query({ appointmentDate: new Date("2025-04-01"), startTime: "10:00" });
  });
  t.mock.method(Appointment, "countDocuments", async (filter) => {
    if (filter.$and) {
      assert.deepEqual(filter.$and[0], scope);
      assert.deepEqual(filter.$and[1].status, { $in: ["pending", "confirmed"] });
      return 1;
    }
    assert.equal(filter.salon, salon);
    assert.deepEqual(filter.$or, scope.$or);
    return filter.status ? 2 : 3;
  });
  t.mock.method(Appointment, "find", (filter) => {
    const upcomingOnly = Boolean(filter.$and);
    if (upcomingOnly) {
      assert.deepEqual(filter.$and[0], scope);
      assert.deepEqual(filter.$and[1].status, { $in: ["pending", "confirmed"] });
    } else {
      assert.deepEqual(filter, scope);
    }
    const cursor = query([{ _id: id(8), status: upcomingOnly ? "confirmed" : "completed" }]);
    cursor.populate = (options) => {
      assert.deepEqual(options.match, { salon });
      return cursor;
    };
    cursor.sort = (sort) => {
      const direction = upcomingOnly ? 1 : -1;
      assert.deepEqual(sort, { appointmentDate: direction, startTime: direction, _id: direction });
      return cursor;
    };
    cursor.skip = (skip) => { assert.equal(skip, upcomingOnly ? 0 : 2); return cursor; };
    cursor.limit = (limit) => { assert.equal(limit, 2); return cursor; };
    return cursor;
  });
  const detail = await request("GET", `/${customer}`, { token });
  assert.equal(detail.status, 200);
  assert.equal(detail.data.statistics.totalAppointments, 3);
  assert.equal(detail.data.statistics.completedAppointments, 2);
  assert.equal(detail.data.statistics.upcomingAppointments, 1);
  assert.equal(detail.data.statistics.lastVisit.startTime, "10:00");
  const history = await request("GET", `/${customer}/appointments`, { token, query: { page: "2", limit: "2" } });
  assert.equal(history.status, 200);
  assert.equal(history.data.appointments.length, 1);
  assert.deepEqual(history.data.pagination, { page: 2, limit: 2, total: 3, pages: 2 });
  const upcomingHistory = await request("GET", `/${customer}/appointments`, { token, query: { period: "upcoming", limit: "2" } });
  assert.equal(upcomingHistory.status, 200);
  assert.equal(upcomingHistory.data.appointments[0].status, "confirmed");
  assert.deepEqual(upcomingHistory.data.pagination, { page: 1, limit: 2, total: 1, pages: 1 });
  await directory.customerStatistics(scope, new Date("2025-04-01T04:15:00Z"));
  const upcoming = Appointment.countDocuments.mock.calls.at(-1).arguments[0].$and[1];
  assert.equal(upcoming.$or[1].startTime.$gt, "10:00");
});

test("dashboard totals use the same salon-scoped directory aggregation", async (t) => {
  t.mock.method(SalonCustomer, "aggregate", async (pipeline) => {
    assert.deepEqual(pipeline[0], { $match: { salon } });
    assert.equal(pipeline[2].$unionWith.pipeline[0].$match.salon, salon);
    assert.deepEqual(pipeline.at(-1), { $count: "total" });
    return [{ total: 7 }];
  });
  assert.equal(await directory.countCustomers(salon), 7);
});

test("appointment validation accepts a local contact or a legacy account and requires one identity", async () => {
  const fields = { salon, service: id(8), appointmentDate: new Date("2025-04-01"), startTime: "10:00", price: 100, duration: 30 };
  await new Appointment({ ...fields, customerContact: customer }).validate();
  await new Appointment({ ...fields, customer }).validate();
  await assert.rejects(new Appointment(fields).validate(), (error) => error.errors?.customer?.kind === "required");
});

test("cross-salon contact and customer history IDs are unavailable for reads and edits", async (t) => {
  const token = testIdentity(t, "salonOwner", otherOwner);
  t.mock.method(SalonCustomer, "findOne", (filter) => {
    assert.equal(filter.salon, otherSalon);
    return query(null);
  });
  t.mock.method(User, "findOne", () => query({ _id: customer, email: profile.email }));
  t.mock.method(Appointment, "exists", async (filter) => {
    assert.deepEqual(filter, { salon: otherSalon, customer });
    return false;
  });
  t.mock.method(SalonCustomer, "create", async () => assert.fail("Cross-salon edit must not materialize a contact"));
  for (const path of [`/${customer}`, `/${customer}/appointments`]) {
    assert.equal((await request("GET", path, { token })).status, 404);
  }
  assert.equal((await request("PATCH", `/${customer}`, { token, csrf: true, body: { name: "Changed" } })).status, 404);
});

test("guest, customer and staff cannot reach customer management and CSRF is enforced on mutations", async (t) => {
  const token = testIdentity(t);
  assert.equal((await request("GET", "/")).status, 401);
  for (const role of ["customer", "staff"]) {
    User.findById.mock.mockImplementation(() => query({ role, isActive: true, sessionVersion: 0 }));
    assert.equal((await request("GET", "/", { token })).status, 403);
  }
  assert.equal((await request("POST", "/", { token, body: { name: "Fixture" } })).code, "EBADCSRFTOKEN");
  assert.equal((await request("PATCH", `/${customer}`, { token, body: { name: "Fixture" } })).code, "EBADCSRFTOKEN");
});

test("invalid ids, pages, status, tenant overrides, and missing contact methods return 400", async (t) => {
  const token = testIdentity(t);
  for (const badQuery of [{ page: "1e2" }, { page: "0" }, { limit: "101" }, { status: "unknown" }, { salon: String(otherSalon) }]) {
    assert.equal((await request("GET", "/", { token, query: badQuery })).status, 400);
  }
  assert.equal((await request("GET", "/not-an-id", { token })).status, 400);
  assert.equal((await request("GET", `/${customer}/appointments`, { token, query: { period: "unknown" } })).status, 400);
  for (const body of [{ name: "Fixture" }, { name: "Fixture", phone: "abc1234" }, { name: "Fixture", email: "bad" },
    { name: "Fixture", email: "customer@example.test", salon: String(otherSalon) }]) {
    assert.equal((await request("POST", "/", { token, csrf: true, body })).status, 400);
  }
});
