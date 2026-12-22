const assert = require("node:assert/strict");
const test = require("node:test");
const mongoose = require("mongoose");
const InventoryProduct = require("../src/models/InventoryProduct");
const InventoryTransaction = require("../src/models/InventoryTransaction");
const StockRequest = require("../src/models/StockRequest");
const StockReport = require("../src/models/StockReport");
const InventoryNotification = require("../src/models/InventoryNotification");
const User = require("../src/models/User");
const InventoryWorkflowEvent = require("../src/models/InventoryWorkflowEvent");
const {
  createStockRequestSchema, decideStockRequestSchema, receiveStockSchema,
  createStockReportSchema, updateStockReportSchema,
} = require("../src/validations/stockWorkflowValidation");

const oid = () => new mongoose.Types.ObjectId();
const response = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });
const mockNotificationDelivery = (t) => {
  const delivered = [];
  t.mock.method(User, "find", (filter) => ({
    select() { return this; }, session() { return this; },
    lean: async () => filter._id.$in.map((_id) => ({ _id, isActive: true, notificationPreferences: {} })),
  }));
  t.mock.method(InventoryNotification, "bulkWrite", async (ops) => { delivered.push(...ops); });
  return delivered;
};

test("workflow schemas enforce integer quantities, valid transitions and server-owned identities", () => {
  const productId = String(oid());
  assert.equal(createStockRequestSchema.safeParse({ productId, quantity: 4, reason: "Back bar supplies", idempotencyKey: "request-key-001" }).success, true);
  assert.equal(createStockRequestSchema.safeParse({ productId, quantity: 1.5, reason: "Need", idempotencyKey: "request-key-001" }).success, false);
  assert.equal(createStockRequestSchema.safeParse({ productId, quantity: 1, reason: "Need", idempotencyKey: "request-key-001", salonId: String(oid()), staffId: String(oid()) }).success, false);
  assert.equal(decideStockRequestSchema.safeParse({ decision: "APPROVE", approvedQuantity: 2, revision: 0 }).success, true);
  assert.equal(decideStockRequestSchema.safeParse({ decision: "APPROVE", revision: 0 }).success, false);
  assert.equal(decideStockRequestSchema.safeParse({ decision: "REJECT", approvedQuantity: 2, revision: 0 }).success, false);
  assert.equal(decideStockRequestSchema.safeParse({ decision: "REJECT", note: "   ", revision: 0 }).success, false);
  assert.equal(decideStockRequestSchema.safeParse({ decision: "REJECT", note: "Already ordered", revision: 0 }).success, true);
  assert.equal(receiveStockSchema.safeParse({ quantity: 0, idempotencyKey: "receipt-key-01", revision: 0 }).success, false);
  assert.equal(createStockReportSchema.safeParse({ productId, idempotencyKey: "report-key-001", salonId: String(oid()) }).success, false);
  assert.equal(updateStockReportSchema.safeParse({ action: "REOPEN", revision: 0 }).success, false);
});

test("workflow models require salon-linked actors, safe quantities and unique idempotency indexes", async () => {
  const salon = oid(); const staff = oid(); const product = oid(); const user = oid();
  await new StockRequest({ salon, staff, product, requestedQuantity: 2, reason: "Need stock", idempotencyKey: "request-key-001" }).validate();
  await assert.rejects(new StockRequest({ salon, staff, product, requestedQuantity: 1.5, reason: "Need stock", idempotencyKey: "request-key-002" }).validate());
  await new StockReport({ salon, staff, product, reportType: "OUT_OF_STOCK", observedQuantity: 0, thresholdAtReport: 2, idempotencyKey: "report-key-001" }).validate();
  await assert.rejects(new StockReport({ salon, staff, product, reportType: "OUT_OF_STOCK", observedQuantity: -1, thresholdAtReport: 2, idempotencyKey: "report-key-002" }).validate());
  await new InventoryNotification({ salon, recipientUser: user, type: "STOCK_REQUEST", entityType: "StockRequest", entity: oid(), title: "Request", message: "Update", dedupeKey: "dedupe-1" }).validate();
  await new InventoryWorkflowEvent({ salon, entityType: "StockRequest", entity: oid(), action: "SUBMITTED", actorUser: user, toStatus: "PENDING", eventKey: "event-1" }).validate();

  assert.ok(StockRequest.schema.indexes().some(([keys, options]) => keys.salon === 1 && keys.staff === 1 && keys.idempotencyKey === 1 && options.unique));
  assert.ok(StockReport.schema.indexes().some(([keys, options]) => keys.salon === 1 && keys.staff === 1 && keys.idempotencyKey === 1 && options.unique));
  assert.ok(InventoryNotification.schema.indexes().some(([keys, options]) => keys.salon === 1 && keys.recipientUser === 1 && keys.dedupeKey === 1 && options.unique));
  assert.ok(InventoryWorkflowEvent.schema.indexes().some(([keys, options]) => keys.salon === 1 && keys.entityType === 1 && keys.entity === 1 && keys.eventKey === 1 && options.unique));
  assert.ok(InventoryTransaction.schema.path("stockRequest"));
  assert.ok(InventoryProduct.schema.path("salon"));
});

