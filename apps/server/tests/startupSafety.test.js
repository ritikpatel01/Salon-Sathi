const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { startupPolicy, authorize } = require("../src/bootstrap/startupPolicy");
const { localMongo, localRedis, verifyLocalMongo } = require("../src/config/localResources");
const { manifest, plan, verify, compatibilityIndexes, compatibility } = require("../src/maintenance/indexManifest");

const inspection = startupPolicy({ SALONSATHI_RUNTIME: "inspection" });
const local = startupPolicy({ SALONSATHI_RUNTIME: "isolated" });
const primary = startupPolicy({ SALONSATHI_RUNTIME: "primary" });
const id = "ss_local_fixture12345";
const env = {
  SALONSATHI_RUNTIME: "isolated", SALONSATHI_LOCAL_RESOURCE_ID: id, SALONSATHI_DISPOSABLE_APPROVAL: id,
  MONGO_URI: "mongodb://127.0.0.1:27018/salonsathi_test?replicaSet=" + id,
  REDIS_URL: "redis://127.0.0.1:6381",
};
function child(args, values = {}) {
  const result = spawnSync(process.execPath, args, { env: values, stdio: ["ignore", "ignore", "inherit"], timeout: 6000 });
  assert.ifError(result.error);
  return result;
}

test("fresh inspections and restarts have only pure imports and zero resource attempts", () => {
  const entry = require.resolve("../src/bootstrap/inspectStartup");
  const guard = `
    const assert = require("node:assert/strict");
    const Module = require("node:module");
    const forbidden = [];
    const deny = name => () => { forbidden.push(name); throw new Error("Prohibited"); };
    for (const [obj, keys] of [
      [require("node:net").Socket.prototype, ["connect"]],
      [require("node:net").Server.prototype, ["listen"]],
      [require("node:dns"), ["lookup","resolve","resolveSrv"]],
      [require("node:dns").promises, ["lookup","resolve","resolveSrv"]],
      [globalThis, ["fetch","setTimeout","setInterval","setImmediate"]],
    ]) for (const key of keys) obj[key] = deny(key);
    const allowed = [process.argv[1], "./startupPolicy", "../config/runtime", "node:module"];
    const load = Module._load;
    Module._load = function (id, ...rest) {
      if (!allowed.includes(id)) return deny(id)();
      return load.call(this, id, ...rest);
    };
    const report = require(process.argv[1]).inspect();
    if (forbidden.length) throw new Error("Unexpected attempted access");
    assert.doesNotMatch(JSON.stringify(report), /forbidden-marker/);
    assert.deepEqual(report.enabled, ["report"]);
    assert.equal(report.operationalModulesLoaded, false);
    assert.equal(report.workersStarted, false);
    assert.equal(report.networkAccessAttempted, false);
  `;
  for (let i = 0; i < 3; i++) {
    const result = child(["-e", guard, entry], { MONGO_URI: "forbidden-marker", SMTP_HOST: "forbidden-marker" });
    assert.equal(result.status, 0);
  }
  for (const values of [{ SALONSATHI_RUNTIME: "primary" }, { SALONSATHI_RUNTIME: "typo" },
    { SALONSATHI_CLOUDINARY_CLEANUP_ENABLED: "true" }, { SALONSATHI_BOOKING_EXPIRY_ENABLED: "true" }]) {
    assert.equal(child([entry], values).status, 1);
  }
});

test("Nodemon child rejects absent and contradictory isolated selection before dotenv or clients", () => {
  const script = require("../package.json").scripts.dev;
  assert.equal(script, "nodemon src/server.js --isolated");
  for (const mode of [undefined, "primary", "inspection"]) {
    const result = child([require.resolve("../src/server"), "--isolated"], mode ? { SALONSATHI_RUNTIME: mode } : {});
    assert.equal(result.status, 1);

  }
});

test("bootstrap and factory imports load no SDK, model or middleware store", () => {
  const files = ["server", "app/createApp", "config/db", "config/redis", "config/cloudinary",
    "services/emailService", "middleware/rateLimitMiddleware", "workers/workerManager",
    "bootstrap/startApplication", "services/bookingExpiry"].map(name => require.resolve("../src/" + name));
  const result = child(["-e", `
    for (const file of ${JSON.stringify(files)}) require(file);
    if (Object.keys(require.cache).some(file => /node_modules|\\/models\\//.test(file))) process.exitCode = 1;
  `]);
  assert.equal(result.status, 0, result.stderr);
});

