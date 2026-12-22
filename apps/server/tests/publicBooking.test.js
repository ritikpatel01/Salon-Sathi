const assert = require("node:assert/strict");
const test = require("node:test");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const redis = require("redis");
const Salon = require("../src/models/Salon");
const Service = require("../src/models/Service");
const Staff = require("../src/models/Staff");
const Appointment = require("../src/models/Appointment");
const SalonCustomer = require("../src/models/SalonCustomer");
const User = require("../src/models/User");
const RevokedSession = require("../src/models/RevokedSession");
const { authAudience, authCookieName } = require("../src/config/sessionCookies");
const localId = "ss_local_fixture12345";
const policy = require("../src/bootstrap/startupPolicy").startupPolicy({
  SALONSATHI_RUNTIME: "isolated", SALONSATHI_BOOKING_EXPIRY_ENABLED: "true",
});
const { setExpiryProbe } = require("../src/config/bookingReadiness");
const { closeRedis, connectRedis } = require("../src/config/redis");
const { bookingIndexes, requiredExistingIndexes, bookingOrigin, verifyBookingStorage, bookingIsReady } = require("../src/config/bookingReadiness");
const { doubleCsrfProtection, generateCsrfToken } = require("../src/middleware/csrfMiddleware");
const { effectiveBookingStatus, quoteVersion, HOLD_MS } = require("../src/services/publicBookingPolicy");
const { changeReservation, expireReservation } = require("../src/services/appointmentReservations");
const inAppNotifications = require("../src/services/inAppNotifications");
const ownerController = require("../src/controllers/appointmentController");
const bookingSettings = require("../src/controllers/bookingSettingsController");
const { createBookingExpiryWorker } = require("../src/services/bookingExpiry");
const routes = require("../src/routes/publicBookingRoutes");
const salonRoutes = require("../src/routes/salonRoutes");

const id = (value) => new mongoose.Types.ObjectId(value.toString(16).padStart(24, "0"));
const origin = "http://localhost:5174";
const salon = {
  _id: id(1), owner: id(2), salonName: "Fixture salon", isProfileComplete: true,
  email: "private@example.test", phone: "private phone", address: { city: "Kathmandu" },
  workingHours: { monday: "09:00-17:00" },
  publicBooking: { enabled: true, slug: "fixture-salon", confirmationMode: "approval", minimumLeadMinutes: 60, bookingHorizonDays: 30 },
};
const service = { _id: id(3), salon: salon._id, name: "Fixture cut", description: "Fixture", price: 1500, duration: 30 };
const employee = { _id: id(4), salon: salon._id, name: "Employee", email: "private@example.test",
  assignedServices: [service._id],
  schedule: { monday: { enabled: true, startTime: "09:00", endTime: "17:00" } } };
const key = "04223565-d161-49dc-88af-39b66bcab95b";
const booking = {
  serviceId: String(service._id), employee: "any", date: "2030-01-07", startTime: "10:00",
  quoteVersion: quoteVersion(service), contact: { name: "Test Guest", phone: "9812345678", email: "guest@example.test" },
};
const query = (value) => {
  const result = () => typeof value === "function" ? value() : value;
  return {
    select() { return this; }, hint() { return this; }, session() { return this; }, sort() { return this; }, limit() { return this; }, populate() { return this; },
    read() { return this; }, readConcern() { return this; }, lean: async () => result(), then(resolve, reject) { return Promise.resolve(result()).then(resolve, reject); },
  };
};
const eq = (left, right) => String(left) === String(right);

function fixtureEnvironment(t) {
  const values = { SALONSATHI_RUNTIME: "isolated", NODE_ENV: "test", PUBLIC_BOOKING_DEPLOYMENT_READY: "true",
    PUBLIC_BOOKING_ORIGIN: origin, PUBLIC_BOOKING_FINGERPRINT_KEY: "ab".repeat(32), CSRF_SECRET: "isolated-test-fixture-secret" };
  for (const [name, value] of Object.entries(values)) {
    const saved = process.env[name];
    process.env[name] = value;
    t.after(() => { if (saved === undefined) delete process.env[name]; else process.env[name] = saved; });
  }
}

function fakeConnection(indexes = { ...bookingIndexes, ...requiredExistingIndexes }, replica = true) {
  const readSession = { withTransaction: (fn) => fn(), endSession: async () => {} };
  return { startSession: async () => readSession, db: {
    command: async () => ({ ...(replica && { setName: "fixture" }), isWritablePrimary: true, logicalSessionTimeoutMinutes: 30 }),
    collection: (name) => ({
      listIndexes: () => ({ toArray: async () => indexes[name] || [] }),
      findOne: async (filter, options) => { assert.equal(options.session, readSession); return null; },
    }),
  } };
}

