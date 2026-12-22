const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const test = require("node:test");
const mongoose = require("mongoose");
const { mongoTarget } = require("../src/config/db");
const { assertReplicaSet, isolatedClientOptions, validateTarget } = require("../scripts/migrations/createSalonOwnerUniqueIndex");
const { applySalonOwnerIndex } = require("../src/services/salonOwnerIndexMigration");
const { verifySalonOwnerIndex } = require("../src/config/salonIndexReadiness");

test("isolated MongoDB enforces one salon per owner", { skip: process.env.SALONSATHI_RUN_INDEX_INTEGRATION !== "1" }, async (t) => {
  // Validate mode, database name, and loopback seed hosts before opening a connection.
  const target = validateTarget(process.env, "salonsathi_test");
  const client = new mongoose.mongo.MongoClient(target.uri, isolatedClientOptions(target));
  const collectionNames = [];
  await client.connect();
  try {
    const db = client.db(target.dbName);
    await assertReplicaSet(db, target);
    const suffix = randomUUID().replaceAll("-", "").slice(0, 16);
    const duplicateCollectionName = `salon_owner_dup_${suffix}`;
    const uniqueCollectionName = `salon_owner_unique_${suffix}`;
    collectionNames.push(duplicateCollectionName, uniqueCollectionName);
    await db.createCollection(duplicateCollectionName);
    await db.createCollection(uniqueCollectionName);

    const duplicateCollection = db.collection(duplicateCollectionName);
    const duplicateOwner = new mongoose.Types.ObjectId();
    await duplicateCollection.insertMany([
      { owner: duplicateOwner, fixtureRecord: 1 },
      { owner: duplicateOwner, fixtureRecord: 2 },
    ]);
    await assert.rejects(applySalonOwnerIndex(duplicateCollection), { code: "SALON_OWNER_INDEX_PREFLIGHT_FAILED" });
    assert.equal((await duplicateCollection.listIndexes().toArray()).some((index) => index.name === "owner_1"), false);

    const uniqueCollection = db.collection(uniqueCollectionName);
    await applySalonOwnerIndex(uniqueCollection);
    assert.equal(await verifySalonOwnerIndex({ db }, uniqueCollectionName), true);
    const owner = new mongoose.Types.ObjectId();
    const results = await Promise.allSettled([
      uniqueCollection.insertOne({ owner, fixtureRecord: 1 }),
      uniqueCollection.insertOne({ owner, fixtureRecord: 2 }),
    ]);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    const rejected = results.find((result) => result.status === "rejected");
    assert.equal(rejected.reason.code, 11000);
  } finally {
    const db = client.db(target.dbName);
    await Promise.all(collectionNames.map((name) => db.dropCollection(name).catch(() => false)));
    await client.close();
  }
});

test("integration target guard accepts only isolated loopback salonsathi_test configuration", { skip: process.env.SALONSATHI_RUN_INDEX_INTEGRATION !== "1" }, () => {
  assert.throws(() => validateTarget({ ...process.env, SALONSATHI_RUNTIME: "primary" }, "salonsathi_test"));
  assert.throws(() => validateTarget({
    ...process.env,
    SALONSATHI_RUNTIME: "isolated",
    MONGO_URI: "mongodb://192.0.2.10:27017/salonsathi_test?replicaSet=rs0",
  }, "salonsathi_test"));
  assert.throws(() => validateTarget({
    ...process.env,
    SALONSATHI_RUNTIME: "isolated",
    MONGO_URI: "mongodb://127.0.0.1:27017/salonsathi_test?replicaSet=rs0",
  }, "salonsathi"));
  assert.equal(mongoTarget({
    SALONSATHI_RUNTIME: "isolated",
    MONGO_URI: "mongodb://127.0.0.1:27017/salonsathi_test?replicaSet=rs0",
  }).dbName, "salonsathi_test");
});
