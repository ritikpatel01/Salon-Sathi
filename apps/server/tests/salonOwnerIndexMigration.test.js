const assert = require("node:assert/strict");
const test = require("node:test");
const { preflightSalonOwnerIndex, applySalonOwnerIndex } = require("../src/services/salonOwnerIndexMigration");
const { parseArguments, validateTarget, assertReplicaSet, isolatedClientOptions } = require("../scripts/migrations/createSalonOwnerUniqueIndex");

function collectionFixture({ missing = [], duplicates = [], indexes = [] } = {}) {
  const calls = [];
  return {
    calls,
    find(filter, options) {
      calls.push(["find", filter, options]);
      return { async toArray() { return missing; } };
    },
    aggregate(pipeline, options) {
      calls.push(["aggregate", pipeline, options]);
      return { async toArray() { return duplicates; } };
    },
    listIndexes() {
      calls.push(["listIndexes"]);
      return { async toArray() { return indexes; } };
    },
    async createIndex(key, options) {
      calls.push(["createIndex", key, options]);
      indexes.push({ name: options.name, key, unique: options.unique });
      return options.name;
    },
  };
}

test("preflight detects duplicate and missing/null owner records", async () => {
  const duplicate = collectionFixture({ duplicates: [{ _id: "owner-a", count: 2, salonIds: ["salon-1", "salon-2"] }] });
  const duplicateReport = await preflightSalonOwnerIndex(duplicate);
  assert.equal(duplicateReport.canApply, false);
  assert.equal(duplicateReport.duplicateOwnerGroups.length, 1);
  assert.equal(duplicate.calls.some(([operation]) => operation === "createIndex"), false);
  await assert.rejects(applySalonOwnerIndex(duplicate), { code: "SALON_OWNER_INDEX_PREFLIGHT_FAILED" });
  assert.equal(duplicate.calls.some(([operation]) => operation === "createIndex"), false);

  const missing = collectionFixture({ missing: [{ _id: "salon-no-owner" }, { _id: "salon-null-owner", owner: null }] });
  const missingReport = await preflightSalonOwnerIndex(missing);
  assert.equal(missingReport.canApply, false);
  await assert.rejects(applySalonOwnerIndex(missing), { code: "SALON_OWNER_INDEX_PREFLIGHT_FAILED" });
  assert.equal(missing.calls.some(([operation]) => operation === "createIndex"), false);
  assert.deepEqual(missing.calls.map(([operation]) => operation), ["find", "aggregate", "listIndexes", "find", "aggregate", "listIndexes"]);
});

test("dry-run preflight is read-only and blocks index creation when records conflict", async () => {
  const collection = collectionFixture({ missing: [{ _id: "salon-null-owner" }] });
  const report = await preflightSalonOwnerIndex(collection);
  assert.equal(report.indexStatus, "missing");
  assert.equal(report.canApply, false);
  assert.equal(collection.calls.some(([operation]) => operation === "createIndex"), false);
});

test("apply creates only the named unique owner index after a clean preflight", async () => {
  const collection = collectionFixture();
  assert.deepEqual(await applySalonOwnerIndex(collection), { created: true, indexName: "owner_1" });
  assert.deepEqual(collection.calls.at(-2), ["createIndex", { owner: 1 }, { unique: true, name: "owner_1" }]);
  assert.deepEqual(collection.calls.at(-1), ["listIndexes"]);
});

test("apply refuses conflicting index metadata and never drops or replaces an index", async () => {
  const collection = collectionFixture({ indexes: [{ name: "owner_1", key: { owner: 1 }, unique: false }] });
  await assert.rejects(applySalonOwnerIndex(collection), { code: "SALON_OWNER_INDEX_PREFLIGHT_FAILED" });
  assert.equal(collection.calls.some(([operation]) => ["createIndex", "dropIndex", "dropIndexes"].includes(operation)), false);
});