async function setup(t) {
  fixtureEnvironment(t);
  t.mock.method(inAppNotifications, "deliverAppointment", async () => {});
  const state = { now: new Date("2030-01-07T02:00:00Z"), enabled: true, ableStaff: true, availableService: true,
    counters: new Map(), contacts: [], appointments: [], redisReady: true };
  const redisClient = {
    get: async () => localId,
    get isReady() { return state.redisReady; },
    on() {}, connect: async () => {}, ping: async () => "PONG",
    withAbortSignal(signal) {
      assert.ok(signal instanceof AbortSignal);
      return { sendCommand: async ([command, , , target]) => {
        if (command === "PING") return "PONG";
        assert.equal(command, "EVAL");
        const next = (state.counters.get(target) || 0) + 1;
        state.counters.set(target, next);
        return next;
      } };
    },
  };
  t.mock.method(redis, "createClient", () => redisClient);
  setExpiryProbe(() => true);
  t.after(async () => { setExpiryProbe(() => false); await closeRedis(); });
  await connectRedis({ SALONSATHI_LOCAL_RESOURCE_ID: localId, SALONSATHI_DISPOSABLE_APPROVAL: localId, SALONSATHI_RUNTIME: "isolated", REDIS_URL: "redis://127.0.0.1:6381" });
  assert.equal(await verifyBookingStorage(fakeConnection()), true);
  const configuredSalon = () => ({
    ...salon, ...state.profile, publicBooking: { ...salon.publicBooking, ...state.savedSettings, enabled: state.enabled },
    async save({ session }) {
      assert.ok(session);
      state.savedSettings = { ...this.publicBooking };
      state.enabled = state.savedSettings.enabled;
    },
  });
  t.mock.method(Salon, "findOne", (filter) => query(
    (filter.owner ? eq(filter.owner, salon.owner) : filter["publicBooking.slug"] === salon.publicBooking.slug
      && (!filter["publicBooking.enabled"] || state.enabled)) ? configuredSalon() : null));
  t.mock.method(Salon, "findOneAndUpdate", (filter, change, options) => {
    assert.ok(options.session);
    assert.deepEqual(change, { $inc: { schedulingRevision: 1 } });
    return query(eq(filter._id, salon._id) && (!filter.owner || eq(filter.owner, salon.owner)) ? configuredSalon() : null);
  });
  t.mock.method(Salon, "aggregate", (pipeline) => {
    assert.deepEqual(pipeline[1], { $project: { _id: 0, now: "$$NOW" } });
    return query([{ now: state.clockReads?.shift() || state.now }]);
  });
  t.mock.method(Service, "find", (filter) => query(eq(filter.salon, salon._id) && state.availableService ? [service] : []));
  t.mock.method(Service, "findOne", (filter) => query(eq(filter._id, service._id) && state.availableService ? service : null));
  t.mock.method(Service, "exists", (filter) => query(eq(filter._id, service._id) && state.availableService ? service : null));
  t.mock.method(Service, "findOneAndUpdate", (filter, change, options) => {
    assert.ok(options.session);
    assert.equal(filter.isAvailable, true);
    return query(eq(filter._id, service._id) && eq(filter.salon, salon._id) && state.availableService ? service : null);
  });
  const staff = (filter) => state.ableStaff && eq(filter.salon, salon._id) && filter.status === "active"
    && (!filter.assignedServices || eq(filter.assignedServices, service._id)) && (!filter._id || eq(filter._id, employee._id)) ? employee : null;
  t.mock.method(Staff, "find", (filter) => query(staff(filter) ? [employee] : []));
  t.mock.method(Staff, "findOne", (filter) => query(staff(filter)));
  t.mock.method(Staff, "findOneAndUpdate", (filter, values, options) => {
    assert.ok(options.session);
    return query(staff(filter));
  });
  t.mock.method(SalonCustomer, "findOne", (filter) => {
    assert.ok(eq(filter.salon, salon._id));
    assert.equal(filter.status, "active");
    return query(() => state.contacts.find(contact => eq(contact._id, filter._id)
      && eq(contact.salon, filter.salon) && contact.status === filter.status) ?? null);
  });
  t.mock.method(SalonCustomer, "exists", (filter) => {
    assert.equal(filter.salon, salon._id);
    return query(state.contacts.find((contact) => filter.phoneKey.$in.includes(contact.phoneKey)));
  });
  t.mock.method(SalonCustomer, "create", async ([body], { session }) => {
    assert.ok(session);
    const row = { _id: id(30 + state.contacts.length), status: "active", ...body };
    state.contacts.push(row);
    return [row];
  });
  t.mock.method(Appointment, "find", (filter) => query(() => state.appointments.filter((row) => {
    if (!eq(row.salon, filter.salon)) return false;
    if (!filter.$expr) return true;
    assert.ok(JSON.stringify(filter.$expr).includes("$$NOW"));
    return filter.status.$in.includes(effectiveBookingStatus(row, state.now))
      && row.appointmentDate >= filter.appointmentDate.$gte && (!filter.appointmentDate.$lt || row.appointmentDate < filter.appointmentDate.$lt)
      && (!filter._id || !eq(filter._id.$ne, row._id));
  })));
  t.mock.method(Appointment, "findOne", (filter) => query(() => state.appointments.find((row) => eq(row.salon, filter.salon)
    && (filter.idempotencyDigest ? row.idempotencyDigest === filter.idempotencyDigest : eq(row._id, filter._id))) || null));
  t.mock.method(Appointment, "create", async ([body], { session }) => {
    assert.ok(session);
    const row = new Appointment({ ...body, _id: id(10 + state.appointments.length) });
    await row.validate();
    state.appointments.push(row.toObject());
    return [row];
  });
  t.mock.method(Appointment, "findOneAndUpdate", (filter, update, options) => {
    assert.ok(options.session);
    assert.equal(options.returnDocument, "after");
    assert.equal(Object.hasOwn(options, "new"), false);
    return query(() => {
      const row = state.appointments.find((entry) => eq(entry._id, filter._id) && eq(entry.salon, filter.salon)
        && entry.status === filter.status && entry.bookingSource === filter.bookingSource);
      const expression = filter.$expr?.$and[1];
      if (!row || (expression && !(row.pendingExpiresAt instanceof Date))
        || (expression?.$lte && row.pendingExpiresAt > state.now)
        || (expression?.$gt && row.pendingExpiresAt <= state.now)) return null;
      for (const [name, value] of Object.entries(update.$set)) {
        if (name.startsWith("receiptSnapshot.")) row.receiptSnapshot[name.split(".")[1]] = value;
        else if (!name.includes(".")) row[name] = value;
      }
      if (update.$currentDate?.expiredAt) row.expiredAt = state.now;
      if (update.$push?.statusHistory) (row.statusHistory ??= []).push(update.$push.statusHistory);
      return row;
    });
  });
  let tail = Promise.resolve();
  t.mock.method(mongoose, "startSession", async () => ({
    withTransaction(fn) {
      const next = tail.then(async () => {
        const snapshot = [state.appointments.slice(), state.contacts.slice()];
        let result;
        try { result = await fn(); }
        catch (error) { [state.appointments, state.contacts] = snapshot; throw error; }
        if (state.unknownCommit) {
          state.unknownCommit = false;
          throw Object.assign(new Error("simulated commit response loss"), { hasErrorLabel: (label) => label === "UnknownTransactionCommitResult" });
        }
        return result;
      });
      tail = next.catch(() => {});
      return next;
    }, endSession: async () => {},
  }));
  return state;
}

