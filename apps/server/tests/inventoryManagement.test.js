const assert = require("node:assert/strict");
const test = require("node:test");
const mongoose = require("mongoose");
const InventoryProduct = require("../src/models/InventoryProduct");
const InventoryTransaction = require("../src/models/InventoryTransaction");
const Supplier = require("../src/models/Supplier");
const { productCreateSchema, productUpdateSchema, stockMovementSchema, supplierCreateSchema, reportQuerySchema, inventorySummaryRange } = require("../src/validations/inventoryValidation");

const validProduct = (extra = {}) => ({
  name: "Shampoo", category: "Hair care", unit: "bottle", costPrice: 120.5, sellingPrice: 180,
  lowStockThreshold: 3, ...extra,
});

test("inventory models validate salon ownership and safe integer stock values", async () => {
  const salon = new mongoose.Types.ObjectId();
  const product = new InventoryProduct({ salon, ...validProduct(), costPriceCents: 12050, sellingPriceCents: 18000, quantityOnHand: 0 });
  await product.validate();
  await assert.rejects(new InventoryProduct({ ...validProduct(), quantityOnHand: -1 }).validate());
  await assert.rejects(new InventoryProduct({ salon, ...validProduct(), quantityOnHand: 1.5 }).validate());
  await assert.rejects(new InventoryProduct({ salon, ...validProduct(), costPriceCents: 12.3 }).validate());
  await assert.rejects(new InventoryTransaction({ salon, product: new mongoose.Types.ObjectId(), type: "STOCK_OUT", quantity: 0, quantityBefore: 1, quantityAfter: 1, reason: "Sale", performedBy: new mongoose.Types.ObjectId(), idempotencyKey: "12345678" }).validate());
  await assert.rejects(new InventoryTransaction({ salon, product: new mongoose.Types.ObjectId(), type: "STOCK_IN", quantity: 2, quantityBefore: 1, quantityAfter: 4, reason: "Received", performedBy: new mongoose.Types.ObjectId(), idempotencyKey: "12345679" }).validate());
  await assert.rejects(new Supplier({ name: "No salon" }).validate());
});

test("inventory validation rejects direct stock edits and invalid movements", () => {
  assert.equal(productCreateSchema.safeParse(validProduct()).success, true);
  assert.equal(productCreateSchema.safeParse(validProduct({ quantityOnHand: 10 })).success, false);
  assert.equal(productUpdateSchema.safeParse({ quantityOnHand: 10 }).success, false);
  assert.equal(productCreateSchema.safeParse(validProduct({ costPrice: 1.239 })).success, false);
  assert.equal(productCreateSchema.safeParse(validProduct({ lowStockThreshold: -1 })).success, false);
  assert.equal(stockMovementSchema.safeParse({ productId: "bad", type: "STOCK_OUT", quantity: 1, reason: "sale", idempotencyKey: "abcdefgh" }).success, false);
  assert.equal(stockMovementSchema.safeParse({ productId: "507f1f77bcf86cd799439011", type: "ADJUSTMENT", quantity: 2, reason: "count", idempotencyKey: "abcdefgh" }).success, false);
  assert.equal(stockMovementSchema.safeParse({ productId: "507f1f77bcf86cd799439011", type: "STOCK_IN", quantity: 0, reason: "received", idempotencyKey: "abcdefgh" }).success, false);
  assert.equal(supplierCreateSchema.safeParse({ name: "Supplier", salon: "507f1f77bcf86cd799439011" }).success, false);
});

test("inventory schemas declare salon-scoped SKU and idempotency uniqueness", () => {
  assert.ok(InventoryProduct.schema.indexes().some(([keys, options]) => keys.salon === 1 && keys.sku === 1 && options.unique));
  assert.ok(InventoryTransaction.schema.indexes().some(([keys, options]) => keys.salon === 1 && keys.idempotencyKey === 1 && options.unique));
});

const response = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });

