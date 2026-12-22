const assert = require("node:assert/strict");
const { test } = require("node:test");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const Salon = require("../src/models/Salon");
const Service = require("../src/models/Service");
const Appointment = require("../src/models/Appointment");
const User = require("../src/models/User");
const RevokedSession = require("../src/models/RevokedSession");
const router = require("../src/routes/salonRoutes");
const { authCookieName } = require("../src/config/sessionCookies");
const { DAYS, createSalonSchema, updateSalonSchema } = require("../src/validations/salonValidation");
const { inSalonTransaction } = require("../src/services/appointmentReservations");
const { createSalon } = require("../src/controllers/salonController");
const { createService } = require("../src/controllers/serviceController");

const key = "salon-settings-offline-signing-fixture";
const owner = String(new mongoose.Types.ObjectId());
const otherOwner = String(new mongoose.Types.ObjectId());
const now = new Date("2030-01-06T18:20:00Z");
const monday = new Date("2030-01-07T00:00:00Z");
const hours = () => Object.fromEntries(DAYS.map((day) => [day, "09:00-17:00"]));
const profile = {
  salonName: "Fixture Salon", phone: "+977 9800000000", description: "Fixture description",
  email: "contact@example.test", address: { street: "Main road", city: "Kathmandu", country: "Nepal" },
};
const appointment = (fields = {}) => ({ appointmentDate: monday, startTime: "10:30", duration: 60, status: "confirmed", ...fields });
const query = (value) => ({
  select() { return this; }, lean: async () => value,
  then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
});

function request(method, body, userId, url = "/my-salon") {
  return new Promise((resolve, reject) => {
    const cookies = userId ? { [authCookieName()]: jwt.sign({ userId }, key, { expiresIn: "5m" }) } : {};
    const headers = {};
    router({ method, url, cookies, headers: {}, body }, {
      code: 200, status(code) { this.code = code; return this; }, set(name, value) { headers[name] = value; },
      json(data) { resolve({ status: this.code, data, headers }); },
    }, (reason) => reason ? reject(reason) : resolve({ status: 404 }));
  });
}

function fixture(t, reservations = [], { role = "salonOwner", enabled = false, transactionError } = {}) {
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = key;
  t.after(() => { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; });

  const salon = { ...structuredClone(profile), owner, _id: String(new mongoose.Types.ObjectId()), workingHours: hours(), publicBooking: { enabled } };
  const other = { owner: otherOwner, _id: String(new mongoose.Types.ObjectId()), salonName: "Other salon", workingHours: hours() };
  const salons = [salon, other];
  const rows = reservations.map((row) => ({ salon: salon._id, ...row }));
  const events = [];
  let queue = Promise.resolve();
  let activeSession;

  t.mock.method(User, "findById", () => query({ isActive: true, role }));
  t.mock.method(RevokedSession, "findOne", () => query(null));
  t.mock.method(Salon, "findOne", (filter) => query(salons.find((row) => row.owner === filter.owner)));
  const startSession = t.mock.method(mongoose, "startSession", async () => {
    const session = {
      withTransaction(run) {
        const next = queue.then(async () => {
          if (transactionError) throw transactionError;
          activeSession = session;
          try { return await run(); } finally { activeSession = undefined; }
        });
        queue = next.catch(() => {});
        return next;
      },
      async endSession() {},
    };
    return session;
  });
  const updates = t.mock.method(Salon, "findOneAndUpdate", async (filter, change, options) => {
    const current = salons.find((row) => (filter.owner === undefined || row.owner === filter.owner) && (filter._id === undefined || row._id === filter._id));
    if (!current) return null;
    if (change.$inc) {
      assert.equal(options.session, activeSession);
      assert.deepEqual(change, { $inc: { schedulingRevision: 1 } });
      events.push("salon guard");
      return current;
    }
    if (Object.keys(change.$set).some((field) => field.startsWith("workingHours."))) {
      assert.ok(activeSession);
      assert.equal(options.session, activeSession);
      assert.deepEqual(filter, { _id: salon._id, owner });
    }
    events.push("salon write");
    for (const [path, value] of Object.entries(change.$set)) {
      const [field, nested] = path.split(".");
      if (nested) current[field][nested] = value;
      else current[field] = value;
    }
    return current;
  });
  t.mock.method(Salon, "aggregate", (pipeline) => {
    assert.deepEqual(pipeline[0].$match, { _id: salon._id });
    const clock = query([{ now }]);
    clock.session = (session) => { assert.equal(session, activeSession); };
    return clock;
  });
  const appointmentLookup = t.mock.method(Appointment, "find", (filter) => ({
    select() { return this; }, lean() { return this; }, session(session) { assert.equal(session, activeSession); return this; },
    cursor() {
      events.push("conflict scan");
      assert.deepEqual(filter, {
        salon: salon._id, status: { $in: ["pending", "confirmed"] },
        appointmentDate: { $gte: new Date("2030-01-06T18:15:00Z") },
      });
      return {
        async *[Symbol.asyncIterator]() {
          yield* rows.filter((row) => row.salon === filter.salon && filter.status.$in.includes(row.status) && row.appointmentDate >= filter.appointmentDate.$gte);
        },
        async close() { events.push("cursor closed"); },
      };
    },
  }));
  return { salon, other, rows, events, updates, appointmentLookup, startSession };
}