function invoke(method, path, options = {}) {
  return new Promise((resolve, reject) => {
    const headers = { origin, "x-salonsathi-session": "anonymous", "idempotency-key": key, ...options.headers };
    const req = {
      method, url: path, query: options.query || {}, body: options.body, headers, cookies: { ...options.cookies }, ip: "192.0.2.4",
      get(name) { return headers[name.toLowerCase()]; }, is() { return true; },
    };
    const sent = {};
    const res = {
      statusCode: 200, set(name, value) { sent[name] = value; return this; },
      status(code) { this.statusCode = code; return this; },
      cookie(name, value) { req.cookies[name] = value; return this; },
      json(body) { resolve({ status: this.statusCode, body, headers: sent }); },
    };
    if (options.csrf) headers["x-csrf-token"] = generateCsrfToken(req, res);
    doubleCsrfProtection(req, res, (error) => {
      if (error) return resolve({ status: error.statusCode, body: { code: error.code } });
      (options.router || routes)(req, res, (routeError) => routeError ? reject(routeError) : resolve({ status: 404 }));
    });
  });
}

const requestBooking = (options = {}) => invoke("POST", "/fixture-salon/appointments", { body: booking, csrf: true, ...options });
const slots = (selection = {}) => invoke("GET", "/fixture-salon/availability", {
  query: { date: booking.date, serviceId: booking.serviceId, employee: "any", ...selection },
});

test("readiness is opt-in with validated origin and verifies required unique and worker indexes", async (t) => {
  fixtureEnvironment(t);
  assert.equal(bookingOrigin(), origin);
  assert.equal(bookingOrigin({ ...process.env, SALONSATHI_RUNTIME: "primary" }), null);
  assert.equal(bookingOrigin({ ...process.env, PUBLIC_BOOKING_ORIGIN: "https://example.test/path" }), null);
  assert.equal(bookingOrigin({ ...process.env, PUBLIC_BOOKING_DEPLOYMENT_READY: "false" }), null);
  assert.equal(await verifyBookingStorage(fakeConnection(bookingIndexes, false)), false);
  assert.equal(await verifyBookingStorage(fakeConnection({ salons: bookingIndexes.salons })), false);
  assert.equal(await verifyBookingStorage(fakeConnection()), true);
});