test("transaction list and detail resolve product metadata only within the authenticated salon", async (t) => {
  const { listTransactions, getTransaction } = require("../src/controllers/inventoryController");
  const Salon = require("../src/models/Salon");
  const id = () => new mongoose.Types.ObjectId();
  const salon = id(), otherSalon = id(), owner = id();
  const local = { _id: id(), name: "Archived local product", sku: "LOCAL", unit: "box", isActive: false, salon };
  const foreign = { _id: id(), name: "Foreign product", sku: "PRIVATE", unit: "bottle", isActive: true, salon: otherSalon };
  const movements = [local._id.toHexString().toUpperCase(), foreign._id, id(), undefined, "invalid", [local._id], { _bsontype: "ObjectId" }]
    .map((product) => ({ _id: id(), salon, product, quantity: 3, supplier: { name: "Local supplier" }, performedBy: { name: "Owner" } }));
  t.mock.method(Salon, "findOne", (filter) => {
    assert.deepEqual(filter, { owner });
    return { select: () => ({ lean: async () => ({ _id: salon }) }) };
  });
  const movementQuery = (result) => ({
    sort() { return this; }, skip() { return this; }, limit() { return this; },
    populate(path) { assert.notEqual(path, "product"); return this; }, lean: async () => result,
  });
  t.mock.method(InventoryTransaction, "find", (filter) => {
    assert.deepEqual(filter, { salon });
    return movementQuery(movements);
  });
  t.mock.method(InventoryTransaction, "countDocuments", async (filter) => {
    assert.deepEqual(filter, { salon });
    return movements.length;
  });
  t.mock.method(InventoryTransaction, "findOne", (filter) => {
    assert.equal(filter.salon, salon);
    return movementQuery(movements.find((row) => String(row._id) === String(filter._id)));
  });
  const productLookup = t.mock.method(InventoryProduct, "find", (filter) => {
    assert.equal(filter.salon, salon);
    assert.ok(filter._id.$in.every((value) => /^[a-f\d]{24}$/.test(value)));
    return { select: (selection) => ({ lean: async () => [local, foreign]
      .filter((product) => product.salon === filter.salon && filter._id.$in.includes(String(product._id)))
      .map((product) => Object.fromEntries(["_id", ...selection.split(" ")].map((key) => [key, product[key]]))) }) };
  });

  const list = response();
  await listTransactions({ userId: owner, query: { page: 1, limit: 20 } }, list);
  assert.equal(list.statusCode, 200);
  assert.deepEqual(list.body.transactions[0].product, { _id: local._id, name: local.name, sku: local.sku, unit: local.unit });
  assert.deepEqual(list.body.transactions.slice(1).map(({ product }) => product), Array(6).fill(null));
  assert.equal(list.body.pagination.total, movements.length);
  assert.deepEqual(list.body.transactions[1].supplier, movements[1].supplier);
  assert.equal(productLookup.mock.callCount(), 1);
  for (const [index, movement] of movements.entries()) {
    const detail = response();
    await getTransaction({ userId: owner, params: { id: String(movement._id) } }, detail);
    assert.equal(detail.statusCode, 200);
    assert.equal(detail.body.transaction.quantity, 3);
    if (index === 0) assert.equal(detail.body.transaction.product.isActive, false);
    else assert.equal(detail.body.transaction.product, null);
    assert.ok(!JSON.stringify(detail.body).includes(String(foreign._id)));
  }
});

test("transaction list treats foreign and unknown product filters alike", async (t) => {
  const { listTransactions } = require("../src/controllers/inventoryController");
  const salon = new mongoose.Types.ObjectId();
  t.mock.method(require("../src/models/Salon"), "findOne", () => ({ select: () => ({ lean: async () => ({ _id: salon }) }) }));
  const known = String(new mongoose.Types.ObjectId());
  t.mock.method(InventoryProduct, "exists", async (filter) => {
    assert.equal(filter.salon, salon);
    return filter._id === known;
  });
  const find = t.mock.method(InventoryTransaction, "find", (filter) => {
    assert.deepEqual(filter, { salon, product: known });
    return { sort() { return this; }, skip() { return this; }, limit() { return this; }, populate() { return this; }, lean: async () => [] };
  });
  t.mock.method(InventoryTransaction, "countDocuments", async () => 0);
  const fetch = async (productId) => {
    const res = response();
    await listTransactions({ userId: "fixture-owner", query: { productId, page: 1, limit: 20 } }, res);
    return res.body;
  };
  assert.deepEqual(await fetch(String(new mongoose.Types.ObjectId())), await fetch(String(new mongoose.Types.ObjectId())));
  assert.equal(find.mock.callCount(), 0);
  assert.deepEqual((await fetch(known)).transactions, []);
  assert.equal(find.mock.callCount(), 1);
});