test("profile routes scope reads and writes to the signed-in owner and preserve hours and other settings", async (t) => {
  const { salon, other, updates, startSession } = fixture(t);
  const original = structuredClone(other);
  assert.equal((await request("GET", undefined, owner)).data.salon._id, salon._id);
  assert.equal((await request("GET", undefined, otherOwner)).data.salon._id, other._id);
  assert.equal((await request("GET", undefined, String(new mongoose.Types.ObjectId()))).status, 404);
  assert.equal((await request("PUT", { owner: otherOwner, salonName: "Forbidden" }, owner)).status, 400);
  assert.equal((await request("PUT", { salonName: "Forbidden" })).status, 401);
  assert.equal(updates.mock.callCount(), 0);
  const saved = await request("PUT", { salonName: " Updated salon ", email: " NEW@EXAMPLE.TEST ", address: { city: "Lalitpur" } }, owner);
  assert.equal(saved.status, 200);
  assert.deepEqual(updates.mock.calls[0].arguments[0], { owner });
  assert.equal(salon.salonName, "Updated salon");
  assert.equal(salon.email, "new@example.test");
  assert.deepEqual(salon.address, { ...profile.address, city: "Lalitpur" });
  assert.deepEqual(salon.workingHours, hours());
  assert.deepEqual(other, original);
  assert.deepEqual(salon.publicBooking, { enabled: false });
  assert.equal(startSession.mock.callCount(), 0);
});

test("concurrent salon onboarding reports an existing owner profile instead of a server error", async (t) => {
  t.mock.method(Salon, "findOne", () => query(null));
  const duplicateKey = Object.assign(new Error("duplicate owner index"), { code: 11000 });
  const create = t.mock.method(Salon, "create", async (document) => {
    assert.equal(document.owner, owner);
    assert.equal(document.isProfileComplete, true);
    assert.equal(document.onboardingCompleted, false);
    throw duplicateKey;
  });
  const response = {
    code: 200,
    status(code) { this.code = code; return this; },
    json(data) { this.data = data; return this; },
  };
  await createSalon({ userId: owner, body: { ...profile, owner: otherOwner } }, response);
  assert.equal(response.code, 409);
  assert.equal(response.data.message, "You have already created a salon profile");
  assert.equal(create.mock.callCount(), 1);
});

