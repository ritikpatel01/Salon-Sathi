const assert = require("node:assert/strict");
const test = require("node:test");
const User = require("../src/models/User");
const Staff = require("../src/models/Staff");
const InventoryNotification = require("../src/models/InventoryNotification");
const notifications = require("../src/services/inAppNotifications");

function fixture({ users = [], staff = [] } = {}) {
  const writes = [];
  const originals = { userFind: User.find, staffFind: Staff.find, staffFindOne: Staff.findOne, bulkWrite: InventoryNotification.bulkWrite };
  const query = (resolve) => ({ select() { return this; }, session() { return this; }, lean: async () => resolve() });
  User.find = (filter) => query(() => users.filter((user) => filter._id.$in.map(String).includes(String(user._id)) && user.isActive !== false));
  Staff.find = (filter) => query(() => staff.filter((item) => (
    String(item.salon) === String(filter.salon) && item.status === filter.status && item.user
    && (!filter["permissions.inventoryManagement"] || item.permissions?.inventoryManagement === true)
    && (!filter._id || filter._id.$in.map(String).includes(String(item._id)))
  )));
  Staff.findOne = (filter) => query(() => staff.find((item) => String(item._id) === String(filter._id)
    && String(item.salon) === String(filter.salon) && item.status === filter.status && item.user) || null);
  InventoryNotification.bulkWrite = async (ops, options) => { writes.push({ ops, options }); };
  return {
    writes,
    restore() { Object.assign(User, { find: originals.userFind }); Object.assign(Staff, { find: originals.staffFind, findOne: originals.staffFindOne }); Object.assign(InventoryNotification, { bulkWrite: originals.bulkWrite }); },
  };
}

test("notification delivery defaults optional categories on and respects per-user opt-outs", async () => {
  const f = fixture({ users: [
    { _id: "owner", isActive: true },
    { _id: "assigned", isActive: true, notificationPreferences: { appointments: true } },
    { _id: "unrelated", isActive: true, notificationPreferences: { appointments: false } },
  ] });
  try {
    await notifications.deliver({ salon: "salon-a", recipients: ["owner", "assigned", "unrelated"], category: "appointments", type: "APPOINTMENT_BOOKING", entityType: "Appointment", entity: "appointment-a", title: "Booking", message: "Created", dedupeKey: "appointment:a:created" });
    const inserts = f.writes[0].ops.map(({ updateOne }) => updateOne.update.$setOnInsert);
    assert.deepEqual(inserts.map((entry) => String(entry.recipientUser)), ["owner", "assigned"]);
    assert.ok(inserts.every((entry) => String(entry.salon) === "salon-a"));
    assert.ok(inserts.every((entry) => !/password|token|jwt|secret/i.test(entry.dedupeKey)));
    assert.equal(f.writes[0].options.ordered, true);
  } finally { f.restore(); }
});

test("appointment notifications resolve only linked active staff in the same salon", async () => {
  const f = fixture({
    users: [{ _id: "owner", isActive: true }, { _id: "assigned", isActive: true }],
    staff: [
      { _id: "staff-a", salon: "salon-a", status: "active", user: "assigned" },
      { _id: "staff-b", salon: "salon-b", status: "active", user: "foreign" },
      { _id: "staff-c", salon: "salon-a", status: "inactive", user: "inactive" },
    ],
  });
  try {
    await notifications.deliverAppointment({ salon: "salon-a", ownerId: "owner", staffId: "staff-a", appointment: "appointment-a", type: "APPOINTMENT_CONFIRMED", title: "Confirmed", message: "Confirmed", dedupeKey: "appointment:a:confirmed" });
    const recipients = f.writes[0].ops.map(({ updateOne }) => String(updateOne.update.$setOnInsert.recipientUser));
    assert.deepEqual(recipients, ["owner", "assigned"]);
  } finally { f.restore(); }
});

test("appointment status notifications can include the customer in-app", async () => {
  const f = fixture({ users: [
    { _id: "owner", isActive: true }, { _id: "customer", isActive: true },
    { _id: "opted-out-customer", isActive: true, notificationPreferences: { appointments: false } },
  ] });
  try {
    await notifications.deliverAppointment({
      salon: "salon-a", ownerId: "owner", customerId: "customer", appointment: "appointment-a",
      type: "APPOINTMENT_CONFIRMED", title: "Appointment confirmed", message: "Confirmed", dedupeKey: "appointment:a:confirmed",
    });
    const recipients = f.writes[0].ops.map(({ updateOne }) => String(updateOne.update.$setOnInsert.recipientUser));
    assert.deepEqual(recipients, ["owner", "customer"]);
    assert.ok(f.writes[0].ops.every(({ updateOne }) => updateOne.update.$setOnInsert.category === "appointments"));
  } finally { f.restore(); }
});