test("migration commands require an explicit mode and isolated test target", () => {
  assert.deepEqual(parseArguments(["--dry-run", "--target", "salonsathi_test"]), { mode: "dry-run", targetName: "salonsathi_test" });
  assert.deepEqual(parseArguments(["--apply", "--target", "salonsathi_test"]), { mode: "apply", targetName: "salonsathi_test" });
  for (const args of [[], ["--apply", "--dry-run", "--target", "salonsathi_test"], ["--apply", "--target", "salonsathi_test", "extra"]]) {
    assert.throws(() => parseArguments(args));
  }

  const isolated = { SALONSATHI_RUNTIME: "isolated", MONGO_URI: "mongodb://127.0.0.1:27017/salonsathi_test?replicaSet=rs0" };
  const target = validateTarget(isolated, "salonsathi_test");
  assert.deepEqual({ dbName: target.dbName, seedHost: target.seedHost, seedPort: target.seedPort, replicaSet: target.replicaSet }, {
    dbName: "salonsathi_test", seedHost: "127.0.0.1", seedPort: 27017, replicaSet: "rs0",
  });
  assert.deepEqual(isolatedClientOptions(target), { serverSelectionTimeoutMS: 5000, directConnection: true });
  assert.throws(() => validateTarget({ ...isolated, SALONSATHI_RUNTIME: "primary", MONGO_URI: "mongodb://localhost/salonsathi" }, "salonsathi"));
  assert.throws(() => validateTarget({ ...isolated, MONGO_URI: "mongodb://192.0.2.1/salonsathi_test?replicaSet=rs0" }, "salonsathi_test"));
  assert.throws(() => validateTarget(isolated, "salonsathi"));
  assert.throws(() => validateTarget({ ...isolated, MONGO_URI: "mongodb://localhost:27017,127.0.0.1:27018/salonsathi_test?replicaSet=rs0" }, "salonsathi_test"));
  assert.throws(() => validateTarget({ ...isolated, MONGO_URI: "mongodb+srv://localhost/salonsathi_test?replicaSet=rs0" }, "salonsathi_test"));
  assert.throws(() => validateTarget({ ...isolated, MONGO_URI: "mongodb://localhost:27017/salonsathi_test" }, "salonsathi_test"));
  assert.throws(() => validateTarget({ ...isolated, MONGO_URI: "mongodb://user@localhost:27017/salonsathi_test?replicaSet=rs0&authSource=admin" }, "salonsathi_test"));
  assert.throws(() => validateTarget({ ...isolated, MONGO_URI: "mongodb://127.0.0.1:27017/salonsathi_test?replicaSet=rs0&proxyHost=localhost&proxyPort=1080" }, "salonsathi_test"));
  assert.throws(() => isolatedClientOptions({}));
});

test("replica-set topology verification rejects remote members and loopback tunnel identities", async () => {
  const target = { seedHost: "127.0.0.1", seedPort: 27017, replicaSet: "rs0" };
  const dbFor = (hello) => ({ admin: () => ({ command: async () => hello }) });
  const valid = {
    setName: "rs0", isWritablePrimary: true, logicalSessionTimeoutMinutes: 30,
    me: "127.0.0.1:27017", hosts: ["127.0.0.1:27017"], passives: [], arbiters: [],
  };
  assert.equal(await assertReplicaSet(dbFor(valid), target), true);

  for (const hello of [
    { ...valid, hosts: ["127.0.0.1:27017", "db-2.remote.example:27017"] },
    { ...valid, hosts: ["db-2.remote.example:27017"] },
    { ...valid, me: "db-primary.remote.example:27017" },
    { ...valid, setName: "production-rs" },
    { ...valid, passives: ["db-passive.remote.example:27017"] },
    { ...valid, arbiters: ["db-arbiter.remote.example:27017"] },
    { ...valid, hosts: [] },
    { ...valid, isWritablePrimary: false },
  ]) {
    await assert.rejects(assertReplicaSet(dbFor(hello), target), /isolated replica set/);
  }
});