test("immutable modes reject forged permissions and invalid worker overrides", () => {
  assert.ok(Object.isFrozen(inspection) && Object.isFrozen(inspection.capabilities));
  assert.throws(() => authorize({ ...primary }, "mongo"));
  for (const value of ["", "TRUE", "1", "yes", true]) {
    assert.throws(() => startupPolicy({ ...env, SALONSATHI_BOOKING_EXPIRY_ENABLED: value }));
  }
  assert.throws(() => startupPolicy({ SALONSATHI_RUNTIME: "primary", SALONSATHI_CLOUDINARY_CLEANUP_ENABLED: "false" }));
  assert.throws(() => startupPolicy({ ...env, SMTP_HOST: "fixture.invalid" }));
  const localSmtp = startupPolicy({ ...env, SALONSATHI_LOCAL_SMTP_ENABLED: "true", SMTP_HOST: "fixture.invalid" });
  assert.equal(localSmtp.capabilities.smtp, true);
  assert.equal(local.capabilities.smtp, false);
  assert.equal(primary.capabilities.smtp, true);
  assert.throws(() => startupPolicy({ ...env, SALONSATHI_LOCAL_SMTP_ENABLED: "true", SMTP_OTHER: "blocked" }));
  assert.throws(() => startupPolicy({ SALONSATHI_RUNTIME: "primary", SALONSATHI_LOCAL_SMTP_ENABLED: "true" }));
  assert.throws(() => startupPolicy({ ...env, SALONSATHI_LOCAL_SMTP_ENABLED: "TRUE" }));
  assert.equal(primary.capabilities.payments, false);
  assert.equal(local.capabilities.cleanup, false);
  assert.equal(local.capabilities.bookingExpiry, false);
});

test("resource factories reject offline policy before construction", async () => {
  const offline = { SALONSATHI_RUNTIME: "inspection" };
  await assert.rejects(require("../src/config/db").connectDB(offline), { code: "POLICY_DENIED" });
  await assert.rejects(require("../src/config/redis").connectRedis(offline), { code: "POLICY_DENIED" });
  await assert.rejects(require("../src/middleware/rateLimitMiddleware").initializeLimiters(inspection));
  assert.throws(() => manifest(inspection));
  assert.throws(() => require("../src/app/createApp").createApp(inspection, {}));
  assert.throws(() => require("../src/services/emailService").createEmailProvider(inspection));
  assert.throws(() => require("../src/config/cloudinary").createMedia(inspection));
  assert.throws(() => require("../src/workers/workerManager").workerManager(inspection, true));
  assert.throws(() => require("../src/services/paymentProviders/khalti").createKhaltiAdapter({}));
  assert.throws(() => require("../src/services/paymentProviders/esewa").createEsewaAdapter({}));
});

test("local targets require matching disposable approval, direct topology and credential-free URIs", async () => {
  for (const uri of ["mongodb+srv://fixture.invalid/salonsathi_test", env.MONGO_URI.replace("127.0.0.1", "192.0.2.1"),
    env.MONGO_URI + "&authSource=admin", env.MONGO_URI.replace("127", "fixture@127"), env.MONGO_URI.replace(id, "another")]) {
    assert.throws(() => localMongo({ ...env, MONGO_URI: uri }));
  }
  for (const uri of [undefined, "redis://192.0.2.1:6379", "redis://user@127.0.0.1:6381"]) {
    assert.throws(() => localRedis({ ...env, REDIS_URL: uri }));
  }
  assert.throws(() => localMongo({ ...env, SALONSATHI_DISPOSABLE_APPROVAL: undefined }));
  assert.throws(() => localRedis({ ...env, SALONSATHI_DISPOSABLE_APPROVAL: "different" }));
  const address = "127.0.0.1:27018";
  const hello = { hosts: [address], me: address, setName: id, logicalSessionTimeoutMinutes: 30, isWritablePrimary: true };
  const db = { databaseName: "salonsathi_test", admin: () => ({ command: async () => hello }) };
  await verifyLocalMongo(db, localMongo(env));
  hello.hosts.push("192.0.2.1:27018");
  await assert.rejects(verifyLocalMongo(db, localMongo(env)));
});

