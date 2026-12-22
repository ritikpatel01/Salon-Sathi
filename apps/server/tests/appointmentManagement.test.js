const assert = require("node:assert/strict");
const test = require("node:test");
const mongoose = require("mongoose");
const Appointment = require("../src/models/Appointment");
const Salon = require("../src/models/Salon");
const Service = require("../src/models/Service");
const Staff = require("../src/models/Staff");
const User = require("../src/models/User");
const SalonCustomer = require("../src/models/SalonCustomer");
const controller = require("../src/controllers/appointmentController");
const routes = require("../src/routes/appointmentRoutes");
const scheduling = require("../src/services/appointmentScheduling");
const reservations = require("../src/services/appointmentReservations");
const inAppNotifications = require("../src/services/inAppNotifications");
const emailService = require("../src/services/emailService");
const { createAppointmentSchema, createSalonAppointmentSchema, updateAppointmentSchema, appointmentStatusUpdateSchema } = require("../src/validations/appointmentValidation");

const findFutureDate = () => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + 1);
  return date;
};

const createQuery = (resolve) => ({
  select() { return this; },
  session() { return this; },
  populate() { return this; },
  sort() { return Promise.resolve(resolve()); },
  lean() { return Promise.resolve(resolve()); },
  then(resolvePromise, rejectPromise) { return Promise.resolve(resolve()).then(resolvePromise, rejectPromise); },
});

const setupModels = ({
  serviceAssigned = true, existingAppointments = [], customerBelongsToSalon = true, serializeTransactions = false,
  staffBreaks = [], staffId = "staff-id", extraStaff = [], transactionError,
} = {}) => {
  const salon = {
    _id: "salon-id",
    owner: "owner-id",
    workingHours: Object.fromEntries(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].map((day) => [day, "00:00-23:59"])),
  };
  const service = { _id: "service-id", salon: salon._id, price: 2500, duration: 60, isAvailable: true, isArchived: false };
  const assignedServices = serviceAssigned ? [service._id] : [];
  const staff = {
    _id: staffId, salon: salon._id, status: "active", assignedServices,
    schedule: Object.fromEntries(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].map((day) => [day, { enabled: true, startTime: "00:00", endTime: "23:59", breaks: staffBreaks }])),
  };
  const employees = [staff, ...extraStaff.map((item) => ({ ...staff, ...item }))];
  const eligible = (filter) => employees.filter((employee) => employee.salon === filter.salon && employee.status === filter.status
    && employee.assignedServices.includes(filter.assignedServices) && (filter._id === undefined || filter._id === employee._id));
  const created = [];
  const filters = { appointment: [], user: [], writes: [], notifications: [] };
  let transactionQueue = Promise.resolve();
  const originals = {
    deliverAppointment: inAppNotifications.deliverAppointment,
    startSession: mongoose.startSession,
    appointmentFind: Appointment.find,
    appointmentCreate: Appointment.create,
    appointmentFindOne: Appointment.findOne,
    appointmentDistinct: Appointment.distinct,
    appointmentExists: Appointment.exists,
    salonFind: Salon.find,
    salonFindOne: Salon.findOne,
    salonFindById: Salon.findById,
    salonFindOneAndUpdate: Salon.findOneAndUpdate,
    serviceFindOne: Service.findOne,
    serviceFindOneAndUpdate: Service.findOneAndUpdate,
    staffFind: Staff.find,
    staffFindOne: Staff.findOne,
    staffFindOneAndUpdate: Staff.findOneAndUpdate,
    userFindById: User.findById,
    userFindOne: User.findOne,
    contactFindOne: SalonCustomer.findOne,
  };
  inAppNotifications.deliverAppointment = async (notification) => { filters.notifications.push(notification); };
  Appointment.find = (filter) => {
    filters.appointment.push(filter);
    return createQuery(() => filter.status ? existingAppointments.filter((item) =>
      item.salon === filter.salon && filter.status.$in.includes(item.status)
      && item.appointmentDate >= filter.appointmentDate.$gte && item.appointmentDate < filter.appointmentDate.$lt
      && (!filter._id || item._id !== filter._id.$ne)
      && (item.staff == null || filter.$or[0].staff.$in.includes(item.staff))) : existingAppointments);
  };
  Appointment.create = async ([data], { session }) => {
    assert.ok(session);
    filters.writes.push("appointment");
    const appointment = { _id: `created-${created.length}`, status: "pending", ...data, async save({ session }) { assert.ok(session); this.saved = true; } };
    created.push(appointment);
    existingAppointments.push(appointment);
    return [appointment];
  };
  Appointment.findOne = (filter) => {
    filters.edit = filter;
    return createQuery(() => existingAppointments.find((item) => item._id === filter._id && item.salon === filter.salon
      && (!filter.customer || item.customer === filter.customer)
      && (!filter.staff || String(item.staff) === String(filter.staff))) || null);
  };
  Appointment.distinct = async () => [];
  SalonCustomer.findOne = () => createQuery(() => null);
  Appointment.exists = async () => customerBelongsToSalon;
  Salon.find = async () => salon;
  Salon.findOne = async (filter) => { filters.salon = filter; return filter.owner === salon.owner ? salon : null; };
  Salon.findById = () => createQuery(() => salon);
  Salon.findOneAndUpdate = async (filter, update, { session }) => {
    filters.salonGuard = filter;
    assert.deepEqual(update, { $inc: { schedulingRevision: 1 } });
    assert.ok(session);
    filters.writes.push("salon");
    return filter._id === salon._id && (!filter.owner || filter.owner === salon.owner) ? salon : null;
  };
  const matchingService = (filter) => filter._id === service._id && filter.salon === salon._id && service.isAvailable && !service.isArchived
    ? service : null;
  Service.findOne = (filter) => createQuery(() => matchingService(filter));
  Service.findOneAndUpdate = async (filter, update, { session }) => {
    assert.ok(session);
    filters.writes.push("service");
    return matchingService(filter);
  };
  Staff.find = (filter) => createQuery(() => eligible(filter));
  Staff.findOne = (filter) => createQuery(() => eligible(filter)[0] || null);
  Staff.findOneAndUpdate = async (filter, update, { session }) => {
    assert.ok(session);
    filters.writes.push("staff");
    return eligible(filter)[0] || null;
  };
  User.findById = (id) => ({ select: async () => ({ _id: id, role: "customer", isActive: true }) });
  User.findOne = (filter) => {
    filters.user.push(filter);
    return { select: async () => ({ _id: "customer-id" }) };
  };
  mongoose.startSession = async () => ({
    withTransaction: async (callback, options) => {
      assert.equal(options.writeConcern.w, "majority");
      assert.equal(options.readConcern.level, "snapshot");
      if (transactionError) throw transactionError;
      if (!serializeTransactions) return callback();
      const previous = transactionQueue;
      let release;
      transactionQueue = new Promise((resolve) => { release = resolve; });
      await previous;
      try { return await callback(); } finally { release(); }
    },
    endSession: async () => { filters.ended = (filters.ended || 0) + 1; },
  });

  return {
    salon, service, staff, created, filters,
    restore: () => {
      inAppNotifications.deliverAppointment = originals.deliverAppointment;
      mongoose.startSession = originals.startSession;
      Appointment.find = originals.appointmentFind;
      Appointment.create = originals.appointmentCreate;
      Appointment.findOne = originals.appointmentFindOne;
      Appointment.distinct = originals.appointmentDistinct;
      Appointment.exists = originals.appointmentExists;
      Salon.find = originals.salonFind;
      Salon.findOne = originals.salonFindOne;
      Salon.findById = originals.salonFindById;
      Salon.findOneAndUpdate = originals.salonFindOneAndUpdate;
      Service.findOne = originals.serviceFindOne;
      Service.findOneAndUpdate = originals.serviceFindOneAndUpdate;
      Staff.find = originals.staffFind;
      Staff.findOne = originals.staffFindOne;
      Staff.findOneAndUpdate = originals.staffFindOneAndUpdate;
      User.findById = originals.userFindById;
      User.findOne = originals.userFindOne;
      SalonCustomer.findOne = originals.contactFindOne;
    },
  };
};