test("public catalogue and staff serialize only allowlisted fields and hide disabled, unknown or archived data", async (t) => {
  const fixture = await setup(t);
  const result = await invoke("GET", "/fixture-salon");
  assert.equal(result.status, 200);
  assert.equal(result.headers["Cache-Control"], "no-store");
  assert.deepEqual(result.body.services.map(({ id }) => id), [booking.serviceId]);
  assert.equal(result.body.services[0].quoteVersion, booking.quoteVersion);
  assert.equal(result.body.salon.phone, undefined);
  assert.equal(result.body.salon.email, undefined);
  assert.equal(result.body.salon._id, undefined);
  const people = await invoke("GET", "/fixture-salon/staff", { query: { serviceId: booking.serviceId } });
  assert.deepEqual(people.body.employees, [{ id: String(employee._id), name: employee.name }]);
  fixture.ableStaff = false;
  assert.deepEqual((await invoke("GET", "/fixture-salon/staff", { query: { serviceId: booking.serviceId } })).body.employees, []);
  fixture.availableService = false;
  assert.deepEqual((await invoke("GET", "/fixture-salon")).body.services, []);
  assert.equal((await invoke("GET", "/fixture-salon/staff", { query: { serviceId: booking.serviceId } })).status, 404);
  fixture.enabled = false;
  assert.equal((await invoke("GET", "/fixture-salon")).status, 404);
  assert.equal((await invoke("GET", "/unknown-salon")).status, 404);
});

test("availability applies lead time, horizon, lunch, validation and specific staff scope", async (t) => {
  const state = await setup(t);
  state.now = new Date("2030-01-07T03:45:00Z");
  const valid = await slots();
  assert.equal(valid.status, 200);
  assert.equal(valid.body.slots[0], "10:30");
  assert.ok(!valid.body.slots.includes("13:00"));
  assert.deepEqual((await slots({ date: "2030-02-25" })).body.slots, []);
  assert.equal((await slots({ date: "2030-02-31" })).status, 400);
  assert.equal((await slots({ serviceId: "bad" })).status, 400);
  assert.equal((await slots({ employee: String(id(90)) })).status, 404);
  state.ableStaff = false;
  assert.deepEqual((await slots()).body.slots, []);
});

test("anonymous submission validates CSRF, origin and payload and saves server price, duration, employee and deadline", async (t) => {
  const state = await setup(t);
  assert.equal((await requestBooking({ csrf: false })).body.code, "EBADCSRFTOKEN");
  assert.equal((await requestBooking({ headers: { origin: "https://outside.test" } })).status, 403);
  assert.equal((await requestBooking({ body: { ...booking, startTime: "24:05" } })).status, 400);
  assert.equal((await requestBooking({ body: { ...booking, contact: { name: "Guest", phone: "+441234567890" } } })).status, 400);
  assert.equal((await requestBooking({ body: { ...booking, price: 1 } })).status, 400);
  const created = await requestBooking();
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.match(created.body.receipt.reference, /^[A-F\d]{32}$/);
  assert.equal(created.body.receipt.status, "pending");
  assert.equal(created.body.receipt.pendingExpiresAt - state.now, HOLD_MS);
  assert.equal(created.body.receipt.employeeName, employee.name);
  assert.equal(created.body.receipt.price, service.price);
  assert.equal(created.body.receipt.duration, service.duration);
  assert.equal(created.body.receipt.guestContact, undefined);
  assert.equal(state.appointments[0].customer, undefined);
  assert.equal(state.contacts[0].phone, "+9779812345678");
  assert.equal(state.contacts[0].email, undefined);
  assert.equal(state.appointments[0].guestContact.email, booking.contact.email);
});

test("replay uses the same receipt and deadline and cannot substitute the payload or extend an expired hold", async (t) => {
  const state = await setup(t);
  const first = await requestBooking();
  assert.equal(first.status, 201);
  const replay = await requestBooking({ body: { ...booking, contact: { ...booking.contact, phone: "+977 9812345678" } } });
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.body.receipt, first.body.receipt);
  assert.equal((await requestBooking({ body: { ...booking, startTime: "10:15" } })).body.code, "KEY_REUSED");
  state.now = new Date(state.now.getTime() + HOLD_MS);
  state.enabled = false;
  const expired = await requestBooking();
  assert.equal(expired.body.receipt.status, "expired");
  assert.equal(expired.body.receipt.reference, first.body.receipt.reference);
  assert.equal(state.appointments.length, 1);
});

test("phone collision never updates or links existing contacts and a different attempt cannot take the same slot", async (t) => {
  const state = await setup(t);
  const prior = { _id: id(90), phoneKey: "09812345678", name: "Existing", status: "inactive", user: id(91) };
  state.contacts.push(prior);
  const original = await requestBooking();
  assert.equal(original.status, 201);
  assert.equal(state.appointments[0].needsContactReview, true);
  assert.equal(state.appointments[0].customerContact, undefined);
  assert.equal(state.appointments[0].customer, undefined);
  assert.deepEqual(state.contacts, [prior]);
  const otherKey = "15334676-d161-49dc-88af-39b66bcab95b";
  assert.equal((await requestBooking({ headers: { "idempotency-key": otherKey } })).body.code, "SLOT_UNAVAILABLE");
  assert.equal(state.appointments.length, 1);
});