test("legacy inventory summary validates presets and custom Kathmandu calendar ranges", () => {
  const now = new Date("2030-01-06T18:15:00Z");
  const range = (query) => inventorySummaryRange(reportQuerySchema.parse(query), now);
  assert.equal(range({}).days, 30);
  assert.equal(range({ period: "90d" }).days, 90);
  assert.equal(range({ period: "7d" }).days, 7);
  assert.equal(range({ period: "today" }).from, "2030-01-07");
  const exact = range({ period: "custom", from: "2030-01-01", to: "2030-03-31" });
  assert.equal(exact.days, 90);
  assert.equal(exact.start.toISOString(), "2029-12-31T18:15:00.000Z");
  assert.equal(exact.end.toISOString(), "2030-03-31T18:15:00.000Z");
  const legacy = range({ period: "custom", from: "2029-12-31T18:15:00.000Z", to: "2030-03-31T18:14:59.999Z" });
  assert.deepEqual(legacy, exact);
  for (const query of [
    { period: "all" }, { period: "custom" }, { from: "2030-01-01" }, { period: "today", from: "2030-01-01" },
    { from: "2030-01-01", to: "2030-04-01" }, { from: "2030-01-02", to: "2030-01-01" },
    { from: "2030-02-29", to: "2030-03-02" }, { from: "invalid", to: "2030-01-01" },
  ]) assert.equal(reportQuerySchema.safeParse(query).success, false, JSON.stringify(query));
});

test("stock movement transaction updates quantity and records before/after with idempotency", async () => {
  const controller = require("../src/controllers/inventoryController");
  const original = {
    salonFindOne: require("../src/models/Salon").findOne,
    productFindOne: InventoryProduct.findOne,
    productFindOneAndUpdate: InventoryProduct.findOneAndUpdate,
    transactionFindOne: InventoryTransaction.findOne,
    transactionCreate: InventoryTransaction.create,
    startSession: mongoose.startSession,
  };
  const salonId = new mongoose.Types.ObjectId();
  const productId = new mongoose.Types.ObjectId();
  let savedMovement;
  let quantityFilter;
  let nextQuantity;
  require("../src/models/Salon").findOne = () => ({ select: () => ({ lean: async () => ({ _id: salonId }) }) });
  InventoryTransaction.findOne = () => ({ session() { return this; }, lean: async () => null });
  InventoryProduct.findOne = () => ({ session: async () => ({ _id: productId, quantityOnHand: 6 }) });
  InventoryProduct.findOneAndUpdate = async (filter, update) => {
    quantityFilter = filter.quantityOnHand;
    nextQuantity = 6 + update.$inc.quantityOnHand;
    return { _id: productId, quantityOnHand: nextQuantity, toObject() { return { _id: productId, quantityOnHand: nextQuantity, costPriceCents: 100, sellingPriceCents: 200 }; } };
  };
  InventoryTransaction.create = async (docs) => { savedMovement = docs[0]; return [savedMovement]; };
  mongoose.startSession = async () => ({ withTransaction: async (callback) => callback(), endSession: async () => {} });
  try {
    const res = response();
    await controller.createStockMovement({ userId: new mongoose.Types.ObjectId(), body: { productId: String(productId), type: "STOCK_OUT", quantity: 2, reason: "Sale", reference: "R-1", idempotencyKey: "sale-000001" } }, res);
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.product.quantityOnHand, 4);
    assert.equal(quantityFilter.$gte, 2);
    assert.equal(savedMovement.quantityBefore, 6);
    assert.equal(savedMovement.quantityAfter, 4);
    assert.equal(savedMovement.idempotencyKey, "sale-000001");
  } finally {
    require("../src/models/Salon").findOne = original.salonFindOne;
    InventoryProduct.findOne = original.productFindOne;
    InventoryProduct.findOneAndUpdate = original.productFindOneAndUpdate;
    InventoryTransaction.findOne = original.transactionFindOne;
    InventoryTransaction.create = original.transactionCreate;
    mongoose.startSession = original.startSession;
  }
});