const storedAppointment = (overrides = {}) => ({
  _id: "appointment-id", salon: "salon-id", service: "service-id", staff: "staff-id",
  appointmentDate: findFutureDate(), startTime: "10:00", status: "pending", price: 2000, duration: 30, notes: "",
  async save({ session }) { assert.ok(session); this.saved = true; },
  ...overrides,
});

const responseRecorder = () => {
  let status;
  let body;
  return {
    res: { status(code) { status = code; return this; }, json(value) { body = value; return this; } },
    get: () => ({ status, body }),
  };
};

const makeSchedulingFixture = ({ duration = 60, appointments = [], enabled = true, breaks = [], staffActive = true, assigned = true, salonFound = true } = {}) => {
  const weekday = "monday";
  const salon = { _id: "salon-owner-id", workingHours: { [weekday]: "09:00-17:00" } };
  const staff = { _id: "staff-owner-id", schedule: { [weekday]: { enabled, startTime: "09:00", endTime: "17:00", breaks } } };
  const service = { _id: "service-owner-id", duration };
  const originals = {
    salonFindOne: Salon.findOne,
    serviceFindOne: Service.findOne,
    staffFindOne: Staff.findOne,
    appointmentFind: Appointment.find,
    appointmentFindOne: Appointment.findOne,
  };
  let salonFilter;
  let serviceFilter;
  let staffFilter;
  Salon.findOne = async (filter) => { salonFilter = filter; return salonFound ? salon : null; };
  Service.findOne = (filter) => { serviceFilter = filter; return { select() { return this; }, lean: async () => service }; };
  Staff.findOne = (filter) => { staffFilter = filter; return { select() { return this; }, lean: async () => staffActive && assigned ? staff : null }; };
  Appointment.find = (filter) => ({
    select() { return this; },
    lean: async () => {
      assert.equal(filter.salon, salon._id);
      assert.deepEqual(filter.$or, [{ staff: { $in: [staff._id] } }, { staff: null }]);
      assert.deepEqual(filter.status, { $in: ["pending", "confirmed"] });
      return appointments;
    },
  });
  Appointment.findOne = () => ({ select() { return this; }, lean: async () => null });
  return {
    salon,
    staff,
    service,
    get filters() { return { salonFilter, serviceFilter, staffFilter }; },
    restore: () => {
      Salon.findOne = originals.salonFindOne;
      Service.findOne = originals.serviceFindOne;
      Staff.findOne = originals.staffFindOne;
      Appointment.find = originals.appointmentFind;
      Appointment.findOne = originals.appointmentFindOne;
    },
  };
};

const checkAvailability = async (query) => {
  const response = responseRecorder();
  await controller.getAppointmentAvailability({ userId: "owner-id", query }, response.res);
  return response.get();
};

test("owner creates appointment with salon service and assigned staff snapshot", async () => {
  const fixture = setupModels();
  const response = responseRecorder();
  try {
    const date = findFutureDate();
    await controller.createSalonAppointment({
      userId: "owner-id",
      body: { customer: "customer-id", service: "service-id", staff: "staff-id", appointmentDate: date, startTime: "10:00", notes: "" },
    }, response.res);
    assert.equal(response.get().status, 201);
    assert.equal(fixture.created.length, 1);
    assert.equal(fixture.created[0].salon, fixture.salon._id);
    assert.equal(fixture.created[0].customer, "customer-id");
    assert.equal(fixture.created[0].price, 2500);
    assert.equal(fixture.created[0].duration, 60);
    assert.equal(fixture.created[0].staff, fixture.staff._id);
    assert.equal(fixture.created[0].appointmentDate.toISOString().slice(11), "00:00:00.000Z");
    assert.deepEqual(fixture.filters.salonGuard, { _id: fixture.salon._id, owner: "owner-id" });
    assert.deepEqual(fixture.filters.writes, ["salon", "service", "staff", "appointment"]);
    const [entry] = fixture.created[0].statusHistory;
    assert.deepEqual({ ...entry, at: null }, { from: null, to: "pending", at: null, actor: "owner" });
    assert.ok(entry.at instanceof Date);
  } finally { fixture.restore(); }
});

test("customer creation uses the authenticated customer ID", async () => {
  const fixture = setupModels();
  const response = responseRecorder();
  try {
    await controller.createAppointment({ userId: "customer-session-id", body: { salon: "salon-id", service: "service-id", appointmentDate: findFutureDate(), startTime: "10:00" } }, response.res);
    assert.equal(response.get().status, 201);
    assert.equal(fixture.created[0].customer, "customer-session-id");
    assert.equal(fixture.created[0].staff, fixture.staff._id);
    assert.equal(fixture.created[0].statusHistory[0].actor, "customer");
    assert.equal(response.get().body.appointment.statusHistory, undefined);
  } finally { fixture.restore(); }
});

test("appointment creation rejects a staff member not assigned to the service", async () => {
  const fixture = setupModels({ serviceAssigned: false });
  const response = responseRecorder();
  try {
    await controller.createSalonAppointment({ userId: "owner-id", body: { customer: "customer-id", service: "service-id", staff: "staff-id", appointmentDate: findFutureDate(), startTime: "10:00" } }, response.res);
    assert.equal(response.get().status, 404);
    assert.equal(fixture.created.length, 0);
  } finally { fixture.restore(); }
});

test("owner cannot create an appointment for a customer outside the salon's customer list", async () => {
  const fixture = setupModels({ customerBelongsToSalon: false });
  const response = responseRecorder();
  try {
    await controller.createSalonAppointment({ userId: "owner-id", body: { customer: "customer-id", service: "service-id", staff: "staff-id", appointmentDate: findFutureDate(), startTime: "10:00" } }, response.res);
    assert.equal(response.get().status, 404);
    assert.equal(fixture.created.length, 0);
  } finally { fixture.restore(); }
});

test("appointment creation rejects overlapping bookings for the same staff member", async () => {
  const date = findFutureDate();
  const fixture = setupModels({ existingAppointments: [storedAppointment({ appointmentDate: date, startTime: "10:30" })] });
  const response = responseRecorder();
  try {
    await controller.createSalonAppointment({ userId: "owner-id", body: { customer: "customer-id", service: "service-id", staff: "staff-id", appointmentDate: date, startTime: "10:00" } }, response.res);
    assert.equal(response.get().status, 409);
    assert.equal(fixture.created.length, 0);
  } finally { fixture.restore(); }
});

test("booking API rejects a requested time that overlaps a staff break", async () => {
  const fixture = setupModels({ staffBreaks: [{ startTime: "10:00", endTime: "11:00" }] });
  const response = responseRecorder();
  try {
    await controller.createSalonAppointment({
      userId: "owner-id",
      body: { customer: "customer-id", service: "service-id", staff: "staff-id", appointmentDate: findFutureDate(), startTime: "10:00" },
    }, response.res);
    assert.equal(response.get().status, 400);
    assert.match(response.get().body.message, /break/);
    assert.equal(fixture.created.length, 0);
  } finally { fixture.restore(); }
});

test("booking API rejects the mandatory lunch break for every working staff member", async () => {
  for (const staffName of ["Sneha", "Another staff member"]) {
    const fixture = setupModels({ staffId: staffName === "Sneha" ? "sneha-staff-id" : "another-staff-id" });
    const response = responseRecorder();
    try {
      await controller.createSalonAppointment({
        userId: "owner-id",
        body: { customer: "customer-id", service: "service-id", staff: fixture.staff._id, appointmentDate: findFutureDate(), startTime: "13:00" },
      }, response.res);
      assert.equal(response.get().status, 400, `${staffName} should not be bookable during lunch`);
      assert.match(response.get().body.message, /break/);
      assert.equal(fixture.created.length, 0);
    } finally { fixture.restore(); }
  }
});