test("owner setup status is scoped to the session and independent of the catalogue", async (t) => {
  const { salon, other } = fixture(t);
  t.mock.method(Service, "find", () => assert.fail("Setup must not read the catalogue"));
  t.mock.method(Service, "exists", () => assert.fail("Setup must not read the catalogue"));
  salon.isProfileComplete = true;
  salon.onboardingCompleted = false;
  other.isProfileComplete = true;

  assert.equal((await request("GET", undefined, owner)).data.salon.onboardingCompleted, false);
  assert.equal((await request("GET", undefined, otherOwner)).data.salon.onboardingCompleted, true);
  assert.equal(Object.hasOwn(other, "onboardingCompleted"), false, "Reading legacy setup performs no backfill");
  const forged = await request("GET", undefined, owner, `/my-salon?salon=${other._id}`);
  assert.equal(forged.data.salon._id, salon._id);
  assert.equal(forged.data.salon.onboardingCompleted, false);

  salon.onboardingCompleted = true;
  assert.equal((await request("GET", undefined, owner)).data.salon.onboardingCompleted, true);
  delete other.isProfileComplete;
  assert.equal((await request("GET", undefined, otherOwner)).data.salon.onboardingCompleted, false);
  other.isProfileComplete = true;
  other.onboardingCompleted = "true";
  assert.equal((await request("GET", undefined, otherOwner)).data.salon.onboardingCompleted, false);
  const missing = await request("GET", undefined, String(new mongoose.Types.ObjectId()));
  assert.equal(missing.status, 404);
  assert.equal(missing.data.code, "SALON_PROFILE_NOT_FOUND");
  assert.equal((await request("PUT", { onboardingCompleted: true }, owner)).status, 400);
});

test("the first service commits setup completion with the same owner-scoped transaction", async (t) => {
  const _id = String(new mongoose.Types.ObjectId());
  const salon = { _id, owner, isProfileComplete: true, onboardingCompleted: false };
  const session = {};
  let staged;
  let failServiceWrite = true;
  t.mock.method(Salon, "findOne", ({ owner: id }) => query(id === owner ? salon : null));
  t.mock.method(Salon.db, "transaction", async (work) => {
    staged = { ...salon };
    const saved = await work(session);
    Object.assign(salon, staged);
    return saved;
  });
  t.mock.method(Salon, "findOneAndUpdate", (filter, change, options) => {
    assert.deepEqual(filter, { _id, owner });
    assert.equal(options.session, session);
    return Object.assign(staged, change.$set);
  });
  t.mock.method(Service, "findOne", () => ({ ...query(null), sort() { return this; } }));
  const create = t.mock.method(Service, "create", async (fields, options) => {
    if (!Array.isArray(fields)) return fields;
    assert.equal(options.session, session);
    assert.equal(fields[0].salon, _id);
    if (failServiceWrite) throw new Error("offline service write failed");
    return fields;
  });
  const submit = async (userId) => {
    const res = { code: 200, status(code) { this.code = code; return this; }, json() {} };
    await createService({ userId, body: { name: "Haircut", category: "Hair", duration: 30, price: 500, isAvailable: false } }, res);
    return res.code;
  };
  assert.equal(await submit(otherOwner), 404);
  assert.equal(create.mock.callCount(), 0);
  assert.equal(await submit(owner), 500);
  assert.equal(salon.onboardingCompleted, false);
  failServiceWrite = false;
  assert.equal(await submit(owner), 201);
  assert.equal(salon.onboardingCompleted, true);
  assert.equal(await submit(owner), 201);
  assert.equal(Array.isArray(create.mock.calls.at(-1).arguments[0]), false, "later service writes use the normal path");
  salon.onboardingCompleted = null;
  assert.equal(await submit(owner), 201);
  assert.equal(salon.onboardingCompleted, true, "saving a service repairs unusable setup state");
});

test("non-owners cannot load or save salon settings", async (t) => {
  const { updates } = fixture(t, [], { role: "staff" });
  assert.equal((await request("GET", undefined, owner)).status, 403);
  assert.equal((await request("PUT", { workingHours: { monday: "" } }, owner)).status, 403);
  assert.equal(updates.mock.callCount(), 0);
});

test("profile and seven-day hours validation reject invalid and unsupported fields", () => {
  assert.equal(createSalonSchema.safeParse({ ...profile, workingHours: hours() }).success, true);
  assert.equal(updateSalonSchema.safeParse({ workingHours: Object.fromEntries(DAYS.map((day) => [day, ""])) }).success, true);
  for (const day of DAYS) {
    for (const value of ["17:00-09:00", "09:00-09:00", "9:00-17:00", "09:00-24:00", "09:00-17:00-extra", null]) {
      assert.equal(updateSalonSchema.safeParse({ workingHours: { [day]: value } }).success, false, `${day} ${value}`);
    }
  }
  for (const body of [{}, { workingHours: {} }, { workingHours: { weekend: "" } }, { address: { _id: "x" } },
    { salonName: " " }, { phone: "letters" }, { email: "invalid" }, { logo: "http://example.test/image" },
    { logo: "https://name:password@example.test/image" }, { publicBooking: { enabled: false } }]) {
    assert.equal(updateSalonSchema.safeParse(body).success, false);
  }
  assert.equal(createSalonSchema.safeParse({ ...profile, workingHours: { monday: "09:00-08:00" } }).success, false);
});