test("local model registration disables automatic provisioning before all schemas, including TTL", async t => {
  const mongoose = require("mongoose");
  const original = mongoose.model;
  const seen = [];
  t.mock.method(mongoose, "model", function (name, ...args) {
    assert.equal(mongoose.get("autoIndex"), false);
    assert.equal(mongoose.get("autoCreate"), false);
    seen.push(name);
    return original.call(this, name, ...args);
  });
  const definition = manifest(local);
  assert.equal(new Set(seen).size, 16);
  assert.equal(definition.length, 16);
  const ttl = definition.flatMap(d => d.indexes).filter(i => i.expireAfterSeconds !== null);
  assert.equal(ttl.length, 1);
  assert.equal(ttl[0].expireAfterSeconds, 0);
  assert.ok(definition.find(d => d.model === "Salon").indexes.some(i => i.name === "owner_1" && i.unique));
  assert.ok(definition.find(d => d.model === "Appointment").indexes.some(i => i.name === "public_booking_due"));
  const db = {
    listCollections: () => ({ toArray: async () => definition.map(d => ({ name: d.collection })) }),
    collection: name => ({ listIndexes: () => ({ toArray: async () => definition.find(d => d.collection === name).indexes }) }),
  };
  await verify(db, definition);
  const altered = structuredClone(definition);
  altered.find(d => d.model === "RevokedSession").indexes[1].expireAfterSeconds = 1;
  assert.equal((await plan(db, altered))[0].action, "conflict");
  db.listCollections = () => ({ toArray: async () => [] });
  await assert.rejects(verify(db, definition), { code: "STORAGE_INVALID" });
  const calls = [];
  for (const model of Object.values(mongoose.models)) {
    for (const name of ["createIndexes", "syncIndexes", "createCollection"]) {
      t.mock.method(model, name, async () => calls.push([model.modelName, name]));
    }
  }
  await assert.rejects(compatibilityIndexes(local));
  assert.deepEqual(calls, []);
  await compatibilityIndexes(primary);
  assert.deepEqual(calls, compatibility.map(name => [name, "createIndexes"]));
});

test("isolated Redis marker mismatch closes client before scripts and rejects readiness", async t => {
  let closed = 0;
  const redis = require("../src/config/redis");
  t.mock.method(require("redis"), "createClient", () => ({
    isOpen: true, on() {}, async connect() {}, async ping() {}, async get() { return "different"; },
    destroy() { closed++; },
  }));
  await assert.rejects(redis.connectRedis(env), { code: "REDIS_TARGET_FORBIDDEN" });
  assert.equal(closed, 1);
  assert.equal(redis.isRedisReady(), false);
});

test("auth stores load fourteen scripts explicitly and fail on initialization errors", async () => {
  const { initializeLimiters } = require("../src/middleware/rateLimitMiddleware");
  let count = 0;
  const release = await initializeLimiters(local, async args => {
    assert.deepEqual(args.slice(0, 2), ["SCRIPT", "LOAD"]);
    count++;
    return "fixture";
  });
  assert.equal(count, 14);
  release();
  await assert.rejects(initializeLimiters(primary, async () => { throw new Error("fixture"); }));
});

test("isolated providers use recording fixtures without external delivery or deletion", async () => {
  const email = require("../src/services/emailService").createEmailProvider(local);
  await email.transporter.sendMail({ to: "fixture@example.invalid" });
  assert.equal(email.messages.length, 1);
  const media = require("../src/config/cloudinary").createMedia(local);
  const uploadedBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const uploadedImage = await new Promise((resolve, reject) => {
    const stream = media.uploader.upload_stream({ public_id: "fixture" }, (error, result) => error ? reject(error) : resolve(result));
    stream.on("error", reject);
    stream.end(uploadedBytes);
  });
  assert.equal(uploadedImage.secure_url, `data:image/png;base64,${uploadedBytes.toString("base64")}`);
  assert.equal((await media.uploader.destroy("fixture")).result, "not found");
});