test("appointment rescheduling independently rejects the mandatory lunch break", async () => {
  const appointment = storedAppointment();
  const fixture = setupModels({ existingAppointments: [appointment] });
  try {
    const response = responseRecorder();
    await controller.updateAppointment({ userId: "owner-id", params: { id: appointment._id }, body: { startTime: "13:00" } }, response.res);
    assert.equal(response.get().status, 400);
    assert.match(response.get().body.message, /break/);
    assert.equal(appointment.saved, undefined);
  } finally { fixture.restore(); }
});

test("concurrent booking attempts recheck the slot inside serialized transactions", async () => {
  const fixture = setupModels({ serializeTransactions: true });
  const requests = [responseRecorder(), responseRecorder()];
  const body = { customer: "customer-id", service: "service-id", staff: "staff-id", appointmentDate: findFutureDate(), startTime: "10:00" };
  try {
    await Promise.all(requests.map(({ res }) => controller.createSalonAppointment({ userId: "owner-id", body }, res)));
    assert.deepEqual(requests.map((result) => result.get().status).sort(), [201, 409]);
    assert.equal(fixture.created.length, 1);
  } finally { fixture.restore(); }
});

const fixtureDay = new Date("2030-01-07T00:00:00Z");
const fixtureReservation = {
  salonId: "salon-id", customerId: "customer-id", serviceId: "service-id",
  appointmentDate: fixtureDay, startTime: "10:00",
};
const change = (appointment, changes) => reservations.changeReservation({
  salonId: "salon-id", ownerId: "owner-id", appointmentId: appointment._id, changes,
});

test("appointment creation and cancellation enqueue salon-scoped in-app events", async () => {
  const fixture = setupModels();
  try {
    const created = await reservations.createReservation({ ...fixtureReservation, ownerId: "owner-id", staffId: "staff-id" });
    assert.equal(fixture.filters.notifications[0].type, "APPOINTMENT_BOOKING");
    assert.equal(fixture.filters.notifications[0].salon, "salon-id");
    assert.equal(fixture.filters.notifications[0].staffId, created.staff);
    const appointment = fixture.created[0];
    await change(appointment, { status: "cancelled" });
    assert.equal(fixture.filters.notifications[1].type, "APPOINTMENT_CANCELLED");
    assert.equal(fixture.filters.notifications[1].appointment, appointment._id);
  } finally { fixture.restore(); }
});

test("Any ranks reserved minutes across services and ties by ID, independently of query order", async () => {
  const fixture = setupModels({
    staffId: "staff-z",
    extraStaff: [{ _id: "staff-b" }, { _id: "staff-a" }, { _id: "staff-0", status: "inactive" },
      { _id: "staff-1", assignedServices: ["other-service"] }, { _id: "staff-2", salon: "other-salon" }],
    existingAppointments: [
      storedAppointment({ staff: "staff-z", service: "other-service", startTime: "08:00", duration: 90, appointmentDate: fixtureDay }),
      storedAppointment({ staff: "staff-b", startTime: "08:00", duration: 30, status: "confirmed", appointmentDate: fixtureDay }),
      storedAppointment({ staff: "staff-a", startTime: "08:00", duration: 30, appointmentDate: fixtureDay }),
      storedAppointment({ staff: "staff-a", startTime: "11:00", duration: 90, status: "cancelled", appointmentDate: fixtureDay }),
      storedAppointment({ staff: "staff-a", startTime: "11:00", duration: 90, appointmentDate: new Date("2030-01-08") }),
    ],
  });
  try {
    assert.equal((await reservations.createReservation({ ...fixtureReservation, staffId: "any" })).staff, "staff-a");
    assert.equal((await reservations.createReservation({ ...fixtureReservation, staffId: "any" })).staff, "staff-b");
    assert.equal((await reservations.createReservation({ ...fixtureReservation, staffId: "any" })).staff, "staff-z");
    assert.equal((await reservations.createReservation(fixtureReservation)).staff, null);
  } finally { fixture.restore(); }
});

test("only confirmed overlaps reject explicit requests, pending overlaps keep the preference", async () => {
  const date = new Date("2030-01-06T18:30:00Z"); // Legacy timestamp on Monday in Kathmandu.
  const fixture = setupModels({
    extraStaff: [{ _id: "staff-b" }],
    existingAppointments: [storedAppointment({ appointmentDate: date, startTime: "10:30", status: "confirmed" })],
  });
  try {
    await assert.rejects(reservations.createReservation({ ...fixtureReservation, staffId: "staff-id" }), { statusCode: 409 });
    assert.equal((await reservations.createReservation({ ...fixtureReservation, staffId: "any" })).staff, "staff-b");
    const adjacent = await reservations.createReservation({ ...fixtureReservation, staffId: "staff-id", startTime: "11:00" });
    assert.equal(adjacent.staff, "staff-id");
    const queued = await reservations.createReservation({ ...fixtureReservation, staffId: "staff-id", startTime: "11:45" });
    assert.equal(queued.status, "pending");
    assert.equal(queued.staff, null);
    assert.equal(queued.preferredStaff, "staff-id");
  } finally { fixture.restore(); }
});

test("owner availability and writes share candidate filters, opening-time grid and blocking appointments", async () => {
  const appointment = storedAppointment({ appointmentDate: fixtureDay, startTime: "10:00" });
  const fixture = setupModels({ staffId: "staff-b", extraStaff: [{ _id: "staff-id" }], existingAppointments: [appointment] });
  try {
    fixture.salon.workingHours.monday = "09:10-17:00";
    const input = { salon: fixture.salon, serviceId: "service-id", date: "2030-01-07", staffId: "any" };
    const availability = await reservations.getReservationAvailability(input);
    assert.ok(availability.slots.includes("10:10"));
    assert.ok(!availability.slots.includes("10:00"));
    await assert.rejects(reservations.createReservation({ ...fixtureReservation, ownerId: "owner-id", staffId: "staff-b" }), { statusCode: 400 });
    assert.equal((await reservations.createReservation({ ...fixtureReservation, ownerId: "owner-id", startTime: "10:10" })).staff, "staff-b");
    const edit = await reservations.getReservationAvailability({ ...input, staffId: "staff-id", appointmentId: appointment._id });
    assert.equal(edit.serviceDuration, appointment.duration);
    assert.equal(edit.slots.at(-1), "16:25");
    assert.deepEqual(fixture.filters.edit, { _id: appointment._id, salon: fixture.salon._id });
  } finally { fixture.restore(); }
});

test("legacy unassigned reservations block overlapping slots until repaired", async () => {
  const appointment = storedAppointment({ appointmentDate: fixtureDay, staff: null });
  const fixture = setupModels({ existingAppointments: [appointment] });
  try {
    await assert.rejects(reservations.createReservation({ ...fixtureReservation, ownerId: "owner-id" }), { statusCode: 409 });
    await assert.rejects(change(appointment, { status: "confirmed" }), { statusCode: 400 });
    const assigned = await change(appointment, { staff: "any", status: "confirmed" });
    assert.equal(assigned.staff, "staff-id");
    assert.equal(assigned.status, "confirmed");
  } finally { fixture.restore(); }
});

test("confirmation and rescheduling keep booked prices and durations, and cancellation releases capacity", async () => {
  const appointment = storedAppointment({ appointmentDate: fixtureDay });
  const fixture = setupModels({ existingAppointments: [appointment], extraStaff: [{ _id: "staff-b" }] });
  try {
    fixture.service.isArchived = true;
    assert.equal((await change(appointment, { status: "confirmed" })).status, "confirmed");
    assert.equal(fixture.filters.notifications[0].type, "APPOINTMENT_CONFIRMED");
    fixture.service.isArchived = false;
    assert.deepEqual(fixture.filters.writes, ["salon", "staff"]);
    await change(appointment, { staff: "staff-b", startTime: "16:30" }); // 30 minutes fits, the current 60-minute service would not.
    assert.equal(fixture.filters.notifications[1].type, "APPOINTMENT_RESCHEDULED");
    assert.deepEqual(fixture.filters.notifications[1].staffIds, ["staff-id", "staff-b"]);
    assert.equal(appointment.startTime, "16:30");
    assert.equal(appointment.duration, 30);
    assert.equal(appointment.price, 2000);
    assert.equal((await change(appointment, { status: "cancelled" })).status, "cancelled");
    assert.equal(fixture.filters.notifications[2].type, "APPOINTMENT_CANCELLED");
    assert.equal((await reservations.createReservation({ ...fixtureReservation, staffId: "staff-id", startTime: "16:00" })).staff, "staff-id");
  } finally { fixture.restore(); }
});