test("insufficient stock is rejected without writing product or ledger", async () => {
  const controller = require("../src/controllers/inventoryController");
  const Salon = require("../src/models/Salon");
  const original = { salonFindOne: Salon.findOne, productFindOne: InventoryProduct.findOne, transactionFindOne: InventoryTransaction.findOne, transactionCreate: InventoryTransaction.create, startSession: mongoose.startSession };
  let updateCalled = false;
  let ledgerCalled = false;
  const salonId = new mongoose.Types.ObjectId();
  Salon.findOne = () => ({ select: () => ({ lean: async () => ({ _id: salonId }) }) });
  InventoryTransaction.findOne = () => ({ session() { return this; }, lean: async () => null });
  InventoryProduct.findOne = () => ({ session: async () => ({ _id: new mongoose.Types.ObjectId(), quantityOnHand: 1 }) });
  InventoryProduct.findOneAndUpdate = async () => { updateCalled = true; };
  InventoryTransaction.create = async () => { ledgerCalled = true; };
  mongoose.startSession = async () => ({ withTransaction: async (callback) => callback(), endSession: async () => {} });
  try {
    const res = response();
    await controller.createStockMovement({ userId: new mongoose.Types.ObjectId(), body: { productId: "507f1f77bcf86cd799439011", type: "STOCK_OUT", quantity: 2, reason: "Sale", idempotencyKey: "sale-000002" } }, res);
    assert.equal(res.statusCode, 409);
    assert.equal(updateCalled, false);
    assert.equal(ledgerCalled, false);
  } finally {
    Salon.findOne = original.salonFindOne;
    InventoryProduct.findOne = original.productFindOne;
    InventoryProduct.findOneAndUpdate = original.productFindOneAndUpdate;
    InventoryTransaction.findOne = original.transactionFindOne;
    InventoryTransaction.create = original.transactionCreate;
    mongoose.startSession = original.startSession;
  }
});

test("inventory owner middleware rejects staff/customers and accepts the active owner principal", () => {
  const router = require("../src/routes/inventoryRoutes");
  const { protect } = require("../src/middleware/authMiddleware");
  const authIndex = router.stack.findIndex((layer) => layer.handle === protect);
  assert.notEqual(authIndex, -1);
  const ownerGuard = router.stack[authIndex + 1].handle;
  for (const role of ["staff", "customer", "salonOwner"]) {
    const res = response();
    let nextCalled = false;
    ownerGuard({ authUser: { role, isActive: true } }, res, () => { nextCalled = true; });
    assert.equal(nextCalled, role === "salonOwner");
    if (role !== "salonOwner") assert.equal(res.statusCode, 403);
  }
});