test("assembled Express routes preserve health bodies and expose only component states", t => {
  t.mock.method(console, "log", () => {});
  const details = { application: false, mongo: true, redis: false, bookingStorage: false,
    bookingExpiry: { enabled: false, started: false, healthy: false }, cloudinaryCleanup: { enabled: false, started: false, healthy: false } };
  const app = require("../src/app/createApp").createApp(local, { ready: () => false, components: () => details });
  const call = name => {
    const handler = app.router.stack.find(item => item.route?.path === "/api/healthz/" + name).route.stack[0].handle;
    const res = { set() {}, status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
    handler({}, res);
    return [res.code, res.body];
  };
  assert.deepEqual(call("live"), [200, { status: "live", success: true }]);
  assert.deepEqual(call("ready"), [503, { status: "not_ready", success: false }]);
  assert.deepEqual(call("components"), [503, details]);
});

test("isolated Mongo connection errors never fall back to primary or activate automatic schema management", async t => {
  const mongoose = require("mongoose");
  const connect = t.mock.method(mongoose, "connect", async () => { throw new Error("fixture"); });
  await assert.rejects(require("../src/config/db").connectDB(env), { code: "MONGO_STARTUP_FAILED" });
  assert.equal(connect.mock.calls.length, 1);
  assert.deepEqual(connect.mock.calls[0].arguments, [env.MONGO_URI, {
    directConnection: true, dbName: "salonsathi_test", autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000,
  }]);
});

test("local payment and cloud cleanup defaults reject real provider operations", () => {
  assert.throws(() => require("../src/services/bookingExpiry").createBookingExpiryWorker({ policy: local }));
  assert.throws(() => require("../src/services/cloudinaryCleanup").createCleanupWorker(local));
  assert.throws(() => require("../src/services/paymentProviders/khalti").createKhaltiAdapter({
    secretKey: "fixture", environment: "sandbox", websiteOrigin: "https://example.invalid", fetchImpl: globalThis.fetch,
  }));
});

test("assembled isolated startup uses verification only, no queues, and drains all mocked resources", async t => {
  const mongoose = require("mongoose");
  const db = require("../src/config/db");
  const redis = require("../src/config/redis");
  const booking = require("../src/config/bookingReadiness");
  const original = mongoose.connection.db;
  const oldMode = process.env.SALONSATHI_RUNTIME;
  process.env.SALONSATHI_RUNTIME = "isolated";
  t.after(() => {
    mongoose.connection.db = original;
    if (oldMode === undefined) delete process.env.SALONSATHI_RUNTIME;
    else process.env.SALONSATHI_RUNTIME = oldMode;
  });
  t.mock.method(console, "log", () => {});
  const definitions = manifest(local);
  const operations = [];
  const raw = index => Object.fromEntries(Object.entries(index).filter(([,value]) => value !== null && value !== false));
  mongoose.connection.db = {
    listCollections: () => ({ toArray: async () => definitions.map(d => ({ name: d.collection })) }),
    collection: name => ({ listIndexes: () => ({ toArray: async () => definitions.find(d => d.collection === name).indexes.map(raw) }) }),
  };
  t.mock.method(db, "connectDB", async () => operations.push("mongo"));
  t.mock.method(mongoose, "disconnect", async () => operations.push("disconnect"));
  Object.defineProperty(mongoose.connection, "readyState", { value: 1, configurable: true });
  t.after(() => { delete mongoose.connection.readyState; });
  t.mock.method(redis, "connectRedis", async () => operations.push("redis"));
  t.mock.method(redis, "closeRedis", async () => operations.push("quit"));
  t.mock.method(redis, "isRedisReady", () => true);
  t.mock.method(redis, "sendRedisCommand", async args => { assert.equal(args[0], "SCRIPT"); return "fixture"; });
  t.mock.method(booking, "verifyBookingStorage", async () => true);
  for (const model of Object.values(mongoose.models)) {
    for (const name of ["createIndexes", "createCollection", "syncIndexes", "updateMany", "findOneAndUpdate"]) {
      t.mock.method(model, name, async () => { operations.push(name); throw new Error("Unexpected write"); });
    }
  }
  const listen = async () => ({ close(done) { operations.push("close"); done(); } });
  const app = await require("../src/bootstrap/startApplication").startApplication(local, {}, listen);
  assert.equal(app.ready(), true);
  assert.equal(app.components().bookingExpiry.started, false);
  assert.equal(app.components().cloudinaryCleanup.started, false);
  await app.stop();
  assert.deepEqual(operations, ["mongo", "redis", "close", "quit", "disconnect"]);
});