test("returning to a previous slot sends a distinct in-app alert while no-op assignments do not", async () => {
  const appointment = storedAppointment({ status: "confirmed", appointmentDate: fixtureDay });
  const fixture = setupModels({ existingAppointments: [appointment] });
  try {
    await change(appointment, { staff: "any" });
    await change(appointment, { startTime: "16:30" });
    await change(appointment, { startTime: "10:00" });
    await change(appointment, { startTime: "16:30" });
    await change(appointment, { startTime: "16:30" });
    const events = fixture.filters.notifications;
    assert.equal(events.length, 3);
    assert.equal(new Set(events.map(({ dedupeKey }) => dedupeKey)).size, 3);
    assert.ok(events.every(({ type, salon, staffIds }) => type === "APPOINTMENT_RESCHEDULED"
      && salon === fixture.salon._id && staffIds.every((id) => id === fixture.staff._id)));
    assert.equal(appointment.statusHistory, undefined);
  } finally { fixture.restore(); }
});

test("only approved status transitions can close an appointment and they preserve its schedule", async () => {
  const pending = storedAppointment({ appointmentDate: fixtureDay });
  const started = storedAppointment({ _id: "started", customer: "customer-id", status: "confirmed", appointmentDate: new Date("2020-02-12") });
  const missed = storedAppointment({ _id: "missed", status: "confirmed", appointmentDate: new Date("2020-02-12") });
  const fixture = setupModels({ existingAppointments: [pending, started, missed] });
  try {
    for (const status of ["noShow", "completed"]) await assert.rejects(change(pending, { status }), { statusCode: 409 });
    await assert.rejects(change(pending, { status: "cancelled", startTime: "09:00" }), { statusCode: 409 });
    await change(pending, { status: "confirmed" });
    for (const status of ["pending", "noShow", "completed"]) await assert.rejects(change(pending, { status }), { statusCode: 409 });
    await change(pending, { status: "cancelled" });
    await assert.rejects(change(pending, { status: "confirmed" }), { statusCode: 409 });
    await assert.rejects(change(pending, { startTime: "11:00" }), { statusCode: 409 });
    assert.equal(pending.startTime, "10:00");
    assert.equal((await change(started, { status: "completed" })).status, "completed");
    assert.equal(fixture.filters.notifications.at(-1).type, "APPOINTMENT_COMPLETED");
    assert.equal(fixture.filters.notifications.at(-1).customerId, "customer-id");
    await assert.rejects(change(started, { status: "cancelled" }), { statusCode: 409 });
    assert.equal((await change(missed, { status: "noShow" })).status, "noShow");
    await assert.rejects(change(missed, { status: "completed" }), { statusCode: 409 });
    const transitions = ({ statusHistory }) => statusHistory.map(({ from, to, actor, at }) => {
      assert.ok(at instanceof Date);
      assert.equal(actor, "owner");
      return [from, to];
    });
    assert.deepEqual(transitions(pending), [["pending", "confirmed"], ["confirmed", "cancelled"]]);
    assert.deepEqual(transitions(started), [["confirmed", "completed"]]);
    assert.deepEqual(transitions(missed), [["confirmed", "noShow"]]);
  } finally { fixture.restore(); }
});

test("completed and no-show transitions enforce the Kathmandu end and start boundaries", async (t) => {
  const visit = storedAppointment({ appointmentDate: fixtureDay, status: "confirmed" });
  const missed = storedAppointment({ _id: "missed", appointmentDate: fixtureDay, status: "confirmed" });
  const fixture = setupModels({ existingAppointments: [visit, missed] });
  let now = Date.parse("2030-01-07T04:14:59.999Z");
  t.mock.method(Date, "now", () => now);
  try {
    await assert.rejects(change(missed, { status: "noShow" }), { statusCode: 409 });
    now += 1;
    assert.equal((await change(missed, { status: "noShow" })).status, "noShow");
    now += 30 * 60_000 - 1;
    await assert.rejects(change(visit, { status: "completed" }), { statusCode: 409 });
    now += 1;
    assert.equal((await change(visit, { status: "completed" })).status, "completed");
  } finally { fixture.restore(); }
});

test("simulated simultaneous Any bookings use different employees and keep extra requests pending", async () => {
  const fixture = setupModels({ serializeTransactions: true, extraStaff: [{ _id: "staff-b" }] });
  try {
    const results = await Promise.allSettled(Array.from({ length: 3 }, () => reservations.createReservation(fixtureReservation)));
    assert.deepEqual(results.map(({ status }) => status), ["fulfilled", "fulfilled", "fulfilled"]);
    assert.deepEqual(fixture.created.map(({ staff }) => staff).sort(), [null, "staff-b", "staff-id"]);
    assert.equal(results[2].value.status, "pending");
  } finally { fixture.restore(); }
});

test("different salon appointments and employee IDs cannot be changed or assigned", async () => {
  const foreign = storedAppointment({ salon: "another-salon", appointmentDate: fixtureDay });
  const fixture = setupModels({ extraStaff: [{ _id: "foreign-staff", salon: "another-salon" }], existingAppointments: [foreign] });
  try {
    await assert.rejects(change(foreign, { status: "cancelled" }), { statusCode: 404 });
    await assert.rejects(reservations.createReservation({ ...fixtureReservation, staffId: "foreign-staff" }), { statusCode: 404 });
    await assert.rejects(reservations.changeReservation({
      salonId: "salon-id", ownerId: "wrong-owner", appointmentId: foreign._id, changes: { status: "cancelled" },
    }), { statusCode: 404 });
    assert.equal(foreign.saved, undefined);
    assert.equal(fixture.created.length, 0);
  } finally { fixture.restore(); }
});

test("the reservation engine reports unsupported transactions without performing fallback writes", async () => {
  const fixture = setupModels({ transactionError: Object.assign(new Error("private fixture topology detail"), { code: 20 }) });
  try {
    await assert.rejects(reservations.createReservation(fixtureReservation), (error) =>
      error.statusCode === 503 && !error.message.includes("private fixture"));
    assert.deepEqual(fixture.filters.writes, []);
    assert.equal(fixture.filters.ended, 1);
  } finally { fixture.restore(); }
});

test("booking request validation accepts Any and legacy omission, but rejects dates that roll over and null staff updates", () => {
  const id = "0123456789abcdef01234567";
  const body = { salon: id, service: id, appointmentDate: "2030-01-07", startTime: "10:00" };
  assert.equal(createAppointmentSchema.safeParse(body).success, true);
  assert.equal(createAppointmentSchema.safeParse({ ...body, staff: "any" }).success, true);
  assert.equal(createSalonAppointmentSchema.safeParse({ ...body, customer: id, staff: "any" }).success, true);
  assert.equal(createAppointmentSchema.safeParse({ ...body, appointmentDate: "2030-02-31" }).success, false);
  assert.equal(updateAppointmentSchema.safeParse({ staff: null }).success, false);
  assert.equal(appointmentStatusUpdateSchema.safeParse({ status: "confirmed" }).success, true);
  assert.equal(appointmentStatusUpdateSchema.safeParse({ status: "confirmed", price: 1 }).success, false);
  assert.equal(appointmentStatusUpdateSchema.safeParse({ status: "confirmed", service: id, customer: id, staff: id }).success, false);
});

test("salon and staff working hours are enforced", () => {
  const date = findFutureDate();
  const weekday = scheduling.getWeekday(date);
  const salon = { workingHours: { [weekday]: "09:00-17:00" } };
  const staff = { schedule: { [weekday]: { enabled: true, startTime: "10:00", endTime: "14:00" } } };
  assert.equal(scheduling.validateSalonSchedule(salon, date, "08:30", 30).valid, false);
  assert.equal(scheduling.validateStaffSchedule(staff, date, "13:30", 60).valid, false);
});