test("the Mongoose save hook allows a new workflow audit event and rejects a rewrite", async () => {
  const event = new InventoryWorkflowEvent();
  const runSaveHook = () => InventoryWorkflowEvent.schema.s.hooks.execPre("save", event, [{}]);
  await assert.doesNotReject(runSaveHook);
  event.isNew = false;
  await assert.rejects(runSaveHook, /append-only/);
});

test("staff product API scopes to linked salon and returns only safe product fields", async () => {
  const controller = require("../src/controllers/stockWorkflowController");
  const originals = { find: InventoryProduct.find, count: InventoryProduct.countDocuments, distinct: InventoryProduct.distinct };
  const salon = oid();
  let filterSeen;
  const product = { _id: oid(), name: "Shampoo", sku: "S-1", category: "Hair", brand: "Brand", unit: "bottle", quantityOnHand: 2, lowStockThreshold: 3, isActive: true, costPriceCents: 100, sellingPriceCents: 250, supplier: oid() };
  InventoryProduct.find = (filter) => { filterSeen = filter; return { select() { return this; }, sort() { return this; }, skip() { return this; }, limit() { return this; }, lean: async () => [product] }; };
  InventoryProduct.countDocuments = async () => 1;
  InventoryProduct.distinct = async () => ["Hair"];
  try {
    const res = response();
    await controller.listStaffProducts({ staffProfile: { _id: oid(), salon }, query: { page: 1, limit: 20 } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(String(filterSeen.salon), String(salon));
    assert.equal(filterSeen.isActive, true);
    assert.equal("costPriceCents" in res.body.products[0], false);
    assert.equal("sellingPriceCents" in res.body.products[0], false);
    assert.equal("supplier" in res.body.products[0], false);
    assert.equal(res.body.products[0].stockStatus, "LOW_STOCK");
  } finally {
    InventoryProduct.find = originals.find;
    InventoryProduct.countDocuments = originals.count;
    InventoryProduct.distinct = originals.distinct;
  }
});

test("staff stock request creates a salon-linked record and replays the same idempotency key", async (t) => {
  const delivered = mockNotificationDelivery(t);
  const controller = require("../src/controllers/stockWorkflowController");
  const Salon = require("../src/models/Salon"); const Staff = require("../src/models/Staff"); const User = require("../src/models/User");
  const RevokedSession = require("../src/models/RevokedSession");
  t.mock.method(RevokedSession, "findOne", () => ({ lean: async () => null }));
  t.mock.method(User, "updateOne", async (filter) => {
    assert.equal(filter.sessionVersion, 6);
    return { matchedCount: 1 };
  });
  const originals = { salon: Salon.findById, staff: Staff.findOneAndUpdate, user: User.findById, product: InventoryProduct.findOne, requestFind: StockRequest.findOne, requestCreate: StockRequest.create, event: InventoryWorkflowEvent.create, notification: InventoryNotification.updateOne, startSession: mongoose.startSession };
  const salon = oid(); const staffId = oid(); const ownerId = oid(); const productId = oid(); const userId = oid();
  const saved = { _id: oid(), salon, staff: staffId, product: productId, requestedQuantity: 4, reason: "Back bar", idempotencyKey: "request-key-001", status: "PENDING" };
  let existing = null; let creates = 0; let event; let notificationFilter;
  StockRequest.findOne = () => ({ lean: async () => existing });
  InventoryProduct.findOne = () => ({ session() { return this; }, select: async () => ({ _id: productId, name: "Shampoo" }) });
  Staff.findOneAndUpdate = async (filter, update, options) => {
    assert.equal(filter.user, userId);
    assert.equal(filter.salon, salon);
    assert.equal(filter.status, "active");
    assert.equal(update.$inc.__v, 1);
    assert.ok(options.session);
    return { _id: staffId };
  };
  StockRequest.create = async () => { creates += 1; existing = saved; return [saved]; };
  InventoryWorkflowEvent.create = async (docs) => { event = docs[0]; return docs; };
  Salon.findById = () => ({ session() { return this; }, select: async () => ({ owner: ownerId }) });
  User.findById = () => ({ session() { return this; }, select: async () => ({ _id: ownerId }) });
  InventoryNotification.updateOne = async (filter) => { notificationFilter = filter; };
  mongoose.startSession = async () => ({ withTransaction: async (callback) => callback(), endSession: async () => {} });
  const req = { userId, authUser: { role: "staff", sessionVersion: 6 }, cookies: { token: "fixture" }, staffProfile: { _id: staffId, salon }, body: { productId: String(productId), quantity: 4, reason: "Back bar", idempotencyKey: "request-key-001" } };
  try {
    const created = response();
    await controller.createStaffStockRequest(req, created);
    assert.equal(created.statusCode, 201);
    assert.equal(String(existing.salon), String(salon));
    assert.equal(String(existing.staff), String(staffId));
    assert.equal(event.action, "SUBMITTED");
    assert.equal(String(delivered[0].updateOne.update.$setOnInsert.recipientUser), String(ownerId));

    const replay = response();
    await controller.createStaffStockRequest(req, replay);
    assert.equal(replay.body.alreadyApplied, true);
    assert.equal(creates, 1);

    const conflict = response();
    await controller.createStaffStockRequest({ ...req, body: { ...req.body, quantity: 5 } }, conflict);
    assert.equal(conflict.statusCode, 409);
  } finally {
    Salon.findById = originals.salon; Staff.findOneAndUpdate = originals.staff; User.findById = originals.user;
    InventoryProduct.findOne = originals.product; StockRequest.findOne = originals.requestFind;
    StockRequest.create = originals.requestCreate; InventoryWorkflowEvent.create = originals.event;
    InventoryNotification.updateOne = originals.notification; mongoose.startSession = originals.startSession;
  }
});

test("staff low-stock report persists the observed quantity and creates audit and owner notification", async (t) => {
  const delivered = mockNotificationDelivery(t);
  const controller = require("../src/controllers/stockWorkflowController");
  const Salon = require("../src/models/Salon");
  const Staff = require("../src/models/Staff");
  const User = require("../src/models/User");
  const RevokedSession = require("../src/models/RevokedSession");
  t.mock.method(RevokedSession, "findOne", () => ({ lean: async () => null }));
  t.mock.method(User, "updateOne", async (filter) => {
    assert.equal(filter.sessionVersion, 6);
    return { matchedCount: 1 };
  });
  const originals = { salon: Salon.findById, staff: Staff.findOneAndUpdate, user: User.findById, product: InventoryProduct.findOne, reportFind: StockReport.findOne, reportCreate: StockReport.create, eventCreate: InventoryWorkflowEvent.create, notificationUpdate: InventoryNotification.updateOne, startSession: mongoose.startSession };
  const salon = oid(); const staffId = oid(); const owner = oid(); const productId = oid(); const userId = oid();
  let savedReport; let savedEvent; let notification; let currentQuantity = 0;
  Staff.findOneAndUpdate = async (filter, update, options) => {
    assert.equal(filter.user, userId);
    assert.equal(filter.salon, salon);
    assert.equal(filter.status, "active");
    assert.equal(update.$inc.__v, 1);
    assert.ok(options.session);
    return { _id: staffId };
  };
  StockReport.findOne = () => ({ lean: async () => null });
  InventoryProduct.findOne = () => ({ session() { return this; }, select: async () => ({ _id: productId, quantityOnHand: currentQuantity, lowStockThreshold: 3, name: "Color" }) });
  StockReport.create = async (docs) => { savedReport = { _id: oid(), ...docs[0] }; return [savedReport]; };
  InventoryWorkflowEvent.create = async (docs) => { savedEvent = docs[0]; return [savedEvent]; };
  Salon.findById = () => ({ session() { return this; }, select: async () => ({ owner }) });
  InventoryNotification.updateOne = async (filter, update) => { notification = { filter, update }; };
  mongoose.startSession = async () => ({ withTransaction: async (callback) => callback(), endSession: async () => {} });
  try {
    const res = response();
    await controller.createStaffStockReport({ userId, authUser: { role: "staff", sessionVersion: 6 }, cookies: { token: "fixture" }, staffProfile: { _id: staffId, salon }, body: { productId: String(productId), note: "Empty shelf", idempotencyKey: "report-stock-001" } }, res);
    assert.equal(res.statusCode, 201);
    assert.equal(savedReport.reportType, "OUT_OF_STOCK");
    assert.equal(savedReport.observedQuantity, 0);
    assert.equal(savedReport.thresholdAtReport, 3);
    assert.ok(savedReport.reportedAt instanceof Date);
    assert.equal(savedEvent.actorStaff, staffId);
    assert.equal(String(delivered[0].updateOne.update.$setOnInsert.recipientUser), String(owner));

    currentQuantity = 2;
    const lowResponse = response();
    await controller.createStaffStockReport({ userId, authUser: { role: "staff", sessionVersion: 6 }, cookies: { token: "fixture" }, staffProfile: { _id: staffId, salon }, body: { productId: String(productId), note: "Running low", idempotencyKey: "report-stock-002" } }, lowResponse);
    assert.equal(lowResponse.statusCode, 201);
    assert.equal(savedReport.reportType, "LOW_STOCK");
    assert.equal(savedReport.observedQuantity, 2);
    assert.ok(savedReport.reportedAt instanceof Date);
  } finally {
    Salon.findById = originals.salon; Staff.findOneAndUpdate = originals.staff; User.findById = originals.user;
    InventoryProduct.findOne = originals.product; StockReport.findOne = originals.reportFind;
    StockReport.create = originals.reportCreate; InventoryWorkflowEvent.create = originals.eventCreate;
    InventoryNotification.updateOne = originals.notificationUpdate; mongoose.startSession = originals.startSession;
  }
});

test("owner can partially approve or reject requests without changing on-hand stock", async (t) => {
  mockNotificationDelivery(t);
  const controller = require("../src/controllers/stockWorkflowController");
  const Salon = require("../src/models/Salon"); const Staff = require("../src/models/Staff");
  const originals = { salon: Salon.findOne, staff: Staff.findOne, requestFind: StockRequest.findOne, requestUpdate: StockRequest.findOneAndUpdate, productFind: InventoryProduct.findOne, productUpdate: InventoryProduct.findOneAndUpdate, event: InventoryWorkflowEvent.create, notification: InventoryNotification.updateOne, startSession: mongoose.startSession };
  const salonId = oid(); const ownerId = oid(); const staffId = oid(); const requestId = oid(); const userId = oid();
  let request = { _id: requestId, salon: salonId, staff: staffId, product: oid(), requestedQuantity: 8, approvedQuantity: 0, receivedQuantity: 0, status: "PENDING", revision: 0 };
  let productQuantityWrites = 0; const events = [];
  Salon.findOne = () => ({ select() { return this; }, lean: async () => ({ _id: salonId, owner: ownerId }) });
  StockRequest.findOne = () => ({ session: async () => request });
  StockRequest.findOneAndUpdate = async (filter, update) => { assert.equal(filter.revision, request.revision); request = { ...request, ...update.$set, revision: request.revision + update.$inc.revision }; return { ...request }; };
  InventoryProduct.findOne = () => ({ session() { return this; }, select: async () => ({ _id: request.product }) });
  InventoryProduct.findOneAndUpdate = async () => { productQuantityWrites += 1; };
  Staff.findOne = () => ({ session() { return this; }, select: async () => ({ user: userId }) });
  InventoryWorkflowEvent.create = async (docs) => { events.push(docs[0]); return docs; };
  InventoryNotification.updateOne = async () => {};
  mongoose.startSession = async () => ({ withTransaction: async (callback) => callback(), endSession: async () => {} });
  try {
    const partialResponse = response();
    await controller.decideStockRequest({ userId: ownerId, params: { id: String(requestId) }, body: { decision: "APPROVE", approvedQuantity: 5, note: "Partial approval", revision: 0 } }, partialResponse);
    assert.equal(partialResponse.statusCode, 200);
    assert.equal(partialResponse.body.request.status, "PARTIALLY_APPROVED");
    assert.equal(partialResponse.body.request.approvedQuantity, 5);
    assert.equal(productQuantityWrites, 0, "approval must not change on-hand stock");

    request = { ...request, status: "PENDING", approvedQuantity: 0, revision: 1 };
    const rejectResponse = response();
    await controller.decideStockRequest({ userId: ownerId, params: { id: String(requestId) }, body: { decision: "REJECT", note: "Not required", revision: 1 } }, rejectResponse);
    assert.equal(rejectResponse.statusCode, 200);
    assert.equal(rejectResponse.body.request.status, "REJECTED");
    assert.equal(productQuantityWrites, 0);
    assert.equal(events.length, 2);
  } finally {
    Salon.findOne = originals.salon; Staff.findOne = originals.staff; StockRequest.findOne = originals.requestFind;
    StockRequest.findOneAndUpdate = originals.requestUpdate; InventoryProduct.findOne = originals.productFind;
    InventoryProduct.findOneAndUpdate = originals.productUpdate; InventoryWorkflowEvent.create = originals.event;
    InventoryNotification.updateOne = originals.notification; mongoose.startSession = originals.startSession;
  }
});

test("partial receipts update stock and ledger together, enforce approved total, and replay idempotently", async (t) => {
  mockNotificationDelivery(t);
  const controller = require("../src/controllers/stockWorkflowController");
  const Salon = require("../src/models/Salon"); const Staff = require("../src/models/Staff");
  const originals = { salon: Salon.findOne, staff: Staff.findOne, requestFind: StockRequest.findOne, requestUpdate: StockRequest.findOneAndUpdate, productFind: InventoryProduct.findOne, productUpdate: InventoryProduct.findOneAndUpdate, txFind: InventoryTransaction.findOne, txCreate: InventoryTransaction.create, event: InventoryWorkflowEvent.create, notification: InventoryNotification.updateOne, startSession: mongoose.startSession };
  const salonId = oid(); const ownerId = oid(); const staffId = oid(); const requestId = oid(); const productId = oid(); const staffUser = oid();
  let request = { _id: requestId, salon: salonId, staff: staffId, product: productId, requestedQuantity: 8, approvedQuantity: 5, receivedQuantity: 0, status: "PARTIALLY_APPROVED", revision: 0 };
  const product = { _id: productId, quantityOnHand: 10, isActive: true };
  const ledger = []; const events = [];
  Salon.findOne = () => ({ select() { return this; }, lean: async () => ({ _id: salonId, owner: ownerId }) });
  InventoryTransaction.findOne = (filter) => ({ session() { return this; }, lean: async () => ledger.find((entry) => entry.idempotencyKey === filter.idempotencyKey) || null });
  StockRequest.findOne = () => ({ session() { return this; }, lean: async () => ({ ...request }), then(resolve, reject) { return Promise.resolve(request).then(resolve, reject); } });
  StockRequest.findOneAndUpdate = async (filter, update) => {
    if (filter.revision !== request.revision || filter.receivedQuantity !== request.receivedQuantity) return null;
    request = { ...request, ...update.$set, revision: request.revision + update.$inc.revision };
    return { ...request };
  };
  InventoryProduct.findOne = () => ({ session() { return this; }, lean: async () => ({ ...product }), then(resolve, reject) { return Promise.resolve(product).then(resolve, reject); } });
  InventoryProduct.findOneAndUpdate = async (filter, update) => {
    if (filter.quantityOnHand !== product.quantityOnHand) return null;
    product.quantityOnHand += update.$inc.quantityOnHand;
    return { ...product };
  };
  InventoryTransaction.create = async (docs) => { const created = { _id: oid(), ...docs[0] }; ledger.push(created); return [created]; };
  Staff.findOne = () => ({ session() { return this; }, select: async () => ({ user: staffUser }) });
  InventoryWorkflowEvent.create = async (docs) => { events.push(docs[0]); return docs; };
  InventoryNotification.updateOne = async () => {};
  mongoose.startSession = async () => ({ withTransaction: async (callback) => callback(), endSession: async () => {} });
  try {
    const first = response();
    await controller.receiveStockRequest({ userId: ownerId, params: { id: String(requestId) }, body: { quantity: 2, reason: "Delivery", notes: "Received", reference: "PO-7", supplier: null, idempotencyKey: "receipt-key-001", revision: 0 } }, first);
    assert.equal(first.statusCode, 201);
    assert.equal(first.body.request.status, "PARTIALLY_FULFILLED");
    assert.equal(first.body.request.receivedQuantity, 2);
    assert.equal(first.body.transaction.stockRequest.toString(), String(requestId));

    const replay = response();
    await controller.receiveStockRequest({ userId: ownerId, params: { id: String(requestId) }, body: { quantity: 2, reason: "Delivery", notes: "Received", reference: "PO-7", supplier: null, idempotencyKey: "receipt-key-001", revision: 0 } }, replay);
    assert.equal(replay.statusCode, 200);
    assert.equal(replay.body.alreadyApplied, true);
    assert.equal(product.quantityOnHand, 12);
    assert.equal(ledger.length, 1);

    const excessive = response();
    await controller.receiveStockRequest({ userId: ownerId, params: { id: String(requestId) }, body: { quantity: 4, reason: "Delivery", notes: "Received", reference: "PO-7", supplier: null, idempotencyKey: "receipt-key-excess", revision: 1 } }, excessive);
    assert.equal(excessive.statusCode, 409);
    const stale = response();
    await controller.receiveStockRequest({ userId: ownerId, params: { id: String(requestId) }, body: { quantity: 1, reason: "Delivery", notes: "Received", reference: "PO-7", supplier: null, idempotencyKey: "receipt-key-stale", revision: 0 } }, stale);
    assert.equal(stale.statusCode, 409, "a concurrent stale revision cannot record a second receipt");
    assert.equal(product.quantityOnHand, 12);
    assert.equal(ledger.length, 1);

    const second = response();
    await controller.receiveStockRequest({ userId: ownerId, params: { id: String(requestId) }, body: { quantity: 3, reason: "Delivery", notes: "Received", reference: "PO-7", supplier: null, idempotencyKey: "receipt-key-002", revision: 1 } }, second);
    assert.equal(second.statusCode, 201);
    assert.equal(second.body.request.status, "FULFILLED");
    assert.equal(product.quantityOnHand, 15);
    assert.equal(ledger.length, 2);
    assert.equal(ledger.reduce((sum, row) => sum + row.quantity, 0), 5);

    const extra = response();
    await controller.receiveStockRequest({ userId: ownerId, params: { id: String(requestId) }, body: { quantity: 1, reason: "Delivery", notes: "Received", reference: "PO-7", supplier: null, idempotencyKey: "receipt-key-003", revision: 2 } }, extra);
    assert.equal(extra.statusCode, 409);
    assert.equal(product.quantityOnHand, 15);
    assert.equal(ledger.length, 2);
    assert.equal(events.length, 2);
  } finally {
    Salon.findOne = originals.salon; Staff.findOne = originals.staff; StockRequest.findOne = originals.requestFind;
    StockRequest.findOneAndUpdate = originals.requestUpdate; InventoryProduct.findOne = originals.productFind;
    InventoryProduct.findOneAndUpdate = originals.productUpdate; InventoryTransaction.findOne = originals.txFind;
    InventoryTransaction.create = originals.txCreate; InventoryWorkflowEvent.create = originals.event;
    InventoryNotification.updateOne = originals.notification; mongoose.startSession = originals.startSession;
  }
});

test("staff workflow routes require the linked active staff middleware", () => {
  const router = require("../src/routes/staffRoutes");
  const protectedPaths = ["/me/inventory/products", "/me/stock-requests", "/me/stock-requests/:id", "/me/stock-requests/:id/cancel", "/me/stock-reports", "/me/stock-reports/:id", "/me/notifications", "/me/notifications/:id/read"];
  for (const path of protectedPaths) {
    const layer = router.stack.find((entry) => entry.route?.path === path);
    assert.ok(layer, `Expected route ${path}`);
    assert.ok(layer.route.stack.some((routeHandler) => routeHandler.name === "requireLinkedStaff"), `${path} must require a linked active staff profile`);
  }
});

test("owner stock request listing derives and applies salon scope from the authenticated owner", async () => {
  const controller = require("../src/controllers/stockWorkflowController");
  const Salon = require("../src/models/Salon");
  const originals = { salon: Salon.findOne, find: StockRequest.find, count: StockRequest.countDocuments };
  const salonId = oid(); const ownerId = oid(); let ownerFilter; let requestFilter;
  Salon.findOne = (filter) => { ownerFilter = filter; return { select() { return this; }, lean: async () => ({ _id: salonId }) }; };
  StockRequest.find = (filter) => {
    requestFilter = filter;
    return { sort() { return this; }, skip() { return this; }, limit() { return this; }, populate() { return this; }, lean: async () => [] };
  };
  StockRequest.countDocuments = async () => 0;
  try {
    const res = response();
    await controller.ownerRequestList({ userId: ownerId, query: { page: 1, limit: 20 } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(String(ownerFilter.owner), String(ownerId));
    assert.equal(String(requestFilter.salon), String(salonId));
  } finally { Salon.findOne = originals.salon; StockRequest.find = originals.find; StockRequest.countDocuments = originals.count; }
});

test("notification reads and acknowledgements are scoped to both recipient and salon", async () => {
  const controller = require("../src/controllers/stockWorkflowController");
  const Salon = require("../src/models/Salon");
  const originals = { salon: Salon.findOne, find: InventoryNotification.find, count: InventoryNotification.countDocuments, update: InventoryNotification.findOneAndUpdate };
  const salonId = oid(); const ownerId = oid(); const notificationId = oid(); let readFilter; let updateFilter;
  Salon.findOne = () => ({ select() { return this; }, lean: async () => ({ _id: salonId }) });
  InventoryNotification.find = (filter) => { readFilter = filter; return { sort() { return this; }, skip() { return this; }, limit() { return this; }, lean: async () => [] }; };
  InventoryNotification.countDocuments = async () => 0;
  InventoryNotification.findOneAndUpdate = async (filter) => { updateFilter = filter; return { _id: notificationId }; };
  try {
    const listRes = response();
    await controller.ownerNotifications({ userId: ownerId, query: { unreadOnly: "true", page: 1, limit: 20 } }, listRes);
    assert.equal(String(readFilter.salon), String(salonId));
    assert.equal(String(readFilter.recipientUser), String(ownerId));
    assert.equal(readFilter.readAt, null);

    const readRes = response();
    await controller.markOwnerNotificationRead({ userId: ownerId, params: { id: String(notificationId) } }, readRes);
    assert.equal(String(updateFilter.salon), String(salonId));
    assert.equal(String(updateFilter.recipientUser), String(ownerId));
  } finally {
    Salon.findOne = originals.salon; InventoryNotification.find = originals.find;
    InventoryNotification.countDocuments = originals.count; InventoryNotification.findOneAndUpdate = originals.update;
  }
});

test("staff without inventory permission can list and acknowledge their own appointment alerts only", async (t) => {
  const { staffNotifications, markStaffNotificationRead } = require("../src/controllers/stockWorkflowController");
  const Staff = require("../src/models/Staff");
  const RevokedSession = require("../src/models/RevokedSession");
  const { authCookieName } = require("../src/config/sessionCookies");
  const salon = oid(), recipientUser = oid(), staffId = oid();
  const appointment = { _id: oid(), salon, recipientUser, category: "appointments", readAt: null };
  const lowStock = { ...appointment, _id: oid(), category: "inventory", type: "LOW_STOCK" };
  const stored = [appointment, lowStock, { ...appointment, salon: oid() }, { ...appointment, recipientUser: oid() }];
  const matching = (filter) => stored.filter((entry) => Object.entries(filter).every(([key, value]) => entry[key] === value));
  t.mock.method(InventoryNotification, "find", (filter) => ({
    sort() { return this; }, skip() { return this; }, limit() { return this; }, lean: async () => matching(filter),
  }));
  t.mock.method(InventoryNotification, "countDocuments", async (filter) => matching(filter).length);
  t.mock.method(InventoryNotification, "findOneAndUpdate", async ({ _id, ...filter }, { $set }) => {
    const entry = matching(filter).find((item) => String(item._id) === _id);
    return entry && Object.assign(entry, $set);
  });
  t.mock.method(mongoose, "startSession", async () => ({ withTransaction: (run) => run(), endSession: async () => {} }));
  t.mock.method(User, "updateOne", async () => ({ matchedCount: 1 }));
  t.mock.method(RevokedSession, "findOne", () => ({ lean: async () => null }));
  let currentPermissions;
  t.mock.method(Staff, "findOneAndUpdate", async () => ({ permissions: currentPermissions }));

  const req = {
    userId: recipientUser,
    authUser: { role: "staff", sessionVersion: 0 },
    staffProfile: { _id: staffId, salon, email: "staff@example.test" },
    cookies: { [authCookieName()]: "offline-session-fixture" },
    query: { unreadOnly: "true", page: 1, limit: 20 },
  };
  const list = async () => {
    const res = response();
    await staffNotifications(req, res);
    assert.equal(res.statusCode, 200);
    return res.body;
  };
  const mark = async (item) => {
    const res = response();
    await markStaffNotificationRead({ ...req, params: { id: String(item._id) } }, res);
    return res.statusCode;
  };

  const initial = await list();
  assert.deepEqual(initial.notifications, [appointment]);
  assert.equal(initial.unreadCount, 1);
  assert.equal(initial.pagination.total, 1);
  assert.equal(await mark(lowStock), 404);
  assert.equal(await mark(appointment), 200);
  assert.equal((await list()).unreadCount, 0);

  req.staffProfile.permissions = { inventoryManagement: true };
  assert.deepEqual((await list()).notifications, [lowStock]);
  assert.equal(await mark(lowStock), 404, "the mark operation rechecks the current grant");
  currentPermissions = { inventoryManagement: true };
  assert.equal(await mark(lowStock), 200);
  assert.equal((await list()).unreadCount, 0);
});

test("the owner inventory notification route lists only that salon and recipient", async (t) => {
  const jwt = require("jsonwebtoken");
  const router = require("../src/routes/inventoryRoutes");
  const { authAudience, authCookieName } = require("../src/config/sessionCookies");
  const Salon = require("../src/models/Salon");
  const User = require("../src/models/User");
  const RevokedSession = require("../src/models/RevokedSession");
  const secret = "inventory-settings-offline-signing-fixture";
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; });
  const salon = String(oid()), otherSalon = String(oid()), owner = String(oid()), otherOwner = String(oid()), staff = String(oid());
  const notifications = [
    { _id: String(oid()), salon, recipientUser: owner, title: "New stock request", readAt: null },
    { _id: String(oid()), salon, recipientUser: owner, title: "Out-of-stock report", readAt: new Date("2030-01-04") },
    { _id: String(oid()), salon: otherSalon, recipientUser: owner, title: "Foreign tenant", readAt: null },
    { _id: String(oid()), salon, recipientUser: otherOwner, title: "Another recipient", readAt: null },
    { _id: String(oid()), salon: otherSalon, recipientUser: otherOwner, title: "Other owner's own alert", readAt: null },
  ];
  t.mock.method(User, "findById", (id) => ({ select: async () => ({ role: id === staff ? "staff" : "salonOwner", sessionVersion: 0, isActive: true }) }));
  t.mock.method(RevokedSession, "findOne", () => ({ lean: async () => null }));
  t.mock.method(Salon, "findOne", ({ owner: id }) => ({ select() { return this; }, lean: async () => id === owner ? { _id: salon } : { _id: otherSalon } }));
  const matching = (filter) => notifications.filter((item) => Object.entries(filter).every(([key, value]) => item[key] === value));
  const find = t.mock.method(InventoryNotification, "find", (filter) => ({
    sort() { return this; }, skip() { return this; }, limit() { return this; }, lean: async () => matching(filter),
  }));
  t.mock.method(InventoryNotification, "countDocuments", async (filter) => matching(filter).length);

  const request = (userId, query = {}, url = "/notifications") => new Promise((resolve, reject) => {
    const audience = authAudience();
    const cookies = userId ? { [authCookieName()]: jwt.sign({ userId, ...(audience && { aud: audience }) }, secret, { expiresIn: "5m" }) } : {};
    router({ method: "GET", url, query, headers: {}, cookies }, {
      code: 200, status(code) { this.code = code; return this; }, json(body) { resolve({ status: this.code, body }); },
    }, (error) => error ? reject(error) : resolve({ status: 404 }));
  });
  assert.equal((await request()).status, 401);
  assert.equal((await request(staff)).status, 403);
  assert.equal((await request(owner, { salon: otherSalon })).status, 400);
  assert.equal((await request(owner, {}, "/notification-preferences")).status, 404, "preference management lives under the authenticated account routes");
  assert.equal(find.mock.callCount(), 0);

  const own = await request(owner);
  assert.equal(own.status, 200);
  assert.deepEqual(own.body.notifications.map(({ title }) => title), ["New stock request", "Out-of-stock report"]);
  assert.equal(own.body.unreadCount, 1);
  assert.equal(own.body.pagination.total, 2);
  const unread = await request(owner, { unreadOnly: "true" });
  assert.deepEqual(unread.body.notifications.map(({ title }) => title), ["New stock request"]);
  const other = await request(otherOwner);
  assert.deepEqual(other.body.notifications.map(({ title }) => title), ["Other owner's own alert"]);
});

test("notifications with identical timestamps paginate by descending ID within the owner scope", async (t) => {
  const { ownerNotifications } = require("../src/controllers/stockWorkflowController");
  const Salon = require("../src/models/Salon");
  const salon = oid(), owner = oid();
  const tied = new Date("2030-01-04");
  const records = [1, 4, 2, 5, 3].map((id) => ({
    _id: id, salon, recipientUser: owner, readAt: null,
    createdAt: id === 4 ? new Date("2030-01-05") : id === 5 ? new Date("2030-01-03") : tied,
  }));
  records.push({ ...records[0], _id: 6, salon: oid() }, { ...records[0], _id: 7, recipientUser: oid() });
  t.mock.method(Salon, "findOne", () => ({ select() { return this; }, lean: async () => ({ _id: salon }) }));
  const matching = (filter) => records.filter((row) => Object.entries(filter).every(([key, value]) => row[key] === value));
  t.mock.method(InventoryNotification, "find", (filter) => {
    assert.deepEqual(filter, { salon, recipientUser: owner });
    let ordered, offset, limit;
    return {
      sort(order) {
        assert.deepEqual(Object.entries(order), [["createdAt", -1], ["_id", -1]]);
        ordered = matching(filter).sort((left, right) => right.createdAt - left.createdAt || right._id - left._id);
        return this;
      },
      skip(value) { offset = value; return this; }, limit(value) { limit = value; return this; },
      lean: async () => ordered.slice(offset, offset + limit),
    };
  });
  t.mock.method(InventoryNotification, "countDocuments", async (filter) => matching(filter).length);
  const getPage = async (page) => {
    const res = response();
    await ownerNotifications({ userId: owner, query: { page, limit: 2 } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.pagination.total, 5);
    assert.equal(res.body.unreadCount, 5);
    return res.body.notifications.map(({ _id }) => _id);
  };
  assert.deepEqual(await getPage(1), [4, 3]);
  assert.deepEqual(await getPage(2), [2, 1]);
  assert.deepEqual(await getPage(3), [5]);
  assert.deepEqual(await getPage(2), [2, 1]);
});

