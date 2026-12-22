const assert = require("node:assert/strict");
const test = require("node:test");
const jwt = require("jsonwebtoken");
const { Types } = require("mongoose");
const Appointment = require("../src/models/Appointment");
const Salon = require("../src/models/Salon");
const Staff = require("../src/models/Staff");
const Service = require("../src/models/Service");
const SalonCustomer = require("../src/models/SalonCustomer");
const InventoryProduct = require("../src/models/InventoryProduct");
const InventoryTransaction = require("../src/models/InventoryTransaction");
const User = require("../src/models/User");
const RevokedSession = require("../src/models/RevokedSession");
const routes = require("../src/routes/reportRoutes");
const { authCookieName } = require("../src/config/sessionCookies");
const { formatDateInNepal } = require("../src/services/appointmentScheduling");
const { effectiveBookingStatus } = require("../src/services/publicBookingPolicy");
const { getAppointmentReport, getStaffReport, getServiceReport } = require("../src/services/appointmentReports");
const { getCustomerReport } = require("../src/services/customerReports");
const { getInventoryReport } = require("../src/services/inventoryReports");
const { getOverviewReport } = require("../src/services/overviewReports");
const { getInventoryReport: legacyInventoryReport } = require("../src/controllers/inventoryController");
const { appointmentReportQuery, customerReportQuery, staffReportQuery, serviceReportQuery, inventoryReportQuery } = require("../src/validations/reportValidation");

const oid = (number) => new Types.ObjectId(number.toString(16).padStart(24, "0"));
const owner = oid(1), otherOwner = oid(2), salon = oid(3), otherSalon = oid(4);
const staff = oid(5), otherStaff = oid(6), service = oid(7), otherService = oid(8);
const inactiveStaff = oid(81), archivedService = oid(82);
const linkedContact = oid(83), localContact = oid(84), frequentContact = oid(85), foreignContact = oid(86), linkedAccount = oid(87);
const bottle = oid(200), box = oid(201), archivedProduct = oid(202), foreignProduct = oid(203), missingProduct = oid(204);
const asOf = new Date("2030-01-07T08:00:00Z");
const day = { from: "2030-01-07", to: "2030-01-07" };
const equals = (a, b) => a instanceof Types.ObjectId && b instanceof Types.ObjectId ? a.equals(b) : a === b;

const catalogue = {
  [User.collection.name]: [{ _id: linkedAccount, name: "Account name", role: "customer" }],
  [Staff.collection.name]: [
    { _id: staff, salon, name: "Stylist", status: "active" }, { _id: otherStaff, salon: otherSalon, name: "Foreign staff" },
    { _id: inactiveStaff, salon, name: "Former stylist", status: "inactive" },
  ],
  [Service.collection.name]: [
    { _id: service, salon, name: "Haircut", category: "Hair", price: 5000, duration: 99 },
    { _id: otherService, salon: otherSalon, name: "Foreign service", category: "Foreign category" },
    { _id: archivedService, salon, name: "Colour", category: "Archived [special]", isArchived: true, price: 10000, duration: 180 },
  ],
  [SalonCustomer.collection.name]: [
    { _id: linkedContact, salon, user: linkedAccount, name: "Guest name", phone: "+9779800000000" },
    { _id: localContact, salon }, { _id: frequentContact, salon }, { _id: foreignContact, salon: otherSalon, user: linkedAccount },
  ],
  [InventoryProduct.collection.name]: [
    { _id: bottle, salon, isActive: true, name: "Shampoo", sku: "S-1", category: "Hair", unit: "bottle", quantityOnHand: 12, lowStockThreshold: 2, costPriceCents: 211, sellingPriceCents: 299 },
    { _id: box, salon, isActive: true, name: "Gloves", category: "Supplies", unit: "box", quantityOnHand: 3, lowStockThreshold: 3, costPriceCents: 1234, sellingPriceCents: 2400 },
    { _id: archivedProduct, salon, isActive: false, name: "Old conditioner", category: "Hair", unit: "bottle", quantityOnHand: 39, lowStockThreshold: 3, costPriceCents: 3000, sellingPriceCents: 6000 },
    { _id: foreignProduct, salon: otherSalon, isActive: true, name: "Foreign inventory", category: "Hair", unit: "box", quantityOnHand: 88, lowStockThreshold: 0, costPriceCents: 100, sellingPriceCents: 200 },
  ],
};
const appointment = (number, status, overrides = {}) => ({
  _id: oid(number), salon, staff, service, status, price: 800, duration: 35, startTime: "10:00",
  appointmentDate: new Date("2030-01-07T00:00:00Z"), createdAt: new Date("2030-01-07T08:00:00Z"),
  notes: "private notes", guestContact: { phone: "example phone" }, customer: oid(50), publicReference: "private reference",
  ...overrides,
});

// Evaluate only the operators used by this report, against offline fixture records.
function field(row, path) {
  const [key, ...rest] = path.split(".");
  const value = row[key];
  if (!rest.length || !value) return value;
  return Array.isArray(value) ? value.map((item) => field(item, rest.join("."))) : field(value, rest.join("."));
}