test("appointment overlap uses interval boundaries and allows back-to-back slots", () => {
  assert.equal(scheduling.hasTimeConflict([{ startTime: "10:00", duration: 60 }], "10:30", 30), true);
  assert.equal(scheduling.hasTimeConflict([{ startTime: "10:00", duration: 60 }], "11:00", 30), false);
});

test("customer appointment reads use only the authenticated customer ID", async () => {
  const fixture = setupModels();
  const response = responseRecorder();
  try {
    await controller.getMyAppointments({ userId: "customer-only-id" }, response.res);
    assert.deepEqual(fixture.filters.appointment.at(-1), { customer: "customer-only-id" });
    assert.equal(response.get().status, 200);
  } finally { fixture.restore(); }
});

test("owner appointment reads are scoped to the owner's salon", async () => {
  const fixture = setupModels();
  const response = responseRecorder();
  try {
    await controller.getSalonAppointments({ userId: "owner-id" }, response.res);
    assert.deepEqual(fixture.filters.salon, { owner: "owner-id" });
    assert.deepEqual(fixture.filters.appointment.at(-1), { salon: fixture.salon._id });
    assert.equal(response.get().status, 200);
  } finally { fixture.restore(); }
});

test("owner cancellation marks an appointment cancelled without deleting it", async () => {
  const appointment = storedAppointment();
  const fixture = setupModels({ existingAppointments: [appointment] });
  const response = responseRecorder();
  try {
    await controller.deleteAppointment({ userId: "owner-id", params: { id: appointment._id } }, response.res);
    assert.equal(response.get().status, 200);
    assert.equal(appointment.status, "cancelled");
    assert.equal(appointment.saved, true);
    assert.deepEqual(fixture.filters.edit, { _id: appointment._id, salon: fixture.salon._id });
    assert.deepEqual(fixture.filters.writes, ["salon"]);
  } finally { fixture.restore(); }
});

test("appointment status email failure does not fail a committed confirmation", async () => {
  const appointment = storedAppointment({ customer: "customer-id" });
  const fixture = setupModels({ existingAppointments: [appointment] });
  const originalEmail = emailService.sendAppointmentStatusUpdate;
  const originalWarn = console.warn;
  emailService.sendAppointmentStatusUpdate = async () => { throw new Error("mail transport unavailable"); };
  User.findById = () => ({ select: async () => ({ name: "Customer", email: "customer@example.test" }) });
  console.warn = () => {};
  const response = responseRecorder();
  try {
    await controller.updateAppointment({ userId: "owner-id", params: { id: appointment._id }, body: { status: "confirmed" } }, response.res);
    assert.equal(response.get().status, 200);
    assert.equal(response.get().body.appointment.status, "confirmed");
  } finally {
    emailService.sendAppointmentStatusUpdate = originalEmail;
    console.warn = originalWarn;
    fixture.restore();
  }
});

test("owner status endpoint confirms a salon appointment and triggers customer notification and email", async (t) => {
  const appointment = storedAppointment({ customer: "customer-id" });
  const fixture = setupModels({ existingAppointments: [appointment] });
  const emails = [];
  t.mock.method(emailService, "sendAppointmentStatusUpdate", async (message) => { emails.push(message); return { success: true }; });
  User.findById = () => ({ select: async () => ({ name: "Customer", email: "customer@example.test" }) });
  const response = responseRecorder();
  try {
    await controller.updateAppointmentStatus({ userId: "owner-id", params: { id: appointment._id }, body: { status: "confirmed" } }, response.res);
    assert.equal(response.get().status, 200);
    assert.equal(appointment.status, "confirmed");
    assert.equal(fixture.filters.notifications[0].customerId, "customer-id");
    assert.equal(fixture.filters.notifications[0].type, "APPOINTMENT_CONFIRMED");
    assert.equal(emails.length, 1);
    assert.equal(emails[0].status, "confirmed");
  } finally { fixture.restore(); }
});

test("assigned staff can confirm and complete their appointment with status history, notifications, and emails", async (t) => {
  const appointment = storedAppointment({ _id: "507f1f77bcf86cd799439021", customer: "customer-id" });
  const fixture = setupModels({ existingAppointments: [appointment] });
  const emails = [];
  t.mock.method(emailService, "sendAppointmentStatusUpdate", async (message) => { emails.push(message); return { success: true }; });
  User.findById = () => ({ select: async () => ({ name: "Customer", email: "customer@example.test" }) });
  const request = (status) => {
    const response = responseRecorder();
    return controller.updateStaffAppointmentStatus({
      staffProfile: { _id: "staff-id", salon: "salon-id" }, params: { id: appointment._id }, body: { status },
    }, response.res).then(() => response.get());
  };
  try {
    const confirmed = await request("confirmed");
    assert.equal(confirmed.status, 200);
    assert.equal(appointment.statusHistory.at(-1).actor, "staff");
    assert.equal(fixture.filters.notifications.at(-1).customerId, "customer-id");
    assert.equal(fixture.filters.notifications.at(-1).type, "APPOINTMENT_CONFIRMED");
    appointment.appointmentDate = new Date("2020-01-01T00:00:00.000Z");
    const completed = await request("completed");
    assert.equal(completed.status, 200);
    assert.equal(appointment.statusHistory.at(-1).actor, "staff");
    assert.equal(fixture.filters.notifications.at(-1).type, "APPOINTMENT_COMPLETED");
    assert.deepEqual(emails.map(({ status }) => status), ["confirmed", "completed"]);
  } finally { fixture.restore(); }
});

test("staff cannot update unassigned appointments or appointments in another salon", async () => {
  const appointment = storedAppointment({ _id: "507f1f77bcf86cd799439022" });
  const fixture = setupModels({ existingAppointments: [appointment] });
  const update = (staffId, salonId) => {
    const response = responseRecorder();
    return controller.updateStaffAppointmentStatus({
      staffProfile: { _id: staffId, salon: salonId }, params: { id: appointment._id }, body: { status: "confirmed" },
    }, response.res).then(() => response.get());
  };
  try {
    assert.equal((await update("different-staff", "salon-id")).status, 403);
    assert.equal((await update("staff-id", "different-salon")).status, 403);
    assert.equal(appointment.status, "pending");
    assert.equal(fixture.filters.notifications.length, 0);
  } finally { fixture.restore(); }
});

for (const [role, guard, allowed] of [
  ["staff", "requireSalonOwner", false],
  ["staff", "requireCustomer", false],
  ["salonOwner", "requireSalonOwner", true],
  ["customer", "requireSalonOwner", false],
]) {
  test(`${role} ${allowed ? "passes" : "is denied by"} the appointment ${guard} policy`, () => {
    const response = responseRecorder();
    let continued = false;
    routes[guard]({ authUser: { role, isActive: true } }, response.res, () => { continued = true; });
    assert.equal(continued, allowed);
    assert.equal(response.get().status, allowed ? undefined : 403);
  });
}

test("availability returns slots only inside intersected salon and staff hours", async () => {
  const fixture = makeSchedulingFixture();
  try {
    const result = await checkAvailability({ serviceId: "0123456789abcdef01234567", staffId: "0123456789abcdef01234568", date: "2030-01-07" });
    assert.equal(result.status, 200);
    assert.equal(result.body.serviceDuration, 60);
    assert.equal(result.body.slots[0], "09:00");
    assert.equal(result.body.slots.at(-1), "16:00");
    assert.deepEqual(fixture.filters.salonFilter, { owner: "owner-id" });
    assert.equal(fixture.filters.serviceFilter.salon, fixture.salon._id);
    assert.equal(fixture.filters.staffFilter.salon, fixture.salon._id);
    assert.equal(fixture.filters.staffFilter.status, "active");
    assert.equal(fixture.filters.staffFilter.assignedServices, "0123456789abcdef01234567");
  } finally { fixture.restore(); }
});