test("submission fails closed on Redis outage and applies a distinct submission limiter", async (t) => {
  const state = await setup(t);
  for (let index = 0; index < 12; index++) {
    assert.equal((await requestBooking({ body: { ...booking, date: "not-a-date" } })).status, 400);
  }
  assert.equal((await requestBooking()).status, 429);
  assert.equal((await slots()).status, 200);
  state.redisReady = false;
  assert.equal((await requestBooking()).status, 503);
  assert.equal(state.appointments.length, 0);
});

test("effective capacity releases at the database deadline while malformed and non-public pending rows block", async (t) => {
  const state = await setup(t);
  assert.equal((await requestBooking()).status, 201);
  const row = state.appointments[0];
  state.now = new Date(row.pendingExpiresAt.getTime() - 1);
  assert.ok(!(await slots()).body.slots.includes("10:00"));
  state.now = row.pendingExpiresAt;
  assert.ok((await slots()).body.slots.includes("10:00"));
  delete row.pendingExpiresAt;
  assert.ok(!(await slots()).body.slots.includes("10:00"));
  row.bookingSource = undefined;
  assert.ok(!(await slots()).body.slots.includes("10:00"));
});

test("owner confirmation and expiry share the salon guard and only one simulated transition can win", async (t) => {
  const state = await setup(t);
  assert.equal((await requestBooking()).status, 201);
  const row = state.appointments[0];
  const confirm = () => changeReservation({ salonId: salon._id, ownerId: salon.owner, appointmentId: row._id, changes: { status: "confirmed" } });
  assert.equal(await expireReservation(salon._id, row._id), null);
  state.now = new Date(row.pendingExpiresAt.getTime() - 1);
  const [confirmed, early] = await Promise.all([confirm(), expireReservation(salon._id, row._id)]);
  assert.equal(confirmed.status, "confirmed");
  assert.deepEqual(row.statusHistory.map(({ from, to, actor }) => [from, to, actor]), [
    [null, "pending", "public"], ["pending", "confirmed", "owner"],
  ]);
  assert.equal(early, null);
  state.now = row.pendingExpiresAt;
  assert.equal(await expireReservation(salon._id, row._id), null);
  assert.ok(!(await slots()).body.slots.includes("10:00"));
  row.status = "pending"; // Separate simulated race with the clock at the deadline.
  state.enabled = false;
  const [approval, expiry] = await Promise.allSettled([confirm(), expireReservation(salon._id, row._id)]);
  assert.equal(approval.reason.code, "HOLD_EXPIRED");
  assert.equal(expiry.value.status, "expired");
  assert.equal(row.expiredAt, state.now);
  assert.equal(state.appointments.length, 1);
  const owner = await new Promise((resolve) => ownerController.getSalonAppointments({ userId: salon.owner }, {
    status() { return this; }, json: resolve,
  }));
  assert.equal(owner.appointments[0].status, "expired");
  assert.equal(owner.appointments[0].requestFingerprint, undefined);
  assert.equal(owner.appointments[0].guestContact, undefined);
});

test("an expired hold appends one system status event and exposes history only to the owner API", async (t) => {
  const state = await setup(t);
  const result = await requestBooking();
  assert.equal(result.status, 201);
  assert.equal(result.body.receipt.statusHistory, undefined);
  assert.equal(Appointment.schema.path("statusHistory").options.select, false);
  const [row] = state.appointments;
  state.now = row.pendingExpiresAt;
  assert.ok(await expireReservation(salon._id, row._id));
  assert.equal(await expireReservation(salon._id, row._id), null);
  const owner = await new Promise((resolve) => ownerController.getAppointmentById({ userId: salon.owner, params: { id: row._id } }, {
    status() { return this; }, json: resolve,
  }));
  assert.deepEqual(owner.appointment.statusHistory.map(({ from, to, actor }) => [from, to, actor]), [
    [null, "pending", "public"], ["pending", "expired", "system"],
  ]);
  assert.equal(owner.appointment.statusHistory[1].at.getTime(), state.now.getTime());
});

test("expiry retries with bounded backoff and concurrent restarted workers preserve the same records", async () => {
  let now = new Date("2030-01-07T03:00:00Z");
  const row = { _id: id(50), salon: id(1), pendingExpiresAt: now };
  let attempts = 0;
  let expired = 0;
  const load = async () => ({ rows: [row], now });
  const expire = async () => {
    attempts++;
    if (attempts === 1) throw new Error("transient fixture");
    if (expired === 0) { expired++; return row; }
    return null;
  };
  const worker = createBookingExpiryWorker({ policy, load, expire, report() {} });
  await worker.runBatch();
  await worker.runBatch();
  assert.equal(attempts, 1);
  now = new Date(now.getTime() + 31_000);
  await Promise.all([worker.runBatch(), createBookingExpiryWorker({ policy, load, expire, report() {} }).runBatch()]);
  assert.equal(attempts, 3);
  assert.equal(expired, 1);
});