function bsonType(value) {
  if (value instanceof Date) return "date";
  if (value instanceof Types.ObjectId) return "objectId";
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function evaluate(row, expression, variables) {
  if (typeof expression === "string" && expression.startsWith("$$")) return variables[expression.slice(2)];
  if (typeof expression === "string" && expression.startsWith("$")) return field(row, expression.slice(1));
  if (Array.isArray(expression)) return expression.map((value) => evaluate(row, value, variables));
  if (!expression || typeof expression !== "object" || expression instanceof Date || expression instanceof Types.ObjectId) return expression;
  const [[operator, args]] = Object.entries(expression);
  const evaluateValue = (value) => evaluate(row, value, variables);
  if (operator === "$cond") return evaluateValue(evaluateValue(args[0]) ? args[1] : args[2]);
  const values = Array.isArray(args) ? args.map(evaluateValue) : [];
  switch (operator) {
    case "$eq": return equals(values[0], values[1]);
    case "$ne": return !equals(values[0], values[1]);
    case "$lte": return values[0] <= values[1];
    case "$lt": return values[0] < values[1];
    case "$gte": return values[0] >= values[1];
    case "$gt": return values[0] > values[1];
    case "$and": return values.every(Boolean);
    case "$in": return values[1].some((value) => equals(values[0], value));
    case "$type": return bsonType(evaluateValue(args));
    case "$literal": return args;
    case "$divide": return values[0] / values[1];
    case "$subtract": return values[0] - values[1];
    case "$toLong":
    case "$toDecimal": return BigInt(evaluateValue(args));
    case "$multiply": return values[0] * values[1];
    case "$concat": return values.join("");
    case "$dateToString":
      assert.equal(args.timezone, "Asia/Kathmandu");
      assert.equal(args.format, "%Y-%m-%d");
      return formatDateInNepal(evaluateValue(args.date));
    case "$substrBytes": return values[0].slice(values[1], values[1] + values[2]);
    case "$arrayElemAt": return values[0]?.[values[1]];
    case "$ifNull": return values[0] ?? values[1];
    case "$toString": return String(evaluateValue(args));
    default: assert.fail(`Unexpected report expression ${operator}`);
  }
}

function matches(row, filter, variables) {
  return Object.entries(filter).every(([key, value]) => {
    if (key === "$expr") return evaluate(row, value, variables);
    const actual = field(row, key);
    if (value instanceof RegExp) return value.test(actual);
    if (!value || typeof value !== "object" || value instanceof Types.ObjectId) return equals(actual, value);
    return Object.entries(value).every(([operator, operand]) => {
      if (operator === "$gte") return bsonType(actual) === bsonType(operand) && actual >= operand;
      if (operator === "$lt") return bsonType(actual) === bsonType(operand) && actual < operand;
      if (operator === "$ne") return !equals(actual, operand);
      if (operator === "$type") return bsonType(actual) === operand;
      if (operator === "$exists") return (actual !== undefined) === operand;
      assert.fail(`Unexpected report match ${operator}`);
    });
  });
}

function aggregateFixtures(rows, pipeline, variables = {}) {
  return pipeline.reduce((current, stage) => {
    const [[operator, spec]] = Object.entries(stage);
    switch (operator) {
      case "$match": return current.filter((row) => matches(row, spec, variables));
      case "$project": return current.map((row) => Object.fromEntries(Object.entries({ _id: 1, ...spec })
        .filter(([, expression]) => expression !== 0)
        .map(([key, expression]) => [key, expression === 1 ? row[key] : evaluate(row, expression, variables)])));
      case "$addFields": return current.map((row) => ({ ...row, ...Object.fromEntries(
        Object.entries(spec).map(([key, expression]) => [key, evaluate(row, expression, variables)]),
      ) }));
      case "$facet": return [Object.fromEntries(Object.entries(spec).map(([name, steps]) => [name, aggregateFixtures(current, steps)]))];
      case "$group": {
        const groups = new Map();
        for (const row of current) {
          const id = evaluate(row, spec._id, variables);
          const key = `${bsonType(id)}:${id}`;
          if (!groups.has(key)) groups.set(key, { _id: id });
          const group = groups.get(key);
          for (const [name, accumulator] of Object.entries(spec)) {
            if (name === "_id") continue;
            const [[operation, expression]] = Object.entries(accumulator);
            const value = evaluate(row, expression, variables);
            if (operation === "$sum") {
              if (typeof value === "bigint") group[name] = (group[name] ?? 0n) + value;
              else group[name] = (group[name] ?? 0) + (typeof value === "number" ? value : 0);
            }
            else if (operation === "$min") group[name] = !Object.hasOwn(group, name) || value < group[name] ? value : group[name];
            else if (operation === "$first") { if (!Object.hasOwn(group, name)) group[name] = value ?? null; }
            else assert.fail(`Unexpected report accumulator ${operation}`);
          }
        }
        return [...groups.values()];
      }
      case "$sort": return [...current].sort((left, right) => {
        for (const [key, direction] of Object.entries(spec)) {
          if (String(left[key]) === String(right[key])) continue;
          // Comparing the underlying values keeps timestamps and numeric sorts ordered by value.
          return (left[key] == null || (right[key] != null && left[key] < right[key]) ? -1 : 1) * direction;
        }
        return 0;
      });
      case "$skip": return current.slice(spec);
      case "$limit": return current.slice(0, spec);
      case "$lookup": return current.map((row) => ({
        ...row, [spec.as]: aggregateFixtures(
          catalogue[spec.from], spec.pipeline,
          Object.fromEntries(Object.entries(spec.let).map(([key, expression]) => [key, evaluate(row, expression, variables)])),
        ),
      }));
      default: assert.fail(`Unexpected report stage ${operator}`);
    }
  }, rows);
}

function mockReport(t, rows) {
  return t.mock.method(Appointment, "aggregate", async (pipeline) => aggregateFixtures(rows, pipeline));
}

const report = (query = {}) => getAppointmentReport(salon, appointmentReportQuery.parse({ ...day, ...query }), asOf);

test("created and scheduled ranges use separate timestamps and count UTC and legacy appointment days", async (t) => {
  mockReport(t, [
    appointment(10, "completed", { createdAt: new Date("2030-01-06T07:00:00Z") }),
    appointment(11, "completed", { appointmentDate: new Date("2030-01-06T18:15:00Z") }),
    appointment(12, "pending", { appointmentDate: new Date("2030-01-07T18:15:00Z") }),
    appointment(13, "cancelled", { appointmentDate: new Date("2030-01-06T18:14:59.999Z"), createdAt: new Date("2030-01-07T18:15:00Z") }),
    appointment(14, "completed", { salon: otherSalon }),
  ]);
  const scheduled = await report();
  const created = await report({ basis: "created" });
  assert.equal(scheduled.data.totals.appointments, 2);
  assert.deepEqual(scheduled.data.daily, [{ date: day.from, count: 2, completedAppointmentValueNpr: 1600 }]);
  assert.deepEqual(scheduled.data.hours, [{ hour: 10, count: 2 }]);
  assert.deepEqual(created.data.daily, [{ date: day.from, count: 2, completedAppointmentValueNpr: 800 }]);
  assert.deepEqual(created.data.hours, []);
  assert.equal(created.data.rows.find((row) => row.appointmentId === String(oid(12))).scheduledDay, "2030-01-08");
  assert.equal(created.asOf, asOf.toISOString());
});

test("reports every status and applies public hold expiry exactly once at the report timestamp", async (t) => {
  const rows = [
    appointment(20, "pending", { bookingSource: "public", pendingExpiresAt: new Date(asOf.getTime() + 1) }),
    appointment(21, "pending", { bookingSource: "public", pendingExpiresAt: asOf }),
    appointment(22, "pending", { bookingSource: "public", pendingExpiresAt: "2030-01-07T07:00:00Z" }),
    appointment(23, "pending", { pendingExpiresAt: asOf }),
    appointment(24, "confirmed", { bookingSource: "public", pendingExpiresAt: asOf }),
    appointment(25, "completed"), appointment(26, "cancelled"), appointment(27, "noShow"), appointment(28, "expired"),
  ];
  mockReport(t, rows);
  const { data } = await report();
  assert.deepEqual(data.statusCounts, { pending: 3, confirmed: 1, completed: 1, cancelled: 1, noShow: 1, expired: 2 });
  assert.equal(data.totals.malformedPublicHolds, 1);
  for (const row of rows) {
    assert.equal(data.rows.find(({ appointmentId }) => appointmentId === String(row._id)).status, effectiveBookingStatus(row, asOf));
  }
  const expired = await report({ status: "expired", source: "public" });
  assert.equal(expired.data.totals.appointments, 1);
  assert.equal(expired.data.totals.attendanceRate, null);
});

test("rate denominators include all statuses for other filters and zero denominators remain null", async (t) => {
  mockReport(t, [appointment(30, "completed"), appointment(31, "noShow"), appointment(32, "cancelled"), appointment(33, "expired")]);
  const filtered = await report({ status: "completed" });
  assert.equal(filtered.data.totals.appointments, 1);
  assert.deepEqual(filtered.data.totals.ratePopulation, { completed: 1, noShow: 1, cancelled: 1 });
  assert.equal(filtered.data.totals.attendanceRate, 0.5);
  assert.equal(filtered.data.totals.cancellationRate, 1 / 3);
  assert.equal(filtered.data.totals.bookedMinutes, 35);
  assert.equal(filtered.data.daily[0].count, 1);

  const empty = await report({ from: "2030-01-08", to: "2030-01-09" });
  assert.equal(empty.data.totals.attendanceRate, null);
  assert.equal(empty.data.totals.cancellationRate, null);
  assert.deepEqual(empty.data.daily, [
    { date: "2030-01-08", count: 0, completedAppointmentValueNpr: 0 },
    { date: "2030-01-09", count: 0, completedAppointmentValueNpr: 0 },
  ]);
  assert.deepEqual(empty.data.rows, []);
  assert.deepEqual(empty.pagination, { page: 1, limit: 25, total: 0, pages: 0 });
});

test("sorting ties are stable and pages keep full totals with stored appointment values and safe rows", async (t) => {
  const aggregate = mockReport(t, [
    appointment(42, "completed"), appointment(40, "completed", { staff: otherStaff, service: otherService }),
    appointment(41, "completed"), appointment(43, "completed", { salon: otherSalon }),
  ]);
  const one = await report({ limit: "2" });
  const two = await report({ limit: "2", page: "2" });
  assert.deepEqual(one.data.rows.map((row) => row.appointmentId), [String(oid(42)), String(oid(41))]);
  assert.deepEqual(two.data.rows.map((row) => row.appointmentId), [String(oid(40))]);
  assert.equal(two.pagination.total, 3);
  assert.equal(two.pagination.pages, 2);
  assert.deepEqual(one.data.totals, two.data.totals);
  assert.deepEqual(one.data.daily, two.data.daily);
  assert.equal(two.data.totals.completedAppointmentValueNpr, 2400);
  assert.equal(two.data.totals.bookedMinutes, 105);
  assert.equal(two.data.rows[0].staffName, null);
  assert.equal(two.data.rows[0].serviceName, null);
  assert.equal(one.data.rows[0].serviceName, "Haircut");
  assert.deepEqual(Object.keys(one.data.rows[0]).sort(), [
    "appointmentId", "createdAt", "durationMinutes", "priceNpr", "scheduledDay", "serviceName", "source", "staffName", "startTime", "status",
  ]);
  const facets = aggregate.mock.calls[0].arguments[0].at(-1).$facet;
  const sort = facets.rows.find((step) => step.$sort);
  assert.deepEqual(sort.$sort, { scheduledDay: -1, startTime: -1, _id: -1 });
  assert.ok(facets.rows.findIndex((step) => step.$limit) < facets.rows.findIndex((step) => step.$lookup));
});

const signingKey = "reports-test-signing-fixture-only";
const cursor = (value) => ({
  select() { return this; },
  lean: async () => value,
  then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
});
function request(query, userId, path = "/appointments", body, csrf = true) {
  const router = body ? require("../src/routes/appointmentRoutes").paymentRoutes : routes;
  const cookies = userId ? { [authCookieName()]: jwt.sign({ userId: String(userId) }, signingKey, { expiresIn: "5m" }) } : {};
  return new Promise((resolve, reject) => {
    const req = { method: body ? "PATCH" : "GET", body, url: path, query, headers: {}, cookies };
    const headers = {};
    const res = {
      cookie(key, value) { cookies[key] = value; },
      code: 200, status(code) { this.code = code; return this; },
      set(key, value) { headers[key] = value; return this; },
      json(body) { resolve({ status: this.code, body, headers }); },
    };
    if (body && csrf) req.headers["x-csrf-token"] = require("../src/middleware/csrfMiddleware").generateCsrfToken(req, res);
    router(req, res, (error) => {
      if (error?.code === "EBADCSRFTOKEN") return resolve({ status: error.statusCode, body: { code: error.code } });
      return error ? reject(error) : resolve({ status: 404 });
    });
  });
}

function mockIdentity(t, role = "salonOwner") {
  const savedCsrf = process.env.CSRF_SECRET;
  process.env.CSRF_SECRET = "offline-payment-csrf-fixture-value";
  t.after(() => {
    if (savedCsrf === undefined) delete process.env.CSRF_SECRET;
    else process.env.CSRF_SECRET = savedCsrf;
  });
  const saved = process.env.JWT_SECRET;
  process.env.JWT_SECRET = signingKey;
  t.after(() => { if (saved === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = saved; });
  t.mock.method(User, "findById", () => cursor({ role, isActive: true, sessionVersion: 0 }));
  t.mock.method(RevokedSession, "findOne", () => cursor(null));
  return t.mock.method(Salon, "findOne", ({ owner: id }) =>
    cursor(String(owner) === id ? { _id: salon } : String(otherOwner) === id ? { _id: otherSalon } : null));
}

test("route rejects guests, staff, and customers before looking up report data", async (t) => {
  const salonLookup = mockIdentity(t, "staff");
  const aggregate = mockReport(t, []);
  assert.equal((await request(day)).status, 401);
  assert.equal((await request(day, owner)).status, 403);
  User.findById.mock.mockImplementation(() => cursor({ role: "customer", isActive: true, sessionVersion: 0 }));
  assert.equal((await request(day, owner)).status, 403);
  assert.equal(salonLookup.mock.callCount(), 0);
  assert.equal(aggregate.mock.callCount(), 0);
});

test("owner query validation rejects forged salon IDs and invalid or foreign staff and service filters", async (t) => {
  mockIdentity(t);
  const aggregate = mockReport(t, []);
  const staffQuery = t.mock.method(Staff, "exists", async (filter) => catalogue[Staff.collection.name]
    .some(({ _id, salon: scope }) => String(_id) === filter._id && equals(scope, filter.salon)));
  const serviceQuery = t.mock.method(Service, "exists", async (filter) => catalogue[Service.collection.name]
    .some(({ _id, salon: scope }) => String(_id) === filter._id && equals(scope, filter.salon)));
  assert.equal((await request({ ...day, salonId: String(otherSalon) }, owner)).status, 400);
  assert.equal((await request({ ...day, staffId: "invalid" }, owner)).status, 400);
  assert.equal((await request({ ...day, serviceId: "invalid" }, owner)).status, 400);
  assert.equal(staffQuery.mock.callCount(), 0);
  assert.equal(serviceQuery.mock.callCount(), 0);
  const foreignStaff = await request({ ...day, staffId: String(otherStaff) }, owner);
  const foreignService = await request({ ...day, serviceId: String(otherService) }, owner);
  assert.equal(foreignStaff.status, 404);
  assert.equal(foreignService.status, 404);
  assert.deepEqual(foreignStaff.body, foreignService.body);
  assert.equal(aggregate.mock.callCount(), 0);
  assert.equal((await request(day, oid(99))).status, 404);
  const accepted = await request({ ...day, staffId: String(staff), serviceId: String(service) }, owner);
  assert.equal(accepted.status, 200);
  assert.equal(accepted.headers["Cache-Control"], "private, no-store");
  const match = aggregate.mock.calls[0].arguments[0][0].$match;
  assert.deepEqual([match.salon, match.staff, match.service], [salon, staff, service]);
});

test("two owners running the same query get only appointments for their own salon", async (t) => {
  mockIdentity(t);
  mockReport(t, [appointment(61, "completed", { price: 100 }), appointment(62, "completed", { salon: otherSalon, price: 200 })]);
  const first = await request(day, owner);
  const second = await request(day, otherOwner);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(first.body.data.totals.completedAppointmentValueNpr, 100);
  assert.equal(second.body.data.totals.completedAppointmentValueNpr, 200);
});

test("customer cohorts use explicit links and earlier completed visits at the same salon", async (t) => {
  const history = new Date("2030-01-06T00:00:00Z");
  const sameGuestDetails = { name: "Guest name", phone: "+9779800000000" };
  const visit = (number, customerContact, fields) => appointment(number, "completed", { customer: null, customerContact, ...fields });
  const aggregate = mockReport(t, [
    visit(101, null, { customer: linkedAccount, appointmentDate: history }),
    visit(102, linkedContact), visit(103, null, { customer: linkedAccount }), visit(104, linkedContact, { customer: linkedAccount }),
    visit(105, localContact),
    visit(106, frequentContact), visit(107, frequentContact), visit(108, frequentContact), visit(109, frequentContact),
    visit(110, null, { bookingSource: "public", guestContact: sameGuestDetails }),
    visit(111, foreignContact, { bookingSource: "public", guestContact: sameGuestDetails }),
    visit(112, foreignContact), visit(113, null, { bookingSource: "public", guestContact: undefined }),
    visit(114, localContact, { status: "cancelled", appointmentDate: history }),
    visit(115, localContact, { status: "noShow", appointmentDate: history }),
    visit(116, null, { salon: otherSalon, customer: linkedAccount, appointmentDate: history }),
    visit(117, localContact, { appointmentDate: new Date("2030-01-07T18:15:00Z") }),
    visit(118, null, { customer: oid(119), appointmentDate: history }),
    visit(120, localContact, { appointmentDate: new Date("2030-01-06T18:15:00Z") }),
    visit(121, null, { salon: otherSalon, customer: linkedAccount }),
    visit(122, localContact, { appointmentDate: "2030-01-06" }),
  ]);

  const query = customerReportQuery.parse(day);
  const result = await getCustomerReport(salon, query, asOf);
  assert.deepEqual(result.data.totals, {
    identifiedVisitors: 3, firstTimeVisitors: 2, returningVisitors: 1,
    identifiedCompletedAppointments: 9, unreconciledGuestCompletedAppointments: 2, otherUnidentifiedCompletedAppointments: 2,
    averageVisitsPerIdentifiedVisitor: 3, frequency: { oneVisit: 0, twoToThreeVisits: 2, fourOrMoreVisits: 1 },
  });
  assert.deepEqual(result.data.rows, []);
  const pipeline = aggregate.mock.calls[0].arguments[0];
  assert.deepEqual(pipeline[2].$lookup.pipeline[0].$match.salon, salon);
  assert.ok(!JSON.stringify(result).includes(sameGuestDetails.phone));
  const other = await getCustomerReport(otherSalon, query, asOf);
  assert.equal(other.data.totals.returningVisitors, 1);
  assert.equal(other.data.totals.identifiedCompletedAppointments, 1);
  assert.deepEqual(other.data.totals.frequency, { oneVisit: 1, twoToThreeVisits: 0, fourOrMoreVisits: 0 });
});

test("staff performance retains inactive staff and distinguishes unassigned and unavailable references", async (t) => {
  mockReport(t, [
    appointment(130, "completed", { staff: inactiveStaff, price: 650, duration: 40 }),
    appointment(131, "noShow", { staff: inactiveStaff, duration: 20 }),
    appointment(132, "cancelled", { staff: inactiveStaff }),
    appointment(133, "pending", { staff: inactiveStaff, bookingSource: "public", pendingExpiresAt: asOf }),
    appointment(134, "confirmed", { staff: null, duration: 25 }),
    appointment(135, "confirmed", { staff: undefined, duration: 10 }),
    appointment(136, "completed", { staff: otherStaff }),
    appointment(137, "completed", { staff: oid(888) }),
    appointment(138, "completed", { salon: otherSalon, staff: otherStaff, price: 15000 }),
    appointment(139, "pending", { duration: 10, bookingSource: "public", pendingExpiresAt: new Date(asOf.getTime() + 1) }),
    appointment(140, "completed", { staff: inactiveStaff, appointmentDate: new Date("2030-01-07T18:15:00Z") }),
  ]);
  const result = await getStaffReport(salon, staffReportQuery.parse({ ...day, sort: "scheduled" }), asOf);
  assert.deepEqual(result.data.totals, {
    scheduled: 9, completed: 3, noShow: 1, bookedMinutes: 175, completedBookedMinutes: 110, completedAppointmentValueNpr: 2250,
  });
  assert.deepEqual(result.data.rows[0], {
    id: String(inactiveStaff), name: "Former stylist", staffStatus: "inactive", scheduled: 4, completed: 1,
    noShow: 1, bookedMinutes: 60, completedBookedMinutes: 40, completedAppointmentValueNpr: 650,
  });
  assert.equal(result.data.rows.find(({ id }) => id === "unassigned").scheduled, 2);
  assert.equal(result.data.rows.find(({ id }) => id === "unavailable").scheduled, 2);
  assert.ok(!JSON.stringify(result).includes("Foreign staff"));
  assert.ok(!JSON.stringify(result).includes(String(otherStaff)));
});

test("service performance uses historical prices and durations with current scoped catalogue metadata", async (t) => {
  mockReport(t, [
    appointment(150, "completed", { service: archivedService, price: 775, duration: 45 }),
    appointment(151, "pending", { service: archivedService, price: 1025, duration: 5 }),
    appointment(152, "completed", { service: otherService, price: 800, duration: 30 }),
    appointment(153, "completed", { service: oid(1000), price: 801, duration: 25 }),
    appointment(154, "completed", { salon: otherSalon, service: otherService, price: 18000 }),
    appointment(155, "confirmed", { service, duration: 60 }),
  ]);
  const query = (fields) => serviceReportQuery.parse({ ...day, ...fields });
  const result = await getServiceReport(salon, query({}), asOf);
  assert.deepEqual(result.data.totals, {
    scheduled: 5, completed: 3, bookedMinutes: 165, completedAppointmentValueNpr: 2376, averageCompletedAppointmentValueNpr: 792,
  });
  const fallback = result.data.rows.find(({ id }) => id === "unavailable");
  assert.deepEqual(fallback, { id: "unavailable", name: "Service unavailable", category: null, isArchived: null,
    scheduled: 2, completed: 2, bookedMinutes: 55, completedAppointmentValueNpr: 1601, averageCompletedAppointmentValueNpr: 800.5 });
  assert.equal(result.data.rows.find(({ id }) => id === String(service)).averageCompletedAppointmentValueNpr, null);
  assert.ok(!JSON.stringify(result).includes("Foreign category"));
  const filtered = await getServiceReport(salon, query({ category: "Archived [special]" }), asOf);
  assert.deepEqual(filtered.data.rows, [{ id: String(archivedService), name: "Colour", category: "Archived [special]", isArchived: true,
    scheduled: 2, completed: 1, bookedMinutes: 50, completedAppointmentValueNpr: 775, averageCompletedAppointmentValueNpr: 775 }]);
  assert.equal((await getServiceReport(salon, query({ category: "Foreign category" }), asOf)).pagination.total, 0);
  assert.equal((await getServiceReport(salon, query({ category: ".*" }), asOf)).pagination.total, 0);
});

test("performance pagination is stable, counts groups, and keeps totals for all matches", async (t) => {
  mockReport(t, [appointment(161, "completed", { staff: inactiveStaff, service: archivedService }), appointment(160, "completed")]);
  for (const [run, schema, firstId, secondId] of [
    [getStaffReport, staffReportQuery, staff, inactiveStaff], [getServiceReport, serviceReportQuery, service, archivedService],
  ]) {
    const query = { ...day, limit: "1", sort: "completed", direction: "desc" };
    const first = await run(salon, schema.parse(query), asOf);
    const second = await run(salon, schema.parse({ ...query, page: "2" }), asOf);
    const third = await run(salon, schema.parse({ ...query, page: "3" }), asOf);
    assert.equal(first.data.rows[0].id, String(firstId));
    assert.equal(second.data.rows[0].id, String(secondId));
    assert.deepEqual(third.data.rows, []);
    assert.deepEqual(first.data.totals, second.data.totals);
    assert.deepEqual(second.data.totals, third.data.totals);
    assert.deepEqual(second.pagination, { page: 2, limit: 1, pages: 2, total: 2 });
  }
});

test("empty ranges return zero totals and no undefined averages", async (t) => {
  mockReport(t, [appointment(170, "completed", { salon: otherSalon })]);
  const customer = await getCustomerReport(salon, customerReportQuery.parse(day), asOf);
  const staffResult = await getStaffReport(salon, staffReportQuery.parse(day), asOf);
  const serviceResult = await getServiceReport(salon, serviceReportQuery.parse(day), asOf);
  assert.equal(customer.data.totals.averageVisitsPerIdentifiedVisitor, null);
  assert.deepEqual(customer.data.totals.frequency, { oneVisit: 0, twoToThreeVisits: 0, fourOrMoreVisits: 0 });
  assert.equal(staffResult.data.totals.completedBookedMinutes, 0);
  assert.equal(serviceResult.data.totals.averageCompletedAppointmentValueNpr, null);
  for (const result of [customer, staffResult, serviceResult]) {
    assert.deepEqual(result.pagination, { page: 1, limit: 25, pages: 0, total: 0 });
    assert.deepEqual(result.data.rows, []);
    assert.equal(result.range.timezone, "Asia/Kathmandu");
  }
});

test("each Stage 2 route applies owner authorization, filter validation and salon isolation", async (t) => {
  const salonLookup = mockIdentity(t, "staff");
  const aggregate = mockReport(t, [
    appointment(180, "completed", { price: 100 }),
    appointment(181, "completed", { salon: otherSalon, price: 200, staff: otherStaff, service: otherService, customer: null }),
  ]);
  for (const path of ["/customers", "/staff", "/services"]) {
    assert.equal((await request(day, undefined, path)).status, 401);
    assert.equal((await request(day, owner, path)).status, 403);
  }
  assert.equal(salonLookup.mock.callCount(), 0);
  User.findById.mock.mockImplementation(() => cursor({ role: "salonOwner", isActive: true, sessionVersion: 0 }));
  const staffCheck = t.mock.method(Staff, "exists", async ({ _id, salon: scope }) => equals(scope, salon) && _id === String(staff));
  const serviceCheck = t.mock.method(Service, "exists", async ({ _id, salon: scope }) => equals(scope, salon) && _id === String(service));
  for (const [path, parameter, valid, foreign, lookup] of [
    ["/staff", "staffId", staff, otherStaff, staffCheck], ["/services", "serviceId", service, otherService, serviceCheck],
  ]) {
    assert.equal((await request({ ...day, [parameter]: "bad-id" }, owner, path)).status, 400);
    assert.equal((await request({ ...day, [parameter]: [String(valid)] }, owner, path)).status, 400);
    assert.equal(lookup.mock.callCount(), 0);
    const foreignResponse = await request({ ...day, [parameter]: String(foreign) }, owner, path);
    const missingResponse = await request({ ...day, [parameter]: String(oid(999)) }, owner, path);
    assert.equal(foreignResponse.status, 404);
    assert.deepEqual(foreignResponse.body, missingResponse.body);
  }
  assert.equal((await request({ ...day, category: { $ne: "Hair" } }, owner, "/services")).status, 400);
  assert.equal((await request({ ...day, page: "10001" }, owner, "/staff")).status, 400);
  assert.equal((await request({ ...day, basis: "created" }, owner, "/customers")).status, 400);
  assert.equal(aggregate.mock.callCount(), 0);

  for (const path of ["/customers", "/staff", "/services"]) {
    assert.equal((await request({ ...day, salonId: String(otherSalon) }, owner, path)).status, 400);
    const first = await request(day, owner, path);
    const second = await request(day, otherOwner, path);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(first.headers["Cache-Control"], "private, no-store");
    const metric = path === "/customers" ? "identifiedCompletedAppointments" : "completedAppointmentValueNpr";
    assert.equal(first.body.data.totals[metric], path === "/customers" ? 1 : 100);
    assert.equal(second.body.data.totals[metric], path === "/customers" ? 0 : 200);
  }
  assert.equal((await request({ ...day, staffId: String(staff) }, owner, "/staff")).status, 200);
  assert.equal((await request({ ...day, serviceId: String(service), category: "Hair" }, owner, "/services")).status, 200);
});

const movement = (number, product, fields = {}) => ({
  _id: oid(number), salon, product, type: "STOCK_IN", quantity: 4, quantityBefore: 0, quantityAfter: 4,
  createdAt: new Date("2030-01-07T00:00:00Z"), notes: "private note", reason: "private reason", performedBy: owner,
  ...fields,
});

function mockInventory(t, movements = [], products = catalogue[InventoryProduct.collection.name]) {
  return {
    products: t.mock.method(InventoryProduct, "aggregate", async (pipeline) => aggregateFixtures(products, pipeline)),
    movements: t.mock.method(InventoryTransaction, "aggregate", async (pipeline) => aggregateFixtures(movements, pipeline)),
  };
}

test("inventory snapshots separate units and current valuation from Kathmandu period activity", async (t) => {
  mockInventory(t, [
    movement(210, bottle, { createdAt: new Date("2030-01-06T18:15:00Z") }),
    movement(211, bottle, { createdAt: new Date("2030-01-06T18:14:59.999Z") }),
    movement(212, box, { type: "STOCK_OUT", quantityBefore: 11, quantityAfter: 7 }),
    movement(213, archivedProduct, { type: "ADJUSTMENT", quantityBefore: 9, quantityAfter: 5, createdAt: new Date("2030-01-07T18:14:59.999Z") }),
    movement(214, bottle, { createdAt: new Date("2030-01-07T18:15:00Z") }),
  ]);
  const run = (query = {}) => getInventoryReport(salon, inventoryReportQuery.parse({ ...day, ...query }), asOf);
  const report = await run({ limit: "2" });
  const second = await run({ limit: "2", page: "2" });
  assert.deepEqual(report.data.snapshot, {
    totalProducts: 2, lowStockCount: 1, outOfStockCount: 0, estimatedCostValueCents: 6234, estimatedSellingValueCents: 10788,
    quantitiesByUnit: [{ unit: "bottle", quantity: 12 }, { unit: "box", quantity: 3 }],
  });
  assert.deepEqual(report.data.movementSummary, {
    STOCK_IN: { count: 1, increases: 1, decreases: 0 }, STOCK_OUT: { count: 1, increases: 0, decreases: 1 },
    ADJUSTMENT: { count: 1, increases: 0, decreases: 1 },
  });
  assert.deepEqual(report.data.topMovements.map(({ productId }) => productId), [bottle, box, archivedProduct].map(String));
  assert.deepEqual(report.data.rows.map(({ id }) => id), [oid(213), oid(212)].map(String));
  assert.deepEqual(second.data.rows.map(({ id }) => id), [String(oid(210))]);
  assert.equal(second.pagination.total, 3);
  assert.deepEqual(second.data.snapshot, report.data.snapshot);
  assert.deepEqual(second.data.movementSummary, report.data.movementSummary);
  assert.equal(report.data.rows[0].quantity, 4);
  assert.ok(!JSON.stringify(report).includes("private"));
  const later = await run({ from: "2030-02-01", to: "2030-02-01" });
  assert.equal(later.pagination.total, 0);
  assert.deepEqual(later.data.snapshot, report.data.snapshot);
});

test("product and category apply together to snapshot, history, top products and the legacy summary", async (t) => {
  mockIdentity(t);
  const aggregation = mockInventory(t, [movement(215, bottle), movement(216, box), movement(217, archivedProduct), movement(218, foreignProduct)]);
  const run = (query) => getInventoryReport(salon, inventoryReportQuery.parse({ ...day, ...query }), asOf);
  const hair = await run({ category: "Hair" });
  assert.equal(hair.data.snapshot.totalProducts, 1);
  assert.deepEqual(hair.data.snapshot.quantitiesByUnit, [{ unit: "bottle", quantity: 12 }]);
  assert.deepEqual(hair.data.rows.map(({ productId }) => productId), [archivedProduct, bottle].map(String));
  assert.equal(hair.data.topMovements.length, 2);
  const archive = await run({ productId: String(archivedProduct), category: "Hair" });
  assert.equal(archive.data.snapshot.totalProducts, 0);
  assert.equal(archive.pagination.total, 1);
  const excluded = await run({ productId: String(box), category: "Hair" });
  assert.equal(excluded.data.snapshot.totalProducts, 0);
  assert.equal(excluded.pagination.total, 0);
  const response = await new Promise((resolve) => legacyInventoryReport({ userId: String(owner), query: { period: "custom", ...day, category: "Hair" } }, { json: resolve }));
  assert.equal(response.report.totalProducts, 1);
  assert.equal(response.report.totalUnits, 12);
  assert.equal(response.report.movementSummary.STOCK_IN.count, 2);
  assert.equal(response.report.topMovements.length, 2);
  assert.deepEqual(response.range, { ...day, timezone: "Asia/Kathmandu" });
  assert.deepEqual(aggregation.movements.mock.calls.at(-1).arguments[0][0].$match.createdAt, {
    $gte: new Date("2030-01-06T18:15:00Z"), $lt: new Date("2030-01-07T18:15:00Z"),
  });
  assert.ok(!Object.hasOwn(response.report.movementSummary.STOCK_IN, "units"));
});

test("inventory joins require the product and salon, and drop missing or foreign metadata", async (t) => {
  const aggregation = mockInventory(t, [
    movement(220, bottle), movement(221, foreignProduct), movement(222, missingProduct),
    movement(223, bottle, { salon: otherSalon }), movement(224, foreignProduct, { salon: otherSalon }),
  ]);
  const query = inventoryReportQuery.parse(day);
  const first = await getInventoryReport(salon, query, asOf);
  const second = await getInventoryReport(otherSalon, query, asOf);
  assert.deepEqual(first.data.rows.map(({ productId }) => productId), [String(bottle)]);
  assert.deepEqual(first.data.topMovements.map(({ productId }) => productId), [String(bottle)]);
  assert.deepEqual(second.data.rows.map(({ productId }) => productId), [String(foreignProduct)]);
  assert.equal(first.pagination.total, 1);
  assert.equal(second.data.snapshot.totalProducts, 1);
  const pipeline = aggregation.movements.mock.calls[0].arguments[0];
  assert.deepEqual(pipeline[2].$lookup.pipeline[0].$match, { salon, $expr: { $eq: ["$_id", "$$reference"] } });
});

test("omitted movements are counted only for the owned ledger and selected dates without inferring category", async (t) => {
  mockIdentity(t);
  mockInventory(t, [
    movement(240, bottle), movement(241, box), movement(242, archivedProduct), movement(243, foreignProduct),
    movement(244, missingProduct), movement(245, undefined), movement(246, "invalid-product-id"),
    movement(247, foreignProduct, { salon: otherSalon }),
    movement(248, missingProduct, { salon: otherSalon }),
    movement(249, missingProduct, { createdAt: new Date("2030-01-07T18:15:00Z") }),
  ]);
  const hair = await request({ ...day, category: "Hair", limit: "1" }, owner, "/inventory");
  assert.equal(hair.status, 200);
  assert.equal(hair.body.pagination.total, 2);
  assert.equal(hair.body.data.omittedMovementCount, 4);
  assert.equal(hair.body.data.movementSummary.STOCK_IN.count, 2);
  assert.ok(!JSON.stringify(hair.body).includes(String(foreignProduct)));
  assert.ok(!JSON.stringify(hair.body).includes("Foreign inventory"));
  const next = await request({ ...day, category: "Hair", limit: "1", page: "2" }, owner, "/inventory");
  assert.equal(next.body.data.omittedMovementCount, 4);
  const supplies = await request({ ...day, category: "Supplies" }, owner, "/inventory");
  assert.equal(supplies.body.pagination.total, 1);
  assert.equal(supplies.body.data.omittedMovementCount, 4);
  const other = await request(day, otherOwner, "/inventory");
  assert.equal(other.body.data.omittedMovementCount, 1);
  t.mock.method(InventoryProduct, "exists", async () => true);
  const selected = await request({ ...day, productId: String(bottle) }, owner, "/inventory");
  assert.equal(selected.body.data.omittedMovementCount, 0);
  const legacy = await new Promise((resolve) => legacyInventoryReport({ userId: String(owner), query: { period: "custom", ...day, category: "Hair" } }, { json: resolve }));
  assert.equal(legacy.report.omittedMovementCount, 4);
});

test("inventory valuation is unavailable when integer minor units exceed the safe response range", async (t) => {
  mockInventory(t, [], [{ ...catalogue[InventoryProduct.collection.name][0], quantityOnHand: Number.MAX_SAFE_INTEGER, costPriceCents: 2, sellingPriceCents: 2 }]);
  const { data } = await getInventoryReport(salon, inventoryReportQuery.parse(day), asOf);
  assert.equal(data.snapshot.estimatedCostValueCents, null);
  assert.equal(data.snapshot.estimatedSellingValueCents, null);
  assert.deepEqual(data.snapshot.quantitiesByUnit, [{ unit: "bottle", quantity: Number.MAX_SAFE_INTEGER }]);
});

test("overview composes the existing appointment, customer and current inventory totals at a shared range", async (t) => {
  const lookups = mockReport(t, [
    appointment(230, "completed", { customer: linkedAccount, price: 730 }),
    appointment(231, "completed", { customer: null, bookingSource: "public", price: 200 }),
    appointment(232, "pending", { bookingSource: "public", pendingExpiresAt: asOf, price: 800 }),
    appointment(233, "completed", { salon: otherSalon, price: 12000 }),
  ]);
  const inventory = mockInventory(t);
  const profile = { _id: salon, salonName: "Fixture salon" };
  const response = await getOverviewReport(profile, customerReportQuery.parse(day), asOf);
  assert.equal(response.asOf, asOf.toISOString());
  assert.deepEqual(response.range, { ...day, timezone: "Asia/Kathmandu" });
  assert.equal(response.data.salonName, profile.salonName);
  assert.equal(response.data.appointments.count, 3);
  assert.equal(response.data.appointments.completedAppointmentValueNpr, 930);
  assert.equal(response.data.appointments.statusCounts.expired, 1);
  assert.deepEqual(response.data.appointments.daily, [{ date: day.from, count: 3, completedAppointmentValueNpr: 930 }]);
  assert.deepEqual(response.data.customers, { identifiedVisitors: 1, unreconciledGuestCompletedAppointments: 1 });
  assert.equal(response.data.inventory.totalProducts, 2);
  assert.equal(inventory.movements.mock.callCount(), 0);
  assert.ok(!Object.hasOwn(lookups.mock.calls[0].arguments[0].at(-1).$facet, "rows"));
  assert.ok(!JSON.stringify(response).includes("private"));
});

test("Stage 3 routes enforce owner scope, validate input, and handle empty results and dependency errors", async (t) => {
  mockIdentity(t, "staff");
  const appointments = mockReport(t, []);
  const inventory = mockInventory(t, [], []);
  for (const path of ["/overview", "/inventory"]) {
    assert.equal((await request(day, undefined, path)).status, 401);
    assert.equal((await request(day, owner, path)).status, 403);
  }
  User.findById.mock.mockImplementation(() => cursor({ role: "salonOwner", isActive: true, sessionVersion: 0 }));
  const exists = t.mock.method(InventoryProduct, "exists", async ({ salon: scope, _id }) => equals(scope, salon) && _id === String(bottle));
  assert.equal((await request({ ...day, productId: "invalid" }, owner, "/inventory")).status, 400);
  assert.equal((await request({ ...day, category: { $ne: "Hair" } }, owner, "/inventory")).status, 400);
  assert.equal((await request({ ...day, salon: String(otherSalon) }, owner, "/overview")).status, 400);
  assert.equal((await request({ from: day.from }, owner, "/overview")).status, 400);
  assert.equal((await request({ ...day, productId: String(foreignProduct) }, owner, "/inventory")).status, 404);
  assert.equal(exists.mock.callCount(), 1);
  assert.equal(inventory.products.mock.callCount(), 0);
  assert.equal(appointments.mock.callCount(), 0);

  const emptyInventory = await request(day, owner, "/inventory");
  const emptyOverview = await request(day, owner, "/overview");
  assert.equal(emptyInventory.status, 200);
  assert.equal(emptyInventory.headers["Cache-Control"], "private, no-store");
  assert.deepEqual(emptyInventory.body.data.rows, []);
  assert.equal(emptyInventory.body.pagination.total, 0);
  assert.equal(emptyOverview.status, 200);
  assert.equal(emptyOverview.body.data.appointments.count, 0);
  assert.deepEqual(emptyOverview.body.data.appointments.daily, [{ date: day.from, count: 0, completedAppointmentValueNpr: 0 }]);
  assert.deepEqual(emptyOverview.body.data.inventory.quantitiesByUnit, []);

  const log = t.mock.method(console, "error", () => {});
  InventoryProduct.aggregate.mock.mockImplementation(async () => { throw new Error("private dependency detail"); });
  for (const path of ["/inventory", "/overview"]) {
    const response = await request(day, owner, path);
    assert.equal(response.status, 500);
    assert.ok(!JSON.stringify(response).includes("private dependency detail"));
  }
  assert.ok(!JSON.stringify(log.mock.calls.map(({ arguments: args }) => args)).includes("private dependency detail"));
});

test("daily earnings denies guests, customers and staff before salon or ledger access", async t => {
  const lookup = mockIdentity(t, "staff");
  const aggregate = mockReport(t, []);
  const path = "/daily-earnings";
  assert.equal((await request(day, undefined, path)).status, 401);
  assert.equal((await request(day, owner, path)).status, 403);
  User.findById.mock.mockImplementation(() => cursor({ role: "customer", isActive: true }));
  assert.equal((await request(day, owner, path)).status, 403);
  assert.equal(lookup.mock.callCount(), 0);
  assert.equal(aggregate.mock.callCount(), 0);
});

test("owner ledger scopes visits, reconciles contacts and sums booked prices by Kathmandu day", async t => {
  mockIdentity(t);
  const path = "/daily-earnings";
  const range = { from: day.from, to: "2030-01-08" };
  mockReport(t, [
    appointment(101, "completed", { price: 100, customer: linkedAccount, appointmentDate: new Date("2030-01-06T18:15Z") }),
    appointment(102, "completed", { price: 200, customer: null, customerContact: linkedContact }),
    appointment(103, "completed", { price: 350, paymentStatus: "paid", paymentMethod: "cash", amountPaid: 321.45, paymentNote: "receipt", paidAt: asOf, customer: linkedAccount, appointmentDate: new Date("2030-01-07T18:15Z") }),
    appointment(104, "completed", { price: 50, customer: null, bookingSource: "public",
      guestContact: { name: "Walk in", phone: "private" }, staff: otherStaff, service: otherService }),
    appointment(105, "confirmed"), appointment(106, "cancelled"),
    appointment(107, "completed", { salon: otherSalon, price: 999 }),
    appointment(108, "completed", { appointmentDate: new Date("2030-01-08T18:15Z") }),
  ]);
  assert.equal((await request({ ...range, salonId: String(otherSalon) }, owner, path)).status, 400);
  const { status, body, headers } = await request(range, owner, path);
  assert.equal(status, 200);
  assert.equal(headers["Cache-Control"], "private, no-store");
  assert.equal(body.records.filter(row => row.paymentStatus === "unpaid" && row.amountPaid === null).length, 3);
  assert.deepEqual(body.summary, { bookedTotal: 700, verifiedPaidTotal: 321.45, unpaidCount: 3, totalEarned: 700, totalCompletedAppointments: 4, totalCustomersServed: 1 });
  assert.deepEqual(body.dailyBreakdown, [
    { date: day.from, customersCount: 1, completedAppointmentsCount: 3, totalEarned: 350, bookedTotal: 350, verifiedPaidTotal: 0, unpaidCount: 3 },
    { date: range.to, customersCount: 1, completedAppointmentsCount: 1, totalEarned: 350, bookedTotal: 350, verifiedPaidTotal: 321.45, unpaidCount: 0 },
  ]);
  assert.equal(body.unidentifiedVisits, 1);
  assert.deepEqual(body.records[0], { id: String(oid(103)), date: range.to, time: "10:00", customerName: "Account name",
    staffName: "Stylist", serviceName: "Haircut", amount: 350, status: "completed", paymentStatus: "paid", paymentMethod: "cash", amountPaid: 321.45, paymentNote: "receipt", paidAt: asOf });
  assert.ok(body.records.some(row => row.customerName === "Walk in" && !row.staffName && !row.serviceName));
  assert.doesNotMatch(JSON.stringify(body), /private|Foreign|phone|email/);
  const other = await request(range, otherOwner, path);
  assert.equal(other.body.summary.totalEarned, 999);
  assert.deepEqual(other.body.records.map(row => row.id), [String(oid(107))]);
});

test("an empty past range preserves today's separate Kathmandu earnings", async t => {
  const { getDailyEarnings } = require("../src/services/dailyEarnings");
  mockReport(t, [appointment(210, "completed", { paymentStatus: "paid", amountPaid: 400 }), appointment(211, "pending")]);
  const result = await getDailyEarnings(salon, { from: "2030-01-01", to: "2030-01-02" }, asOf);
  assert.equal(result.todayEarned, 800);
  assert.equal(result.todayVerifiedPaidTotal, 400);
  assert.deepEqual(result.summary, { bookedTotal: 0, verifiedPaidTotal: 0, unpaidCount: 0, totalEarned: 0, totalCompletedAppointments: 0, totalCustomersServed: 0 });
  assert.deepEqual(result.records, []);
});

const paymentPath = "/" + oid(500) + "/payment";
test("payment requests authenticate before CSRF and reject an owner without a token", async t => {
  const lookup = mockIdentity(t);
  const body = { paymentStatus: "unpaid" };
  assert.equal((await request({}, undefined, paymentPath, body, false)).status, 401);
  const denied = await request({}, owner, paymentPath, body, false);
  assert.equal(denied.status, 403);
  assert.equal(denied.body.code, "EBADCSRFTOKEN");
  assert.equal(lookup.mock.callCount(), 0);
});
for (const role of ["customer", "staff"]) {
  test(role + " cannot change payments", async t => {
    const lookup = mockIdentity(t, role);
    assert.equal((await request({}, owner, paymentPath, { paymentStatus: "unpaid" })).status, 403);
    assert.equal(lookup.mock.callCount(), 0);
  });
}

test("owner payments validate amounts, respect salon and status, and support edits and reversal", async t => {
  mockIdentity(t);
  const row = appointment(500, "completed");
  const scoped = query => String(query._id) === String(row._id) && equals(query.salon, salon);
  t.mock.method(Appointment, "findOne", query => cursor(scoped(query) ? row : null));
  const write = t.mock.method(Appointment, "findOneAndUpdate", (query, update) =>
    cursor(scoped(query) && query.status === row.status ? Object.assign(row, update.$set) : null));
  const patch = body => request({}, owner, paymentPath, body);
  const paid = { paymentStatus: "paid", paymentMethod: "cash" };
  assert.equal((await request({}, otherOwner, paymentPath, paid)).status, 404);
  for (const change of [{ amountPaid: -1 }, { amountPaid: 1.234 }, { paymentMethod: "other" }, { salon }, { paymentStatus: "unknown" }]) {
    assert.equal((await patch({ ...paid, ...change })).status, 400);
  }
  assert.equal(write.mock.callCount(), 0);
  for (const paymentMethod of ["cash", "esewa", "khalti", "bank_transfer"]) {
    const response = await patch({ ...paid, paymentMethod, paymentNote: " ref " });
    assert.equal(response.status, 200);
    assert.equal(response.body.appointment.paymentMethod, paymentMethod);
    assert.equal(row.amountPaid, 800);
    assert.equal(row.paymentNote, "ref");
    assert.ok(row.paidAt instanceof Date);
    const timestamp = row.paidAt;
    assert.equal((await patch({ ...paid, paymentMethod, amountPaid: 123.45 })).status, 200);
    assert.equal(row.amountPaid, 123.45);
    assert.equal(row.paidAt, timestamp);
    assert.equal((await patch({ paymentStatus: "unpaid" })).status, 200);
    assert.deepEqual([row.paymentMethod, row.paidAt, row.amountPaid], [null, null, null]);
  }
  row.status = "cancelled";
  assert.equal((await patch(paid)).status, 409);
});