test("availability excludes the break and only offers complete service slots before or after it", async () => {
  const fixture = makeSchedulingFixture({ duration: 30, breaks: [{ startTime: "13:00", endTime: "14:00" }] });
  try {
    const result = await checkAvailability({ serviceId: "0123456789abcdef01234567", staffId: "0123456789abcdef01234568", date: "2030-01-07" });
    assert.equal(result.status, 200);
    assert.equal(result.body.slots.includes("12:30"), true);
    assert.equal(result.body.slots.includes("12:45"), false);
    assert.equal(result.body.slots.includes("13:00"), false);
    assert.equal(result.body.slots.includes("13:45"), false);
    assert.equal(result.body.slots.includes("14:00"), true);
  } finally { fixture.restore(); }
});

test("new working staff and existing staff receive a merged lunch policy without rewriting custom breaks", () => {
  const date = new Date("2030-01-07T00:00:00Z");
  const salon = { workingHours: { monday: "09:00-17:00" } };
  const newStaffDay = { isWorking: true, startTime: "09:00", endTime: "17:00", breaks: [] };
  const existingStaffDay = { enabled: true, startTime: "09:00", endTime: "17:00", breaks: [
    { startTime: "13:15", endTime: "13:30" },
    { startTime: "15:00", endTime: "15:30" },
  ] };
  const newStaffBreaks = scheduling.getEffectiveStaffBreaks(newStaffDay).breaks;
  const existingBreaks = scheduling.getEffectiveStaffBreaks(existingStaffDay).breaks;
  assert.deepEqual(newStaffBreaks, [{ start: 780, end: 840 }]);
  assert.deepEqual(existingBreaks, [{ start: 780, end: 840 }, { start: 900, end: 930 }]);
  assert.deepEqual(existingStaffDay.breaks, [{ startTime: "13:15", endTime: "13:30" }, { startTime: "15:00", endTime: "15:30" }]);
  const slots = scheduling.getAvailableSlots({ salon, staff: { schedule: { monday: newStaffDay } }, date, duration: 60, now: new Date("2029-01-01T00:00:00Z") });
  assert.equal(slots.includes("12:00"), true);
  assert.equal(slots.includes("12:15"), false);
  assert.equal(slots.includes("13:00"), false);
  assert.equal(slots.includes("14:00"), true);
});

test("mandatory lunch is absent on days off and individual staff breaks still block availability", () => {
  const date = new Date("2030-01-07T00:00:00Z");
  const salon = { workingHours: { monday: "09:00-17:00" } };
  const dayOff = { schedule: { monday: { isWorking: false, startTime: "09:00", endTime: "17:00", breaks: [] } } };
  assert.deepEqual(scheduling.getEffectiveStaffBreaks(dayOff.schedule.monday).breaks, []);
  assert.deepEqual(scheduling.getAvailableSlots({ salon, staff: dayOff, date, duration: 30 }), []);

  const customBreaks = { schedule: { monday: { isWorking: true, startTime: "09:00", endTime: "17:00", breaks: [{ startTime: "10:00", endTime: "10:30" }] } } };
  assert.equal(scheduling.getAvailableSlots({ salon, staff: customBreaks, date, duration: 30 }).includes("10:00"), false);
  assert.equal(scheduling.getAvailableSlots({ salon, staff: customBreaks, date, duration: 60, now: new Date("2029-01-01T00:00:00Z") }).includes("12:15"), false);
});

test("a service exactly fitting before closing is available and an overrun is excluded", () => {
  const date = new Date("2030-01-07T00:00:00Z");
  const salon = { workingHours: { monday: "09:00-17:00" } };
  const staff = { schedule: { monday: { enabled: true, startTime: "09:00", endTime: "17:00" } } };
  assert.equal(scheduling.getAvailableSlots({ salon, staff, date, duration: 60 }).at(-1), "16:00");
  assert.equal(scheduling.getAvailableSlots({ salon, staff, date, duration: 61 }).includes("16:00"), false);
});

test("slot generation intersects salon and staff working hours", () => {
  const date = new Date("2030-01-07T00:00:00Z");
  const salon = { workingHours: { monday: "09:00-17:00" } };
  const staff = { schedule: { monday: { enabled: true, startTime: "10:00", endTime: "14:00" } } };
  const slots = scheduling.getAvailableSlots({ salon, staff, date, duration: 60 });
  assert.equal(slots[0], "10:00");
  assert.equal(slots.at(-1), "12:00");
});

test("availability excludes start times already passed in the salon timezone", () => {
  const date = new Date("2030-01-07T00:00:00Z");
  const salon = { workingHours: { monday: "09:00-17:00" } };
  const staff = { schedule: { monday: { enabled: true, startTime: "09:00", endTime: "17:00" } } };
  const slots = scheduling.getAvailableSlots({
    salon,
    staff,
    date,
    duration: 30,
    now: new Date("2030-01-07T04:05:00Z"), // 09:50 in Nepal
  });
  assert.equal(slots[0], "10:00");
});

test("existing appointments block overlaps while allowing immediate and later slots", () => {
  const date = new Date("2030-01-07T00:00:00Z");
  const salon = { workingHours: { monday: "09:00-17:00" } };
  const staff = { schedule: { monday: { enabled: true, startTime: "09:00", endTime: "17:00" } } };
  const slots = scheduling.getAvailableSlots({ salon, staff, date, duration: 30, appointments: [{ startTime: "10:00", duration: 60 }, { startTime: "13:00", duration: 60 }] });
  assert.equal(slots.includes("10:00"), false);
  assert.equal(slots.includes("10:45"), false);
  assert.equal(slots.includes("11:00"), true);
  assert.equal(slots.includes("13:30"), false);
  assert.equal(slots.includes("14:00"), true);
});

test("staff day off and multiple configured breaks produce no overlapping slots", () => {
  const date = new Date("2030-01-07T00:00:00Z");
  const salon = { workingHours: { monday: "09:00-17:00" } };
  const dayOff = { schedule: { monday: { enabled: false, startTime: "09:00", endTime: "17:00" } } };
  const working = { schedule: { monday: { enabled: true, startTime: "09:00", endTime: "17:00", breaks: [{ startTime: "10:00", endTime: "10:30" }, { startTime: "12:00", endTime: "13:00" }] } } };
  assert.deepEqual(scheduling.getAvailableSlots({ salon, staff: dayOff, date, duration: 30 }), []);
  const slots = scheduling.getAvailableSlots({ salon, staff: working, date, duration: 30 });
  assert.equal(slots.includes("10:00"), false);
  assert.equal(slots.includes("10:15"), false);
  assert.equal(slots.includes("12:00"), false);
  assert.equal(slots.includes("12:45"), false);
  assert.equal(slots.includes("14:00"), true);
  assert.equal(scheduling.validateStaffSchedule(working, date, "11:30", 30).valid, true);
  assert.equal(scheduling.validateStaffSchedule(working, date, "12:00", 30).valid, false);
  assert.equal(scheduling.validateStaffSchedule(working, date, "13:00", 30).valid, false);
  assert.equal(scheduling.validateStaffSchedule(working, date, "14:00", 30).valid, true);
  const invalidBreaks = { schedule: { monday: { enabled: true, startTime: "09:00", endTime: "17:00", breaks: [{ startTime: "08:30", endTime: "09:30" }, { startTime: "09:15", endTime: "10:00" }] } } };
  assert.equal(scheduling.validateStaffSchedule(invalidBreaks, date, "11:00", 30).valid, false);
});

test("availability rejects invalid IDs and dates", async () => {
  const invalidId = await checkAvailability({ serviceId: "bad", staffId: "0123456789abcdef01234568", date: "2030-01-07" });
  const invalidDate = await checkAvailability({ serviceId: "0123456789abcdef01234567", staffId: "0123456789abcdef01234568", date: "2030-02-31" });
  assert.equal(invalidId.status, 400);
  assert.equal(invalidDate.status, 400);
});