test("ambiguous database commit resolves through the majority idempotency lookup without a second booking", async (t) => {
  const fixture = await setup(t);
  fixture.unknownCommit = true;
  const result = await requestBooking();
  assert.equal(result.status, 200);
  assert.equal(result.body.replayed, true);
  assert.equal(result.body.receipt.reference, fixture.appointments[0].publicReference);
  assert.equal(fixture.appointments.length, 1);
  assert.equal(fixture.contacts.length, 1);
});

test("slot and quote changes never save charges, and a simulated rollback does not leave a contact", async (t) => {
  const fixture = await setup(t);
  assert.equal((await requestBooking({ body: { ...booking, quoteVersion: "f".repeat(64) } })).body.code, "BOOKING_CHANGED");
  fixture.clockReads = [fixture.now, new Date("2030-01-07T03:45:00Z")];
  assert.equal((await requestBooking()).body.code, "SLOT_UNAVAILABLE");
  assert.equal(fixture.appointments.length, 0);
  assert.equal(fixture.contacts.length, 0);
  assert.equal((await requestBooking({ body: { ...booking, date: "2030-02-25" } })).body.code, "SLOT_UNAVAILABLE");
});

test("simultaneous submissions with the same or different keys share a simulated single reservation", async (t) => {
  const fixture = await setup(t);
  const otherKey = "15334676-d161-49dc-88af-39b66bcab95b";
  const results = await Promise.all([requestBooking(), requestBooking(), requestBooking({ headers: { "idempotency-key": otherKey } })]);
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 201, 409]);
  assert.equal(fixture.appointments.length, 1);
  assert.equal(fixture.contacts.length, 1);
});


test("booking settings are owner-scoped, enforce the approved lead time and gate enabling on the calendar audit", async (t) => {
  const state = await setup(t);
  const fake = fakeConnection();
  const originalDb = mongoose.connection.db;
  mongoose.connection.db = fake.db;
  t.after(() => { mongoose.connection.db = originalDb; });
  t.mock.method(mongoose.connection, "startSession", fake.startSession);
  const update = (userId, body) => new Promise((resolve) => bookingSettings.update({ userId, body }, {
    code: 200, status(value) { this.code = value; return this; }, json(data) { resolve({ status: this.code, data }); },
  }));
  assert.equal((await update(id(91), { enabled: false })).status, 404);
  assert.equal((await update(salon.owner, { minimumLeadMinutes: 29 })).status, 400);
  assert.equal((await update(salon.owner, { enabled: false })).status, 200);
  state.appointments.push({
    _id: id(58), salon: salon._id, staff: null, status: "pending", appointmentDate: new Date("2030-01-07"),
    startTime: "10:00", duration: 30, service: service._id,
  });
  assert.equal((await update(salon.owner, { enabled: true })).status, 409);
  assert.equal(state.enabled, false);
  state.appointments.length = 0;
  assert.equal((await update(salon.owner, { enabled: true })).status, 200);
  assert.equal(state.enabled, true);
  state.redisReady = false;
  assert.equal((await update(salon.owner, { enabled: true })).status, 409);
  assert.equal((await update(salon.owner, { enabled: false })).status, 200);
});

