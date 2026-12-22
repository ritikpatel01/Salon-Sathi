const assert = require("node:assert/strict");
const test = require("node:test");
const InventoryNotification = require("../src/models/InventoryNotification");
const controller = require("../src/controllers/stockWorkflowController");

const responseRecorder = () => {
  let status = 200;
  let body;
  return { res: { status(code) { status = code; return this; }, json(value) { body = value; return this; } }, get: () => ({ status, body }) };
};

test("customer notification listing is restricted to the authenticated recipient and appointment category", async (t) => {
  const originalFind = InventoryNotification.find;
  const originalCount = InventoryNotification.countDocuments;
  const filters = [];
  t.after(() => { InventoryNotification.find = originalFind; InventoryNotification.countDocuments = originalCount; });
  InventoryNotification.find = (filter) => {
    filters.push(filter);
    return { sort() { return this; }, skip() { return this; }, limit() { return this; }, lean: async () => [] };
  };
  InventoryNotification.countDocuments = async (filter) => { filters.push(filter); return 0; };
  const response = responseRecorder();
  await controller.customerNotifications({ userId: "customer-a", query: { unreadOnly: "true", page: 1, limit: 20 } }, response.res);
  assert.equal(response.get().status, 200);
  assert.deepEqual(filters[0], { recipientUser: "customer-a", category: "appointments", readAt: null });
  assert.deepEqual(filters[1], filters[0]);
  assert.deepEqual(filters[2], { recipientUser: "customer-a", category: "appointments", readAt: null });
});

test("customer can mark only their own appointment notification as read", async (t) => {
  const original = InventoryNotification.findOneAndUpdate;
  t.after(() => { InventoryNotification.findOneAndUpdate = original; });
  let filter;
  InventoryNotification.findOneAndUpdate = async (query, update) => {
    filter = query;
    assert.ok(update.$set.readAt instanceof Date);
    return { _id: query._id, readAt: update.$set.readAt };
  };
  const response = responseRecorder();
  await controller.markCustomerNotificationRead({ userId: "customer-a", params: { id: "507f1f77bcf86cd799439011" } }, response.res);
  assert.equal(response.get().status, 200);
  assert.deepEqual(filter, { _id: "507f1f77bcf86cd799439011", recipientUser: "customer-a", category: "appointments" });
});