test("availability rejects inactive or unassigned staff and scopes to an owned salon", async () => {
  for (const config of [{ staffActive: false }, { assigned: false }]) {
    const fixture = makeSchedulingFixture(config);
    try {
      const result = await checkAvailability({ serviceId: "0123456789abcdef01234567", staffId: "0123456789abcdef01234568", date: "2030-01-07" });
      assert.equal(result.status, 404);
    } finally { fixture.restore(); }
  }
  const fixture = makeSchedulingFixture({ salonFound: false });
  try {
    const result = await checkAvailability({ serviceId: "0123456789abcdef01234567", staffId: "0123456789abcdef01234568", date: "2030-01-07" });
    assert.equal(result.status, 404);
  } finally { fixture.restore(); }
});


test("owner can book a newly added contact only while it is active and in the owned salon", async (t) => {
  const fixture = setupModels();
  let canBook = true;
  const contactId = "000000000000000000000105";
  t.mock.method(SalonCustomer, "findOneAndUpdate", (filter, change, { session }) => {
    assert.deepEqual(filter, { _id: contactId, salon: fixture.salon._id, status: "active" });
    assert.deepEqual(change, { $inc: { __v: 1 } });
    assert.ok(session);
    return createQuery(() => canBook ? { _id: contactId } : null);
  });
  try {
    const req = {
      userId: "owner-id",
      body: { customerContact: contactId, service: fixture.service._id, staff: fixture.staff._id, appointmentDate: findFutureDate(), startTime: "10:00" },
    };
    const created = responseRecorder();
    await controller.createSalonAppointment(req, created.res);
    assert.equal(created.get().status, 201);
    assert.equal(fixture.created[0].customerContact, contactId);
    assert.equal(fixture.created[0].customer, undefined);
    canBook = false;
    const blocked = responseRecorder();
    await controller.createSalonAppointment(req, blocked.res);
    assert.equal(blocked.get().status, 404);
    assert.equal(fixture.created.length, 1);
  } finally { fixture.restore(); }
});

test("customer window uses Kathmandu today and accepts every future weekday without a salon grid", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2029-01-01T10:15:00+05:45") });
  const fixture = setupModels();
  try {
    fixture.salon.workingHours = {};
    fixture.staff.schedule = {};
    const book = (appointmentDate, startTime) => reservations.createReservation({ ...fixtureReservation, appointmentDate, startTime });
    await assert.rejects(book("2028-12-31", "16:00"), /future/);
    await assert.rejects(book("2029-01-01", "10:14"), /future/);
    const visit = await book("2029-01-01", "10:16");
    assert.equal((await change(visit, { status: "confirmed" })).status, "confirmed");
    for (let day = 1; day <= 7; day++) await book(`2030-01-0${day}`, "09:00");
    for (const time of ["12:01", "13:00", "13:59"]) {
      await assert.rejects(book("2030-01-08", time), /Salon is on break/);
    }
    for (const time of ["08:59", "16:01", "17:00"]) await assert.rejects(book("2030-01-08", time), /full visit/);
    for (const time of ["12:00", "14:00", "16:00"]) await book("2030-01-08", time);
    fixture.staff.schedule.monday = { isWorking: false };
    assert.equal((await book("2030-01-07", "11:00")).staff, null);
  } finally { fixture.restore(); }
});

test("customer preference, safe conflict alternatives and automatic fallback share the same capacity", async () => {
  const fixture = setupModels({ extraStaff: [{ _id: "staff-a", name: "Maya", email: "private" }] });
  fixture.staff.name = "Laxman Patel";
  try {
    const body = { salon: "salon-id", service: "service-id", appointmentDate: fixtureDay, startTime: "10:00", staffId: "staff-id" };
    const request = async data => {
      const response = responseRecorder();
      await controller.createAppointment({ userId: "customer-session-id", body: data }, response.res);
      return response.get();
    };
    assert.equal((await request(body)).body.appointment.staff, "staff-id");
    await change(fixture.created[0], { status: "confirmed" });
    const conflict = await request({ ...body, startTime: "10:30" });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.code, "STAFF_UNAVAILABLE");
    assert.equal(conflict.body.message, "Laxman Patel is already busy at this time. You can pick Any available staff or choose another time.");
    assert.deepEqual(conflict.body.alternatives, [{ _id: "staff-a", name: "Maya" }]);
    assert.equal((await request({ ...body, staffId: undefined })).body.appointment.staff, "staff-a");
    assert.deepEqual((await request(body)).body.alternatives, []);
  } finally { fixture.restore(); }
});

test("night requests wait for the owner when no staff are assigned, without consuming capacity", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2030-01-06T23:55:00+05:45") });
  const fixture = setupModels({ serviceAssigned: false });
  try {
    const visit = await reservations.createReservation(fixtureReservation);
    assert.equal(visit.status, "pending");
    assert.equal(visit.staff, null);
    assert.equal(fixture.filters.notifications.at(-1).ownerId, "owner-id");
    await assert.rejects(change(visit, { status: "confirmed" }), /No active staff/);
    await reservations.createReservation(fixtureReservation);
    fixture.staff.assignedServices.push("service-id");
    const confirmed = await change(visit, { staff: "staff-id", status: "confirmed" });
    assert.equal(confirmed.staff, "staff-id");
    assert.equal(confirmed.status, "confirmed");
    assert.equal(fixture.filters.notifications.at(-1).customerId, "customer-id");
  } finally { fixture.restore(); }
});

test("staff picker returns only safe fields for eligible staff and validation preserves preferences", async () => {
  const id = "a".repeat(24);
  const body = { salon: id, service: id, appointmentDate: "2030-01-01", startTime: "11:00" };
  assert.equal(createAppointmentSchema.parse({ ...body, staffId: id }).staffId, id);
  assert.equal(createAppointmentSchema.parse({ ...body, assignedStaff: id }).assignedStaff, id);
  assert.equal(createAppointmentSchema.parse({ ...body, staffId: "Any available staff" }).staffId, "any");
  assert.equal(createAppointmentSchema.safeParse({ ...body, staffId: "invalid" }).success, false);
  const fixture = setupModels({ extraStaff: [{ _id: "off", status: "inactive" }, { _id: "other", salon: "other" }] });
  try {
    Object.assign(fixture.staff, { name: "Maya", position: "Stylist", salary: 1000 });
    Service.findOne = () => createQuery(() => fixture.service);
    assert.deepEqual(await reservations.listServiceStaff(fixture.service._id), [{ _id: "staff-id", name: "Maya", position: "Stylist" }]);
  } finally { fixture.restore(); }
});

test("owner and assigned staff can propose times, only the customer can accept the latest one", async () => {
  const fixture = setupModels();
  try {
    const visit = await reservations.createReservation(fixtureReservation);
    const input = { date: "2030-01-08", startTime: "15:30", note: "Please come at 3:30" };
    const propose = scope => reservations.updateProposal({ salonId: "salon-id", appointmentId: visit._id, input, ...scope });
    await assert.rejects(propose({ staffId: "other" }), { statusCode: 404 });
    await assert.rejects(propose({ ownerId: "other" }), { statusCode: 404 });
    await assert.rejects(propose({ staffId: visit.staff, input: { ...input, startTime: "12:45" } }), /break/);
    await propose({ staffId: visit.staff });
    assert.equal(visit.startTime, "10:00");
    assert.equal(visit.suggestion.note, input.note);
    assert.equal(fixture.filters.notifications.at(-1).message, "Salon suggested a new time: 2030-01-08 at 3:30 PM");
    const token = visit.suggestion.token;
    await propose({ ownerId: "owner-id" });
    await assert.rejects(change(visit, { status: "confirmed" }), /wait/);
    const accept = (customerId, token) => propose({ customerId, input: { action: "accept", token } });
    await assert.rejects(accept("other", visit.suggestion.token), { statusCode: 404 });
    await assert.rejects(accept(visit.customer, token), { statusCode: 409 });
    await accept(visit.customer, visit.suggestion.token);
    assert.equal(visit.status, "confirmed");
    assert.equal(visit.startTime, "15:30");
    assert.equal(visit.suggestion, undefined);
    assert.equal(visit.statusHistory.at(-1).actor, "customer");
    await assert.rejects(propose({ ownerId: "owner-id" }), { statusCode: 404 });
  } finally { fixture.restore(); }
});

