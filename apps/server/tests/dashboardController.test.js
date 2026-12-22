const assert = require("node:assert/strict");
const test = require("node:test");
const Appointment = require("../src/models/Appointment");
const Salon = require("../src/models/Salon");
const SalonCustomer = require("../src/models/SalonCustomer");
const Service = require("../src/models/Service");
const Staff = require("../src/models/Staff");
const { getDashboardOverview } = require("../src/controllers/dashboardController");

const salon = { _id: "salon-a", owner: "owner-a", salonName: "Salon A" };
const response = () => ({
  statusCode: 200,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
});

test("dashboard reports completed appointment value without claiming payments or revenue", async (t) => {
  const appointments = [
    { salon: salon._id, appointmentDate: new Date(), status: "completed", price: 450 },
    { salon: salon._id, appointmentDate: new Date(), status: "completed", price: 250 },
    { salon: salon._id, appointmentDate: new Date(), status: "confirmed", price: 900 },
  ];
  t.mock.method(Salon, "findOne", async (filter) => {
    assert.deepEqual(filter, { owner: "owner-a" });
    return salon;
  });
  t.mock.method(Appointment, "find", async (filter) => {
    assert.equal(filter.salon, salon._id);
    return appointments;
  });
  t.mock.method(Appointment, "countDocuments", async (filter) => {
    assert.deepEqual(filter, { salon: salon._id });
    return 3;
  });
  t.mock.method(Staff, "countDocuments", async (filter) => {
    assert.deepEqual(filter, { salon: salon._id, status: "active" });
    return 2;
  });
  t.mock.method(Service, "countDocuments", async (filter) => {
    assert.deepEqual(filter, { salon: salon._id });
    return 4;
  });
  t.mock.method(SalonCustomer, "aggregate", async (pipeline) => {
    assert.deepEqual(pipeline.at(-1), { $count: "total" });
    return [{ total: 7 }];
  });

  const res = response();
  await getDashboardOverview({ userId: "owner-a" }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.summary.completedAppointmentValueNpr, 700);
  assert.equal(res.body.data.summary.completedAppointments, 2);
  assert.equal(res.body.data.summary.totalCustomers, 7);
  assert.equal(Object.hasOwn(res.body.data.summary, "todayRevenue"), false);
});