test("low-stock alert targets the salon owner and only explicitly authorized staff in that salon", async () => {
  const f = fixture({ users: [
    { _id: "owner", isActive: true }, { _id: "permitted", isActive: true },
    { _id: "unrelated", isActive: true }, { _id: "legacy", isActive: true }, { _id: "foreign", isActive: true },
    { _id: "inactive-profile", isActive: true }, { _id: "inactive-user", isActive: false },
  ], staff: [
    { _id: "staff-a", salon: "salon-a", status: "active", user: "permitted", permissions: { inventoryManagement: true } },
    { _id: "staff-b", salon: "salon-a", status: "active", user: "unrelated", permissions: { inventoryManagement: false } },
    { _id: "staff-c", salon: "salon-a", status: "active", user: "legacy" },
    { _id: "staff-d", salon: "salon-b", status: "active", user: "foreign", permissions: { inventoryManagement: true } },
    { _id: "staff-e", salon: "salon-a", status: "inactive", user: "inactive-profile", permissions: { inventoryManagement: true } },
    { _id: "staff-f", salon: "salon-a", status: "active", user: "inactive-user", permissions: { inventoryManagement: true } },
    { _id: "staff-g", salon: "salon-a", status: "active", user: null, permissions: { inventoryManagement: true } },
    { _id: "staff-h", salon: "salon-a", status: "active", user: "permitted", permissions: { inventoryManagement: true } },
  ] });
  try {
    await notifications.deliverLowStock({ salon: "salon-a", ownerId: "owner", product: { _id: "product-a", name: "Shampoo", quantityOnHand: 0 }, transactionId: "txn-a" });
    const inserts = f.writes[0].ops.map(({ updateOne }) => updateOne.update.$setOnInsert);
    assert.deepEqual(inserts.map((entry) => String(entry.recipientUser)), ["owner", "permitted"]);
    assert.ok(inserts.every((entry) => entry.type === "LOW_STOCK" && entry.entityType === "InventoryProduct"));
    assert.ok(inserts.every((entry) => String(entry.salon) === "salon-a"));
    assert.deepEqual(f.writes[0].ops.map(({ updateOne }) => updateOne.filter), [
      { salon: "salon-a", recipientUser: "owner", dedupeKey: "low-stock:txn-a:owner" },
      { salon: "salon-a", recipientUser: "permitted", dedupeKey: "low-stock:txn-a:permitted" },
    ]);
    for (const { updateOne } of f.writes[0].ops) {
      assert.equal(updateOne.upsert, true);
      assert.deepEqual(Object.keys(updateOne.update), ["$setOnInsert"]);
    }
  } finally { f.restore(); }
});

test("appointment notifications remain owner plus assigned staff only", async () => {
  const f = fixture({ users: [
    { _id: "owner", isActive: true }, { _id: "assigned", isActive: true }, { _id: "inventory-only", isActive: true },
  ], staff: [
    { _id: "assigned-profile", salon: "salon-a", status: "active", user: "assigned" },
    { _id: "other-profile", salon: "salon-a", status: "active", user: "inventory-only", permissions: { inventoryManagement: true } },
  ] });
  try {
    await notifications.deliverAppointment({ salon: "salon-a", ownerId: "owner", staffId: "assigned-profile", appointment: "appt-a", type: "APPOINTMENT_BOOKING", title: "Booking", message: "Created", dedupeKey: "appt-a:created" });
    const recipients = f.writes[0].ops.map(({ updateOne }) => String(updateOne.update.$setOnInsert.recipientUser));
    assert.deepEqual(recipients, ["owner", "assigned"]);
  } finally { f.restore(); }
});

test("automatic low-stock alerts trigger on threshold entry and a later out-of-stock transition", () => {
  assert.equal(notifications.shouldNotifyLowStock(5, 3, 3), true);
  assert.equal(notifications.shouldNotifyLowStock(2, 0, 3), true);
  assert.equal(notifications.shouldNotifyLowStock(2, 1, 3), false);
  assert.equal(notifications.shouldNotifyLowStock(1, 4, 3), false);
});

test("security notifications remain enabled even if a legacy or malformed preference says otherwise", () => {
  assert.equal(notifications.enabledByDefault({ notificationPreferences: { security: false } }, "security"), true);
});