test("a customer can request another time on the same pending visit", async () => {
  const fixture = setupModels({ serviceAssigned: false });
  try {
    const visit = await reservations.createReservation(fixtureReservation);
    const scope = { salonId: "salon-id", appointmentId: visit._id };
    await reservations.updateProposal({ ...scope, ownerId: "owner-id", input: { date: "2030-01-08", startTime: "10:00" } });
    const reply = startTime => reservations.updateProposal({ ...scope, customerId: visit.customer,
      input: { token: visit.suggestion.token, action: "request", date: "2030-01-09", startTime } });
    await assert.rejects(reply("16:30"), /full visit/);
    await reply("16:00");
    assert.equal(visit.status, "pending");
    assert.equal(visit.suggestion, undefined);
    assert.equal(visit.startTime, "16:00");
    assert.equal(fixture.created.length, 1);
    assert.equal(fixture.filters.notifications.at(-1).ownerId, "owner-id");
  } finally { fixture.restore(); }
});

test("catalogue and customer staff endpoint expose only names, positions and IDs for the same service and salon", async t => {
  const { getServiceCatalogue } = require("../src/controllers/serviceController");
  const serviceId = "a".repeat(24);
  const member = { _id: "staff-id", name: "Maya", position: "Stylist" };
  const service = { _id: serviceId, salon: { _id: "salon-id" } };
  t.mock.method(Service, "find", () => createQuery(() => [service]));
  t.mock.method(Service, "distinct", async () => []);
  t.mock.method(Service, "findOne", () => createQuery(() => ({ salon: "salon-id" })));
  t.mock.method(Staff, "find", filter => {
    assert.equal(filter.status, "active");
    const row = { ...member, assignedServices: [serviceId], salon: "salon-id", phone: "private" };
    return createQuery(() => filter.salon ? [row] : [row, { ...row, salon: "another" }]);
  });
  const response = responseRecorder();
  await getServiceCatalogue({ query: { includeStaff: "true" } }, response.res);
  assert.deepEqual(response.get().body.staffByService[serviceId], [member]);
  await controller.getServiceStaff({ params: { serviceId } }, response.res);
  assert.deepEqual(response.get().body.staff, [member]);
  assert.ok(routes.stack.some(layer => layer.route?.path === "/services/:serviceId/staff" && layer.route.methods.get));
});

test("accepting a slot taken after the suggestion saves the reply without double booking", async () => {
  const fixture = setupModels();
  try {
    const visit = await reservations.createReservation(fixtureReservation);
    const scope = { salonId: visit.salon, appointmentId: visit._id };
    await reservations.updateProposal({ ...scope, ownerId: "owner-id", input: { date: "2030-01-07", startTime: "15:00" } });
    const other = await reservations.createReservation({ ...fixtureReservation, startTime: "15:00" });
    await change(other, { status: "confirmed" });
    await reservations.updateProposal({ ...scope, customerId: visit.customer, input: { action: "accept", token: visit.suggestion.token } });
    assert.equal(visit.status, "pending");
    assert.equal(visit.staff, null);
    assert.equal(visit.startTime, "15:00");
    assert.equal(other.status, "confirmed");
    await assert.rejects(change(visit, { status: "confirmed" }), { statusCode: 409 });
  } finally { fixture.restore(); }
});

test("suggestion email failure leaves the proposal and customer alert intact", async t => {
  const visit = storedAppointment({ _id: "c".repeat(24), customer: "customer-id", appointmentDate: fixtureDay });
  const fixture = setupModels({ existingAppointments: [visit] });
  const previous = User.findById;
  try {
    User.findById = () => createQuery(() => ({ email: "customer@example.test" }));
    const send = t.mock.method(emailService, "sendAppointmentStatusUpdate", async () => { throw new Error("offline"); });
    const response = responseRecorder();
    await controller.suggestStaffTime({ staffProfile: { _id: visit.staff, salon: visit.salon },
      params: { id: visit._id }, body: { date: "2030-01-08", startTime: "11:00" } }, response.res);
    assert.equal(response.get().body.success, true);
    assert.equal(send.mock.calls[0].arguments[0].status, "suggested");
    assert.equal(visit.suggestion.startTime, "11:00");
    assert.equal(fixture.filters.notifications.at(-1).customerId, visit.customer);
  } finally { User.findById = previous; fixture.restore(); }
});

test("customer team includes all staff at the selected salon and only public fields", async t => {
  const serviceId = "a".repeat(24);
  const rows = [
    { _id: "a", name: "Laxman", position: "Stylist", salon: "one", status: "active", assignedServices: [serviceId], email: "private" },
    { _id: "b", name: "Ram", salon: "one", status: "active", assignedServices: [], salary: 1000 },
    { _id: "c", name: "Maya", position: "Artist", salon: "one", status: "inactive", phone: "private", notes: "private", address: "private" },
    { _id: "d", name: "Other", salon: "two", status: "inactive" },
  ];
  const route = routes.stack.find(layer => layer.route?.path === "/services/:serviceId/staff-counts").route;
  assert.ok(route.methods.get);
  assert.equal(route.stack[0].handle, require("../src/middleware/authMiddleware").protect);
  assert.equal(route.stack[1].handle, routes.requireCustomer);
  t.mock.method(Service, "findOne", filter => {
    assert.deepEqual(filter, { _id: serviceId, isAvailable: true, isArchived: { $ne: true } });
    return createQuery(() => ({ salon: "one" }));
  });
  t.mock.method(Staff, "find", filter => {
    assert.deepEqual(filter, { salon: "one", status: { $in: ["active", "inactive"] } });
    return {
      select(fields) { assert.equal(fields, "_id name position status"); return this; },
      sort() { return this; },
      // Return private fields too, to verify the response independently of projection.
      lean: async () => rows.filter(row => row.salon === filter.salon),
    };
  });
  const response = responseRecorder();
  const request = { params: { serviceId }, query: { salon: "two" } };
  await controller.getSalonStaffCounts(request, response.res);
  assert.deepEqual(response.get().body, {
    activeCount: 2, inactiveCount: 1,
    activeStaff: [{ id: "a", name: "Laxman", position: "Stylist" }, { id: "b", name: "Ram" }],
    inactiveStaff: [{ id: "c", name: "Maya", position: "Artist" }],
  });
  // A live refresh must move a member between lists without leaking extra fields.
  Object.assign(rows[1], { status: "inactive", user: "private", invitation: { tokenHash: "private" } });
  await controller.getSalonStaffCounts(request, response.res);
  const refreshed = response.get().body;
  assert.equal(refreshed.activeCount, refreshed.activeStaff.length);
  assert.equal(refreshed.inactiveCount, refreshed.inactiveStaff.length);
  assert.deepEqual(refreshed.activeStaff, [{ id: "a", name: "Laxman", position: "Stylist" }]);
  assert.deepEqual(refreshed.inactiveStaff, [
    { id: "b", name: "Ram" }, { id: "c", name: "Maya", position: "Artist" },
  ]);
  assert.equal(JSON.stringify(refreshed).includes("private"), false);
  rows.length = 0;
  await controller.getSalonStaffCounts(request, response.res);
  assert.deepEqual(response.get().body, { activeCount: 0, inactiveCount: 0, activeStaff: [], inactiveStaff: [] });
});

test("missing catalogue services cannot be used to read staff totals", async t => {
  t.mock.method(Service, "findOne", () => createQuery(() => null));
  const lookup = t.mock.method(Staff, "find", () => createQuery(() => []));
  const res = { status(code) { this.code = code; return this; }, end() {} };
  await controller.getSalonStaffCounts({ params: { serviceId: "bad" } }, res);
  assert.equal(res.code, 400);
  await controller.getSalonStaffCounts({ params: { serviceId: "b".repeat(24) } }, res);
  assert.equal(res.code, 404);
  assert.equal(lookup.mock.callCount(), 0);
});