test("the booking settings API enforces owner scope, CSRF, validated fields and reports readiness safely", async (t) => {
  const state = await setup(t);
  const fake = fakeConnection();
  const originalDb = mongoose.connection.db;
  mongoose.connection.db = fake.db;
  t.after(() => { mongoose.connection.db = originalDb; });
  t.mock.method(mongoose.connection, "startSession", fake.startSession);
  const secret = "settings-booking-offline-signing-fixture";
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; });
  const scope = "ef".repeat(16);
  const staffUser = id(92);
  t.mock.method(User, "findById", (userId) => query({ role: eq(userId, staffUser) ? "staff" : "salonOwner", sessionVersion: 0, isActive: true }));
  t.mock.method(RevokedSession, "findOne", () => query(null));
  const settingsRequest = (method, userId, body, csrf = true) => invoke(method, "/my-salon/booking-settings", {
    router: salonRoutes, headers: { "x-salonsathi-session": scope }, body, csrf,
    cookies: userId ? { [authCookieName(scope)]: jwt.sign({ userId: String(userId), tabSession: scope, aud: authAudience() }, secret, { expiresIn: "5m" }) } : {},
  });

  assert.equal((await settingsRequest("GET")).status, 401);
  assert.equal((await settingsRequest("GET", staffUser)).status, 403);
  assert.equal((await settingsRequest("GET", id(91))).status, 404);
  assert.equal((await settingsRequest("PATCH", id(91), { enabled: false })).status, 404);
  assert.equal((await settingsRequest("PATCH", salon.owner, { enabled: false }, false)).status, 403);
  assert.equal((await settingsRequest("PATCH", salon.owner, { enabled: false, salon: id(91) })).status, 400);
  assert.equal((await settingsRequest("PATCH", salon.owner, { bookingHorizonDays: 31 })).status, 400);
  assert.equal((await settingsRequest("PATCH", staffUser, { cancellationInstructions: "Call the salon" })).status, 403);
  assert.equal((await settingsRequest("PATCH", salon.owner, { reschedulingInstructions: "x".repeat(501) })).status, 400);
  assert.equal(state.enabled, true);

  const read = await settingsRequest("GET", salon.owner);
  assert.equal(read.status, 200);
  assert.deepEqual(read.body.readiness, { profileComplete: true, openingHoursValid: true });
  assert.equal(read.body.bookingUrl, `${origin}/book/fixture-salon`);
  assert.ok(!JSON.stringify(read.body).includes("private@example.test"));
  assert.equal(read.body.settings.cancellationInstructions, "");
  const saved = await settingsRequest("PATCH", salon.owner, {
    cancellationInstructions: "  Call the salon to cancel.  ", reschedulingInstructions: "Ask the salon for a new slot.",
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.settings.cancellationInstructions, "Call the salon to cancel.");
  assert.equal((await settingsRequest("GET", salon.owner)).body.settings.reschedulingInstructions, "Ask the salon for a new slot.");
  const catalogue = await invoke("GET", "/fixture-salon");
  assert.equal(catalogue.body.policy.cancellationInstructions, "Call the salon to cancel.");
  assert.equal(catalogue.body.policy.reschedulingInstructions, "Ask the salon for a new slot.");
  state.redisReady = false;
  const gated = await settingsRequest("GET", salon.owner);
  assert.equal(gated.body.deploymentReady, false);
  assert.equal(gated.body.bookingUrl, null);
  assert.equal((await settingsRequest("PATCH", salon.owner, { cancellationInstructions: "" })).status, 200);
  assert.equal(state.savedSettings.cancellationInstructions, "");
  assert.equal(state.enabled, true, "copy edits do not change public booking enablement");
  assert.equal((await settingsRequest("PATCH", salon.owner, { enabled: false })).status, 200);
  assert.equal(state.enabled, false);
  const denied = await settingsRequest("PATCH", salon.owner, { enabled: true });
  assert.equal(denied.status, 409);
  assert.match(denied.body.message, /deployment checks/);
});

test("settings changes leave reservations and approval hold deadlines intact", async (t) => {
  const state = await setup(t);
  const fake = fakeConnection();
  const originalDb = mongoose.connection.db;
  mongoose.connection.db = fake.db;
  t.after(() => { mongoose.connection.db = originalDb; });
  t.mock.method(mongoose.connection, "startSession", fake.startSession);
  assert.equal((await requestBooking()).status, 201);
  const snapshot = JSON.stringify(state.appointments);
  assert.ok(state.appointments[0].pendingExpiresAt instanceof Date);

  const update = (body) => new Promise((resolve) => bookingSettings.update({ userId: salon.owner, body }, {
    code: 200, status(value) { this.code = value; return this; }, json(data) { resolve({ status: this.code, data }); },
  }));
  assert.equal((await update({ enabled: false })).status, 200);
  assert.equal((await invoke("GET", "/fixture-salon")).status, 404);
  state.profile = { isProfileComplete: false };
  assert.match((await update({ enabled: true })).data.message, /business profile/);
  assert.equal(state.enabled, false);
  state.profile = { workingHours: { monday: "" } };
  assert.match((await update({ enabled: true })).data.message, /opening hours/);
  state.profile = {};
  const enabled = await update({ enabled: true, confirmationMode: "automatic", bookingHorizonDays: 14 });
  assert.equal(enabled.status, 200, enabled.data.message);
  assert.equal(state.enabled, true);
  assert.equal(JSON.stringify(state.appointments), snapshot);
  assert.equal(Appointment.create.mock.callCount(), 1);
  assert.equal(Appointment.findOneAndUpdate.mock.callCount(), 0);
});

test("automatic confirmation carries no deadline and a malformed approval hold cannot be confirmed", async (t) => {
  const state = await setup(t);
  state.savedSettings = { confirmationMode: "automatic" };
  const automatic = await requestBooking();
  assert.equal(automatic.body.receipt.status, "confirmed");
  assert.equal(automatic.body.receipt.pendingExpiresAt, null);
  const row = state.appointments[0];
  assert.equal(await expireReservation(salon._id, row._id), null);
  row.status = "pending";
  await assert.rejects(changeReservation({
    salonId: salon._id, ownerId: salon.owner, appointmentId: row._id, changes: { status: "confirmed" },
  }), { code: "HOLD_INVALID" });
  assert.equal(await expireReservation(salon._id, row._id), null);
});


test("an owner cannot activate booking after this process skipped the expiry worker", async (t) => {
  await setup(t);
  assert.equal(await verifyBookingStorage(fakeConnection({}, true)), false);
  setExpiryProbe(() => false);
  const probe = t.mock.method(mongoose.connection, "startSession", () => assert.fail("A settings request must not re-activate an uninitialized process"));
  assert.equal(await bookingIsReady({ recheck: true }), false);
  assert.equal(probe.mock.callCount(), 0);
});