test("conflicting Kathmandu appointments return 409 and preserve the profile, schedule, and appointments", async (t) => {
  const { salon, rows, events } = fixture(t, [appointment({ appointmentDate: new Date("2030-01-06T18:15:00Z") })]);
  const originals = { salon: structuredClone(salon), rows: structuredClone(rows) };
  const result = await request("PUT", { salonName: "Also change profile", workingHours: { monday: "09:00-11:00" } }, owner);
  assert.equal(result.status, 409);
  assert.equal(result.data.code, "BUSINESS_HOURS_CONFLICT");
  assert.match(result.data.message, /2030-01-07 at 10:30.*Kathmandu/);
  assert.deepEqual(events, ["salon guard", "conflict scan", "cursor closed"]);
  assert.deepEqual(salon, originals.salon);
  assert.deepEqual(rows, originals.rows);
  assert.equal((await request("PUT", { workingHours: { monday: "" } }, owner)).status, 409);
});

test("hours changes ignore ended and expired appointments and allow an appointment ending at closing", async (t) => {
  const { salon, rows, events } = fixture(t, [
    appointment(), appointment({ startTime: "00:00", duration: 5 }), appointment({ status: "cancelled", startTime: "16:30" }),
    appointment({ startTime: "16:30", status: "pending", bookingSource: "public", pendingExpiresAt: now }),
    appointment({ salon: "foreign", startTime: "16:30" }),
  ]);
  const originalRows = structuredClone(rows);
  const result = await request("PUT", { workingHours: { monday: "09:00-11:30", tuesday: "" } }, owner);
  assert.equal(result.status, 200);
  assert.deepEqual(salon.workingHours, { ...hours(), monday: "09:00-11:30", tuesday: "" });
  assert.deepEqual(events, ["salon guard", "conflict scan", "cursor closed", "salon write"]);
  assert.deepEqual(rows, originalRows);
});

test("pending holds still reserve capacity and public booking keeps an open day", async (t) => {
  const { appointmentLookup } = fixture(t, [appointment({ status: "pending", bookingSource: "public", pendingExpiresAt: new Date(now.getTime() + 1) })], { enabled: true });
  assert.equal((await request("PUT", { workingHours: { monday: "09:00-11:00" } }, owner)).data.code, "BUSINESS_HOURS_CONFLICT");
  const closed = Object.fromEntries(DAYS.map((day) => [day, ""]));
  assert.equal((await request("PUT", { workingHours: closed }, owner)).data.code, "BOOKING_HOURS_REQUIRED");
  assert.equal(appointmentLookup.mock.callCount(), 1);
});

test("an hours edit waits for a competing reservation using the same guard", async (t) => {
  const { salon, rows, events } = fixture(t);
  const locked = Promise.withResolvers();
  const release = Promise.withResolvers();
  const booking = inSalonTransaction({ salonId: salon._id }, async (current) => {
    locked.resolve();
    await release.promise;
    rows.push(appointment({ salon: current._id }));
    events.push("booking committed in fixture");
  });
  await locked.promise;
  const updating = request("PUT", { workingHours: { monday: "" } }, owner);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ["salon guard"]);
  release.resolve();
  await booking;
  assert.equal((await updating).status, 409);
  assert.deepEqual(events, ["salon guard", "booking committed in fixture", "salon guard", "conflict scan", "cursor closed"]);
  assert.equal(salon.workingHours.monday, hours().monday);
  assert.equal(rows.length, 1);
});

test("hours updates fail closed when transactions are unavailable", async (t) => {
  const { events, salon } = fixture(t, [], { transactionError: { code: 20 } });
  const result = await request("PUT", { workingHours: { monday: "" } }, owner);
  assert.equal(result.status, 503);
  assert.match(result.data.message, /Reload your hours/);
  assert.deepEqual(events, []);
  assert.deepEqual(salon.workingHours, hours());
});