test("product listing scopes its database filter to the authenticated owner's salon", async () => {
  const controller = require("../src/controllers/inventoryController");
  const Salon = require("../src/models/Salon");
  const salonId = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  const original = { salonFindOne: Salon.findOne, find: InventoryProduct.find, countDocuments: InventoryProduct.countDocuments };
  let productFilter;
  Salon.findOne = (filter) => {
    assert.equal(String(filter.owner), String(ownerId));
    return { select: () => ({ lean: async () => ({ _id: salonId }) }) };
  };
  InventoryProduct.find = (filter) => {
    productFilter = filter;
    return { sort() { return this; }, skip() { return this; }, limit() { return this; }, lean: async () => [] };
  };
  InventoryProduct.countDocuments = async () => 0;
  try {
    const res = response();
    await controller.listProducts({ userId: ownerId, query: { page: 1, limit: 20, status: "active", sort: "name", order: "asc" } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(String(productFilter.salon), String(salonId));
  } finally {
    Salon.findOne = original.salonFindOne;
    InventoryProduct.find = original.find;
    InventoryProduct.countDocuments = original.countDocuments;
  }
});

test("replaying the same movement key returns the original movement without writing again", async () => {
  const controller = require("../src/controllers/inventoryController");
  const Salon = require("../src/models/Salon");
  const original = { salonFindOne: Salon.findOne, productFindOne: InventoryProduct.findOne, transactionFindOne: InventoryTransaction.findOne, startSession: mongoose.startSession };
  const salonId = new mongoose.Types.ObjectId();
  const productId = new mongoose.Types.ObjectId();
  let updateCalled = false;
  const prior = { product: productId, type: "STOCK_OUT", quantity: 1, quantityBefore: 3, quantityAfter: 2, reason: "Sale", reference: "", supplier: null, idempotencyKey: "sale-repeat-1" };
  Salon.findOne = () => ({ select: () => ({ lean: async () => ({ _id: salonId }) }) });
  InventoryTransaction.findOne = () => ({ session() { return this; }, lean: async () => prior });
  InventoryProduct.findOne = () => ({ session() { return this; }, lean: async () => ({ _id: productId, quantityOnHand: 2, costPriceCents: 100, sellingPriceCents: 200 }) });
  InventoryProduct.findOneAndUpdate = async () => { updateCalled = true; };
  mongoose.startSession = async () => ({ withTransaction: async (callback) => callback(), endSession: async () => {} });
  try {
    const res = response();
    await controller.createStockMovement({ userId: new mongoose.Types.ObjectId(), body: { productId: String(productId), type: "STOCK_OUT", quantity: 1, reason: "Sale", reference: "", idempotencyKey: "sale-repeat-1" } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.alreadyApplied, true);
    assert.equal(updateCalled, false);
  } finally {
    Salon.findOne = original.salonFindOne;
    InventoryProduct.findOne = original.productFindOne;
    InventoryProduct.findOneAndUpdate = original.productFindOneAndUpdate;
    InventoryTransaction.findOne = original.transactionFindOne;
    mongoose.startSession = original.startSession;
  }
});

test("stock movement fails closed when MongoDB transactions are unsupported", async () => {
  const controller = require("../src/controllers/inventoryController");
  const Salon = require("../src/models/Salon");
  const original = { salonFindOne: Salon.findOne, startSession: mongoose.startSession };
  Salon.findOne = () => ({ select: () => ({ lean: async () => ({ _id: new mongoose.Types.ObjectId() }) }) });
  mongoose.startSession = async () => ({
    withTransaction: async () => { throw Object.assign(new Error("Transaction numbers are only allowed on a replica set member or mongos"), { code: 20 }); },
    endSession: async () => {},
  });
  try {
    const res = response();
    await controller.createStockMovement({ userId: new mongoose.Types.ObjectId(), body: { productId: "507f1f77bcf86cd799439011", type: "STOCK_IN", quantity: 1, reason: "Received", idempotencyKey: "stock-in-001" } }, res);
    assert.equal(res.statusCode, 503);
    assert.match(res.body.message, /require MongoDB transaction support/);
  } finally {
    Salon.findOne = original.salonFindOne;
    mongoose.startSession = original.startSession;
  }
});

test("product creation returns a visible, specific conflict for duplicate salon SKU", async () => {
  const controller = require("../src/controllers/inventoryController");
  const Salon = require("../src/models/Salon");
  const original = { salonFindOne: Salon.findOne, productCreate: InventoryProduct.create };
  Salon.findOne = () => ({ select: () => ({ lean: async () => ({ _id: new mongoose.Types.ObjectId() }) }) });
  InventoryProduct.create = async () => { throw Object.assign(new Error("duplicate key"), { code: 11000, keyPattern: { salon: 1, sku: 1 } }); };
  try {
    const res = response();
    await controller.createProduct({ userId: new mongoose.Types.ObjectId(), body: { name: "Shampoo", sku: "SKU-1", category: "Hair", description: "", brand: "", unit: "bottle", costPrice: 100, sellingPrice: 150, lowStockThreshold: 2, supplier: null } }, res);
    assert.equal(res.statusCode, 409);
    assert.match(res.body.message, /SKU is already in use/);
  } finally {
    Salon.findOne = original.salonFindOne;
    InventoryProduct.create = original.productCreate;
  }
});
