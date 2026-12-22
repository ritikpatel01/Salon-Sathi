const { isDeepStrictEqual } = require("node:util");
const { authorize } = require("../bootstrap/startupPolicy");
const { StartupError } = require("../config/runtime");

const compatibility = Object.freeze([
  "InventoryProduct", "InventoryTransaction", "Supplier", "StockRequest", "StockReport",
  "InventoryNotification", "InventoryWorkflowEvent", "RevokedSession", "SalonCustomer",
]);
const features = {
  User: "authentication", Salon: "ownership", Staff: "employees", Service: "catalogue",
  Appointment: "reservations", SalonCustomer: "directory", SalonSubscription: "subscriptions",
  RevokedSession: "session retention", CloudinaryCleanupTask: "media cleanup",
  InventoryNotification: "notifications", InventoryProduct: "inventory", Supplier: "suppliers",
  InventoryTransaction: "stock movements", InventoryWorkflowEvent: "stock audit",
  StockReport: "stock reports", StockRequest: "stock requests",
};

function register(policy, names = Object.keys(features)) {
  authorize(policy, "models");
  require("../config/db").configureMongoose(policy);
  return names.map(name => {
    if (!Object.hasOwn(features, name)) throw new StartupError("STORAGE_INVALID");
    return require("../models/" + name);
  });
}

function normalize(key, options = {}) {
  return {
    name: options.name || Object.entries(key).flat().join("_"), key,
    unique: options.unique ?? false, sparse: options.sparse ?? false,
    partialFilterExpression: options.partialFilterExpression ?? null,
    expireAfterSeconds: options.expireAfterSeconds ?? null, collation: options.collation ?? null,
  };
}

function manifest(policy) {
  const models = register(policy);
  const { bookingIndexes } = require("../config/bookingReadiness");
  return models.map(model => {
    const collection = model.collection.name;
    const indexes = model.schema.indexes().map(([key, opts]) => normalize(key, opts));
    for (const index of bookingIndexes[collection] || []) indexes.push(normalize(index.key, index));
    // Every ordinary collection has a server-owned _id index. Never create or replace it manually.
    indexes.unshift(normalize({ _id: 1 }, { name: "_id_" }));
    return { model: model.modelName, collection, feature: features[model.modelName], indexes };
  });
}

function matches(actual, expected) {
  return !actual.hidden && isDeepStrictEqual(Object.entries(actual.key), Object.entries(expected.key)) &&
    isDeepStrictEqual(normalize(actual.key, actual), expected);
}

async function plan(db, definitions) {
  const changes = [];
  const collections = await db.listCollections({}, { nameOnly: true }).toArray();
  for (const { collection, indexes, feature } of definitions) {
    const exists = collections.some(c => c.name === collection);
    const found = exists ? await db.collection(collection).listIndexes().toArray() : [];
    if (!exists) changes.push({ action: "createCollection", collection, feature });
    for (const index of indexes) {
      if (!exists && index.name === "_id_") continue;
      const actual = found.find(item => item.name === index.name);
      if (actual && matches(actual, index)) continue;
      const conflict = actual || index.name === "_id_" ||
        found.some(item => isDeepStrictEqual(Object.entries(item.key), Object.entries(index.key)));
      changes.push({ action: conflict ? "conflict" : "createIndex", collection, feature, index });
    }
  }
  return changes;
}

async function verify(db, definitions) {
  if ((await plan(db, definitions)).length) throw new StartupError("STORAGE_INVALID");
}

// Temporary primary compatibility contract. Does not invoke the maintenance CLI.
async function compatibilityIndexes(policy) {
  authorize(policy, "compatibilityIndexes");
  try {
    await Promise.all(register(policy, compatibility).map(model => model.createIndexes()));
  } catch { throw new StartupError("INDEX_STARTUP_FAILED"); }
}

module.exports = { manifest, plan, verify, compatibilityIndexes, compatibility };
