const assert = require("node:assert/strict");
const test = require("node:test");
const Staff = require("../src/models/Staff");
const Salon = require("../src/models/Salon");
const controller = require("../src/controllers/staffController");

const responseRecorder = () => {
  let status;
  let body;
  return {
    res: { status(code) { status = code; return this; }, json(value) { body = value; return this; } },
    result: () => ({ status, body }),
  };
};

const selfProfileDocument = () => ({
  _id: "staff-id",
  name: "Staff Member",
  email: "staff@example.test",
  phone: "5550100",
  position: "Stylist",
  salary: 90000,
  salon: "salon-id",
  user: "user-id",
  passwordResetToken: "internal-value",
  __v: 7,
  invitation: { status: "accepted", tokenHash: "token-hash-value", expiresAt: new Date() },
  assignedServices: [{
    _id: "service-id",
    name: "Haircut",
    category: "Hair",
    duration: 45,
    price: 1500,
    internalField: "service-internal-value",
  }],
  schedule: {
    monday: { enabled: true, startTime: "09:00", endTime: "17:00", internalField: "schedule-internal-value" },
  },
});

test("staff self-profile response allowlists safe fields and assigned-service details", async () => {
  const originalFindOne = Staff.findOne;
  const document = selfProfileDocument();
  Staff.findOne = (filter) => {
    assert.deepEqual(filter, { _id: "staff-id", salon: "salon-id", user: "user-id", status: "active" });
    return { populate: async (options) => {
      assert.deepEqual(options.match, { salon: "salon-id" });
      return document;
    } };
  };
  try {
    const response = responseRecorder();
    await controller.getMyStaffProfile({ userId: "user-id", staffProfile: { _id: "staff-id", salon: "salon-id" } }, response.res);
    const profile = response.result().body.staff;
    assert.equal(response.result().status, 200);
    assert.deepEqual(Object.keys(profile).sort(), [
      "_id", "name", "email", "phone", "position", "assignedServices", "permissions", "schedule", "status",
    ].sort());
    assert.deepEqual(profile.permissions, { inventoryManagement: false }, "legacy staff profiles fail closed");
    assert.equal(Object.hasOwn(profile, "salary"), false);
    assert.equal(Object.hasOwn(profile, "invitation"), false);
    assert.equal(Object.hasOwn(profile, "user"), false);
    assert.equal(Object.hasOwn(profile, "salon"), false);
    assert.equal(Object.hasOwn(profile, "passwordResetToken"), false);
    assert.equal(Object.hasOwn(profile, "__v"), false);
    assert.deepEqual(profile.assignedServices, [{
      _id: "service-id", name: "Haircut", category: "Hair", duration: 45, price: 1500,
    }]);
    assert.deepEqual(profile.schedule.monday, {
      isWorking: true,
      enabled: true,
      startTime: "09:00",
      endTime: "17:00",
      breaks: [],
    });
  } finally {
    Staff.findOne = originalFindOne;
  }
});

test("owner staff listing retains salary access while omitting the invitation token hash", async () => {
  const originalSalonFindOne = Salon.findOne;
  const originalStaffFind = Staff.find;
  const document = selfProfileDocument();
  Salon.findOne = async () => ({ _id: "salon-id" });
  Staff.find = () => ({
    populate() { return this; },
    sort: async () => [document],
  });
  try {
    const response = responseRecorder();
    await controller.getStaff({ userId: "owner-id" }, response.res);
    const ownerStaff = response.result().body.staff[0];
    assert.equal(response.result().status, 200);
    assert.equal(ownerStaff.salary, 90000);
    assert.deepEqual(ownerStaff.permissions, { inventoryManagement: false });
    assert.equal(Object.hasOwn(ownerStaff.invitation, "tokenHash"), false);
  } finally {
    Salon.findOne = originalSalonFindOne;
    Staff.find = originalStaffFind;
  }
});

test("a staff link that changes after authorization returns the session denial response", async (t) => {
  t.mock.method(Staff, "findOne", () => ({ populate: async () => null }));
  const log = t.mock.method(console, "warn", () => {});
  const response = responseRecorder();
  await controller.getMyStaffProfile({ userId: "user-id", staffProfile: { _id: "staff-id", salon: "salon-id" } }, response.res);
  assert.equal(response.result().status, 403);
  assert.equal(response.result().body.code, "STAFF_ACCESS_DENIED");
  assert.equal(log.mock.calls[0].arguments[1].code, "STAFF_PROFILE_LINK_CHANGED");
});