test("readiness compares index filters independent of field order and rejects a hidden worker index", async (t) => {
  fixtureEnvironment(t);
  const indexes = structuredClone({ ...bookingIndexes, ...requiredExistingIndexes });
  const worker = indexes.appointments.find((index) => index.name === "public_booking_due");
  worker.partialFilterExpression = { status: "pending", pendingExpiresAt: { $type: "date" }, bookingSource: "public" };
  assert.equal(await verifyBookingStorage(fakeConnection(indexes)), true);
  worker.hidden = true;
  assert.equal(await verifyBookingStorage(fakeConnection(indexes)), false);
});

test("expiry scans use the verified due index and remain bounded", async (t) => {
  const now = new Date("2030-01-07T03:00:00Z");
  const original = mongoose.connection.db;
  mongoose.connection.db = { command: async () => ({ localTime: now }) };
  t.after(() => { mongoose.connection.db = original; });
  t.mock.method(Appointment, "find", (filter) => {
    assert.equal(filter.bookingSource, "public");
    assert.equal(filter.status, "pending");
    assert.deepEqual(filter.pendingExpiresAt, { $type: "date", $lte: now });
    const result = query([]);
    result.hint = (name) => { assert.equal(name, "public_booking_due"); return result; };
    result.limit = (count) => { assert.equal(count, 50); return result; };
    return result;
  });
  await createBookingExpiryWorker({ policy, expire: () => assert.fail("No due rows") }).runBatch();
});

test("same-key replay tracks owner reschedules without changing the reference, quote or hold deadline", async (t) => {
  const state = await setup(t);
  const created = (await requestBooking()).body.receipt;
  const row = state.appointments[0];
  const change = (changes) => changeReservation({ salonId: salon._id, ownerId: salon.owner, appointmentId: row._id, changes });
  await change({ startTime: "11:00" });
  const pending = (await requestBooking()).body.receipt;
  assert.equal(pending.startTime, "11:00");
  assert.equal(pending.reference, created.reference);
  assert.equal(pending.pendingExpiresAt.getTime(), created.pendingExpiresAt.getTime());
  await change({ status: "confirmed", startTime: "11:30" });
  const confirmed = (await requestBooking()).body.receipt;
  assert.equal(confirmed.status, "confirmed");
  assert.equal(confirmed.startTime, "11:30");
  assert.equal(confirmed.reference, created.reference);
  assert.equal(confirmed.price, created.price);
  assert.equal(confirmed.duration, created.duration);
});


test("a pending settings probe does not disable healthy public traffic and an initialized worker can recover readiness", async (t) => {
  await setup(t);
  const fake = fakeConnection();
  const oldDb = mongoose.connection.db;
  t.after(() => { mongoose.connection.db = oldDb; });
  t.mock.method(mongoose.connection, "startSession", fake.startSession);
  let finish;
  const pendingHello = new Promise((resolve) => { finish = resolve; });
  mongoose.connection.db = { ...fake.db, command: () => pendingHello };
  const recheck = bookingIsReady({ recheck: true });
  assert.equal(await bookingIsReady(), true);
  finish({ isWritablePrimary: true });
  assert.equal(await recheck, false);
  assert.equal(await bookingIsReady(), false);
  mongoose.connection.db = fake.db;
  assert.equal(await bookingIsReady({ recheck: true }), true);
});

test("existing owner appointment action rejects a public hold and refreshes only that salon's data", async (t) => {
  const state = await setup(t);
  assert.equal((await requestBooking()).status, 201);
  const row = state.appointments[0];
  const act = (userId, status) => new Promise((resolve) => ownerController.updateAppointment({
    userId, params: { id: row._id }, body: { status },
  }, {
    code: 200, status(code) { this.code = code; return this; },
    json(body) { resolve({ status: this.code, body }); },
  }));
  assert.equal((await act(id(88), "cancelled")).status, 404);
  assert.equal(row.status, "pending");
  const rejected = await act(salon.owner, "cancelled");
  assert.equal(rejected.status, 200);
  assert.equal(rejected.body.appointment.status, "cancelled");
  assert.equal(rejected.body.appointment.guestContact, undefined);
  assert.equal(rejected.body.appointment.idempotencyDigest, undefined);
  assert.equal((await act(salon.owner, "confirmed")).status, 409);
  assert.equal((await requestBooking()).body.receipt.status, "cancelled");
  assert.ok((await slots()).body.slots.includes("10:00"));
});

test("verified storage and a healthy Redis do not enable bookings without a healthy expiry worker", async t => {
  await setup(t);
  setExpiryProbe(() => false);
  assert.equal(await bookingIsReady(), false);
  const result = await invoke("GET", "/fixture-salon");
  assert.equal(result.status, 404);
  setExpiryProbe(() => true);
  assert.equal(await bookingIsReady(), true);
});
