const assert = require("node:assert/strict");
const test = require("node:test");
const dotenv = require("dotenv");
const express = require("express");
const http = require("node:http");
const { EventEmitter } = require("node:events");
const mongoose = require("mongoose");
const redis = require("redis");
const { connectDB, mongoTarget } = require("../src/config/db");
const { connectRedis, redisTarget } = require("../src/config/redis");
const { authCookieName, authAudience, csrfCookieName } = require("../src/config/sessionCookies");
const { safeStartupMessage } = require("../src/config/runtime");
const { loadStartupEnvironment, startServer, validateStartup, apiListenOptions, listenApi, cleanupStartupDependencies } = require("../src/server");
const RevokedSession = require("../src/models/RevokedSession");
const jwt = require("jsonwebtoken");
const { logoutUser } = require("../src/controllers/authController");

const isolated = {
  SALONSATHI_RUNTIME: "isolated",
  NODE_ENV: "production",
  PORT: "5000",
  MONGO_URI: "mongodb://127.0.0.1:27018/salonsathi_test?replicaSet=ss_local_fixture12345",
  SALONSATHI_LOCAL_RESOURCE_ID: "ss_local_fixture12345",
  SALONSATHI_DISPOSABLE_APPROVAL: "ss_local_fixture12345",
  REDIS_URL: "redis://127.0.0.1:6381",
  JWT_SECRET: "fixture-jwt-key-".repeat(3),
  CSRF_SECRET: "fixture-csrf-key-".repeat(3),
};

const primary = { ...isolated, SALONSATHI_RUNTIME: "primary", MONGO_URI: "mongodb://127.0.0.1/salonsathi",
  SALONSATHI_LOCAL_RESOURCE_ID: undefined, SALONSATHI_DISPOSABLE_APPROVAL: undefined };
for (const name of require("../src/maintenance/indexManifest").compatibility) require("../src/models/" + name);

function setEnv(t, values) {
  const original = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test("normal CLI configuration loads an explicit primary mode from the local environment file", (t) => {
  const localConfig = { ...primary, SALONSATHI_RUNTIME: "primary", NODE_ENV: "development",
    MONGO_URI: "mongodb://localhost/salonsathi", REDIS_URL: "redis://127.0.0.1:6391" };
  t.mock.method(dotenv, "config", ({ processEnv }) => Object.assign(processEnv, localConfig));
  const env = { PORT: "5000" };
  loadStartupEnvironment(env);
  assert.equal(env.SALONSATHI_RUNTIME, "primary");
  assert.equal(env.PORT, "5000");
  assert.equal(mongoTarget(env).dbName, "salonsathi");
  assert.equal(redisTarget(env), localConfig.REDIS_URL);
  assert.doesNotThrow(() => validateStartup(env));
});

test("isolated startup skips dotenv and rejects file-only isolation or a missing mode", (t) => {
  let file = isolated;
  const load = t.mock.method(dotenv, "config", ({ processEnv }) => Object.assign(processEnv, file));
  loadStartupEnvironment({ ...isolated });
  assert.equal(load.mock.callCount(), 0);

  const env = {};
  assert.throws(() => loadStartupEnvironment(env), { code: "ISOLATED_RUNTIME_PROCESS_ENV_REQUIRED" });
  assert.deepEqual(env, {});
  file = { NODE_ENV: "development" };
  assert.throws(() => loadStartupEnvironment(env), { code: "RUNTIME_MODE_REQUIRED" });
  assert.deepEqual(env, {});
});

test("mandatory explicit mode and Mongo database gate run before connection, indexes, or listener", async (t) => {
  const connect = t.mock.method(mongoose, "connect", async () => assert.fail("MongoDB must not be called"));
  const indexes = t.mock.method(RevokedSession, "createIndexes", async () => assert.fail("Indexes must not be called"));
  const listen = t.mock.method(express.application, "listen", () => assert.fail("The API must not listen"));
  setEnv(t, { ...isolated, MONGO_URI: "mongodb://localhost:27018/salonsathi" });
  await assert.rejects(startServer(), { code: "MONGO_TARGET_FORBIDDEN" });
  await assert.rejects(connectDB(process.env), { code: "MONGO_TARGET_FORBIDDEN" });
  assert.throws(() => validateStartup({ ...isolated, SALONSATHI_RUNTIME: undefined }), { code: "RUNTIME_MODE_REQUIRED" });
  assert.throws(() => validateStartup({ ...isolated, SALONSATHI_RUNTIME: "typo" }), { code: "RUNTIME_MODE_REQUIRED" });
  assert.throws(() => validateStartup({ ...primary, MONGO_URI: isolated.MONGO_URI }), { code: "MONGO_TARGET_FORBIDDEN" });
  assert.throws(() => mongoTarget({ ...isolated, MONGO_URI: "mongodb://localhost:27018" }), { code: "MONGO_TARGET_FORBIDDEN" });
  assert.throws(() => mongoTarget({ ...isolated, MONGO_URI: "mongodb://192.0.2.1/salonsathi_test" }), { code: "MONGO_TARGET_FORBIDDEN" });
  assert.throws(() => mongoTarget({ ...isolated, MONGO_URI: "mongodb+srv://example.test/salonsathi_test" }), { code: "MONGO_TARGET_FORBIDDEN" });
  assert.throws(() => mongoTarget({ ...isolated, MONGO_URI: "mongodb://fixture-user@localhost:27018/salonsathi_test?authSource=salonsathi" }), { code: "MONGO_TARGET_FORBIDDEN" });
  for (const method of [connect, indexes, listen]) assert.equal(method.mock.callCount(), 0);
});

test("invalid API port fails configuration before connecting dependencies", async (t) => {
  setEnv(t, { ...isolated, PORT: "70000" });
  const connect = t.mock.method(mongoose, "connect", async () => assert.fail("Invalid port must fail before MongoDB connection"));
  const redisConnect = t.mock.method(redis, "createClient", () => assert.fail("Invalid port must fail before Redis connection"));
  const listen = t.mock.method(express.application, "listen", () => assert.fail("Invalid port must fail before listening"));
  await assert.rejects(startServer(), { code: "PORT_CONFIGURATION_INVALID" });
  assert.equal(connect.mock.callCount(), 0);
  assert.equal(redisConnect.mock.callCount(), 0);
  assert.equal(listen.mock.callCount(), 0);
});

test("production-mode isolation parses multi-seed addresses but pins a single approved connection and uses separate secure cookie names", async (t) => {
  setEnv(t, isolated);
  assert.doesNotThrow(() => validateStartup());
  assert.equal(authAudience(), "salonsathi-test");
  assert.equal(authCookieName(), "salonsathi-test-token");
  assert.equal(csrfCookieName(), "__Host-salonsathi-test-csrf-token");
  const connect = t.mock.method(mongoose, "connect", async () => {});
  t.mock.method(console, "log", () => {});
  const multi = { ...isolated, MONGO_URI: "mongodb://localhost:27018,127.0.0.1:27019,[::1]:27020/salonsathi_test?replicaSet=fixture" };
  assert.equal(mongoTarget(multi).dbName, "salonsathi_test");
  await assert.rejects(connectDB(multi), { code: "MONGO_TARGET_FORBIDDEN" });
  const previous = mongoose.connection.db;
  t.after(() => { mongoose.connection.db = previous; });
  mongoose.connection.db = { databaseName: "salonsathi_test", admin: () => ({ command: async () => ({
    me: "127.0.0.1:27018", hosts: ["127.0.0.1:27018"], setName: isolated.SALONSATHI_LOCAL_RESOURCE_ID,
    isWritablePrimary: true, logicalSessionTimeoutMinutes: 30,
  }) }) };
  await connectDB();
  assert.deepEqual(connect.mock.calls[0].arguments, [isolated.MONGO_URI, { dbName: "salonsathi_test", directConnection: true, serverSelectionTimeoutMS: 5000, autoCreate: false, autoIndex: false }]);
});

test("Redis reads the initialized environment lazily and requires an explicit isolated loopback target", async (t) => {
  setEnv(t, { ...isolated, REDIS_URL: undefined });
  assert.throws(() => redisTarget(), { code: "REDIS_CONFIGURATION_INVALID" });
  assert.throws(() => redisTarget({ ...isolated, REDIS_URL: "redis://192.0.2.1:6381" }), { code: "REDIS_TARGET_FORBIDDEN" });
  const create = t.mock.method(redis, "createClient", () => ({
    on() {},
    connect: async () => {},
    ping: async () => {}, get: async () => isolated.SALONSATHI_LOCAL_RESOURCE_ID,
  }));
  t.mock.method(console, "log", () => {});
  process.env.REDIS_URL = isolated.REDIS_URL;
  await connectRedis();
  assert.deepEqual(create.mock.calls[0].arguments[0], { url: isolated.REDIS_URL, socket: { reconnectStrategy: false } });
  await require("../src/config/redis").closeRedis();
});

test("signing configuration is checked before startup and an unverifiable configured logout fails without clearing cookies", async (t) => {
  assert.throws(() => validateStartup({ ...isolated, JWT_SECRET: "" }), { code: "JWT_CONFIGURATION_INVALID" });
  assert.throws(() => validateStartup({ ...isolated, JWT_EXPIRES_IN: "invalid" }), { code: "JWT_CONFIGURATION_INVALID" });
  assert.throws(() => validateStartup({ ...isolated, CSRF_SECRET: "too short for production" }), { code: "CSRF_CONFIGURATION_INVALID" });
  assert.throws(() => validateStartup({ ...isolated, CSRF_SECRET: isolated.JWT_SECRET }), { code: "AUTH_KEYS_REUSED" });
  const revoked = t.mock.method(RevokedSession, "updateOne", async () => assert.fail("Unverified logout must not write"));
  setEnv(t, { ...isolated, JWT_SECRET: undefined });
  const connect = t.mock.method(mongoose, "connect", async () => assert.fail("Invalid signing configuration must prevent startup"));
  await assert.rejects(startServer(), { code: "JWT_CONFIGURATION_INVALID" });
  assert.equal(connect.mock.callCount(), 0);
  const req = {
    cookies: { [authCookieName()]: jwt.sign({ userId: "507f1f77bcf86cd799439011" }, isolated.JWT_SECRET, { expiresIn: "1h" }) },
  };
  const res = {
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
    clearCookie() { assert.fail("An infrastructure failure must not clear the session cookie"); },
  };
  await logoutUser(req, res);
  assert.equal(res.code, 503);
  assert.equal(revoked.mock.callCount(), 0);
});

test("raw Mongo, Redis, and unexpected startup errors are replaced with fixed diagnostics", async (t) => {
  const privateDiagnostic = "synthetic-diagnostic-do-not-log";
  t.mock.method(mongoose, "connect", async () => { throw new Error(privateDiagnostic); });
  await assert.rejects(connectDB(isolated), (error) => {
    assert.equal(safeStartupMessage(error), "MongoDB connection failed. Category: unknown.");
    assert.doesNotMatch(error.stack, /synthetic-diagnostic-do-not-log/);
    return true;
  });
  t.mock.method(redis, "createClient", () => { throw new Error(privateDiagnostic); });
  await assert.rejects(connectRedis(isolated), (error) => {
    assert.equal(safeStartupMessage(error), "Redis connection failed.");
    assert.doesNotMatch(error.stack, /synthetic-diagnostic-do-not-log/);
    return true;
  });
  assert.equal(safeStartupMessage(new Error(privateDiagnostic)), "Application startup failed.");
});

test("MongoDB startup reports only allowlisted diagnostics for direct and nested driver failures", async (t) => {
  const privateDiagnostic = "mongodb://fixture-user:fixture-password@private-host.example.invalid/salonsathi_test";
  const failure = (properties) => Object.assign(new Error(privateDiagnostic), properties);
  const topologyFailure = (error) => failure({
    name: "MongooseServerSelectionError",
    reason: { servers: new Map([["private-seed.example.invalid:27017", { error }]]) },
  });
  const cases = [
    ["network timeout code", failure({ code: "ETIMEDOUT" }), "network timeout. Driver code: ETIMEDOUT."],
    ["driver timeout class", topologyFailure(failure({ name: "MongoNetworkTimeoutError" })), "network timeout."],
    ["nested connection refusal", topologyFailure(failure({ cause: new AggregateError([failure({ code: "ECONNREFUSED" })]) })),
      "connection refused. Driver code: ECONNREFUSED."],
    ["TLS failure", topologyFailure(failure({ cause: failure({ code: "ERR_TLS_CERT_ALTNAME_INVALID" }) })),
      "TLS failure. Driver code: ERR_TLS_CERT_ALTNAME_INVALID."],
    ["server selection without a known cause", topologyFailure(failure({ code: "PRIVATE_UNRECOGNIZED_CODE" })),
      "server-selection failure."],
    ["authentication rejection", failure({ code: 18 }), "authentication failure. Driver code: 18."],
    ["Atlas authentication rejection", failure({ name: "MongoServerError", code: 8000, message: `bad auth: ${privateDiagnostic}` }),
      "authentication failure. Driver code: 8000."],
    ["generic Atlas error", failure({ name: "MongoServerError", code: 8000 }), "unknown."],
    ["DNS failure", failure({ code: "ENOTFOUND" }), "DNS resolution failure. Driver code: ENOTFOUND."],
    ["unknown printable code", failure({ code: "PRIVATE_UNRECOGNIZED_CODE" }), "unknown."],
  ];
  const cyclic = topologyFailure(null);
  cyclic.cause = cyclic.reason;
  cyclic.reason.error = cyclic;
  cases.push(["cyclic topology", cyclic, "server-selection failure."]);

  for (const [name, driverError, diagnostic] of cases) {
    await t.test(name, async (subtest) => {
      subtest.mock.method(mongoose, "connect", async () => { throw driverError; });
      await assert.rejects(connectDB(isolated), (error) => {
        assert.equal(error.code, "MONGO_STARTUP_FAILED");
        assert.equal(safeStartupMessage(error), `MongoDB connection failed. Category: ${diagnostic}`);
        assert.equal(error.cause, undefined);
        assert.doesNotMatch(error.stack, /fixture-user|fixture-password|private-host|private-seed|PRIVATE_UNRECOGNIZED_CODE/);
        return true;
      });
    });
  }
});

test("revocation index startup failure is redacted and stops before Redis and listening", async (t) => {
  setEnv(t, primary);
  t.mock.method(console, "log", () => {});
  t.mock.method(mongoose, "connect", async () => {});
  const previousDb = mongoose.connection.db;
  t.after(() => { mongoose.connection.db = previousDb; });
  mongoose.connection.db = { collection(name) {
    assert.equal(name, "salons");
    return { listIndexes: () => ({ toArray: async () => [{ name: "owner_1", key: { owner: 1 }, unique: true }] }) };
  } };
  const startupModels = [
    "InventoryProduct", "InventoryTransaction", "Supplier", "StockRequest",
    "StockReport", "InventoryNotification", "InventoryWorkflowEvent", "RevokedSession", "SalonCustomer",
  ];
  for (const name of startupModels) {
    const model = mongoose.model(name);
    t.mock.method(model, "createIndexes", async () => {
      if (name === "RevokedSession") throw new Error("synthetic-index-diagnostic");
    });
  }
  const redisConnect = t.mock.method(redis, "createClient", () => assert.fail("Redis must not start after an index failure"));
  const listen = t.mock.method(express.application, "listen", () => assert.fail("The API must not listen after an index failure"));
  await assert.rejects(startServer(), (error) => {
    assert.equal(error.code, "INDEX_STARTUP_FAILED");
    assert.equal(safeStartupMessage(error), "Required database indexes could not be created.");
    assert.doesNotMatch(error.stack, /synthetic-index-diagnostic/);
    return true;
  });
  assert.equal(redisConnect.mock.callCount(), 0);
  assert.equal(listen.mock.callCount(), 0);
});

test("missing Salon owner index stops startup before other index work, Redis, and listening", async (t) => {
  setEnv(t, primary);
  t.mock.method(console, "log", () => {});
  t.mock.method(mongoose, "connect", async () => {});
  const previousDb = mongoose.connection.db;
  t.after(() => { mongoose.connection.db = previousDb; });
  mongoose.connection.db = { collection(name) {
    assert.equal(name, "salons");
    return { listIndexes: () => ({ toArray: async () => [] }) };
  } };

  const startupModels = [
    "InventoryProduct", "InventoryTransaction", "Supplier", "StockRequest",
    "StockReport", "InventoryNotification", "InventoryWorkflowEvent", "RevokedSession", "SalonCustomer",
  ];
  const modelMethods = startupModels.map((name) => t.mock.method(mongoose.model(name), "createIndexes", async () => {
    assert.fail("Other index work must not start before the Salon owner index is verified");
  }));
  const redisConnect = t.mock.method(redis, "createClient", () => assert.fail("Redis must not start after Salon index verification fails"));
  const listen = t.mock.method(express.application, "listen", () => assert.fail("The API must not listen after Salon index verification fails"));

  await assert.rejects(startServer(), (error) => {
    assert.equal(error.code, "SALON_OWNER_INDEX_INVALID");
    assert.equal(safeStartupMessage(error), "The required Salon owner index is missing or invalid.");
    return true;
  });
  for (const method of modelMethods) assert.equal(method.mock.callCount(), 0);
  assert.equal(redisConnect.mock.callCount(), 0);
  assert.equal(listen.mock.callCount(), 0);
});

test("concurrent logout acknowledges a duplicate only when the revocation is majority-visible", async (t) => {
  const { revokeSession } = require("../src/services/sessionRevocation");
  const duplicate = Object.assign(new Error("fixture duplicate"), { code: 11000 });
  t.mock.method(RevokedSession, "updateOne", async (_filter, _change, options) => {
    assert.deepEqual(options.writeConcern, { w: "majority" });
    throw duplicate;
  });
  let visible = false;
  t.mock.method(RevokedSession, "findOne", (_filter, _selection, options) => {
    assert.deepEqual(options.readConcern, { level: "majority" });
    return { lean: async () => visible ? {} : null };
  });
  const claims = { exp: Math.floor(Date.now() / 1000) + 60 };
  await assert.rejects(revokeSession("opaque-fixture", claims), { code: 11000 });
  visible = true;
  await assert.doesNotReject(revokeSession("opaque-fixture", claims));
});


test("isolated API listeners bind only to loopback", () => {
  assert.deepEqual(apiListenOptions({ SALONSATHI_RUNTIME: "isolated", PORT: "5001" }), { port: 5001, host: "127.0.0.1" });
  assert.deepEqual(apiListenOptions({ SALONSATHI_RUNTIME: "primary", PORT: "5000" }), { port: 5000 });
  assert.deepEqual(apiListenOptions({ SALONSATHI_RUNTIME: "primary" }), { port: 5000 });
  assert.deepEqual(apiListenOptions({ SALONSATHI_RUNTIME: "isolated", PORT: "0" }), { port: 0, host: "127.0.0.1" });
  for (const PORT of ["not-a-port", "1.5", "-1", "65536", "100000"]) {
    assert.throws(() => apiListenOptions({ SALONSATHI_RUNTIME: "primary", PORT }), { code: "PORT_CONFIGURATION_INVALID" });
  }
});

test("HTTP listener starts successfully and closes its test socket", async () => {
  const listener = await listenApi(express(), { host: "127.0.0.1", port: 0 }, async () => assert.fail("Successful startup must not clean dependencies"));
  assert.equal(listener.listening, true);
  assert.equal(listener.listenerCount("error"), 0, "the temporary startup listener is removed after listening");
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
});

test("HTTP bind failure preserves only a safe OS error code and runs startup cleanup", async () => {
  const occupied = express().listen({ host: "127.0.0.1", port: 0 });
  await new Promise((resolve) => occupied.once("listening", resolve));
  const port = occupied.address().port;
  let cleanups = 0;
  try {
    await assert.rejects(
      listenApi(express(), { host: "127.0.0.1", port }, async () => { cleanups++; }),
      (error) => {
        assert.equal(error.code, "LISTENER_STARTUP_FAILED");
        assert.equal(error.listenerCode, "EADDRINUSE");
        assert.equal(error.cause?.code, "EADDRINUSE");
        assert.equal(safeStartupMessage(error), "The API listener could not start. (code: EADDRINUSE)");
        assert.doesNotMatch(safeStartupMessage(error), new RegExp(`127\\.0\\.0\\.1|${port}`));
        return true;
      },
    );
    assert.equal(cleanups, 1);
  } finally {
    await new Promise((resolve, reject) => occupied.close((error) => error ? reject(error) : resolve()));
  }
});

test("HTTP EACCES errors reject once, retain the original error, and clean up once without an unhandled event", async (t) => {
  const original = Object.assign(new Error("synthetic permission diagnostic"), { code: "EACCES" });
  const fakeListener = new EventEmitter();
  fakeListener.listen = () => queueMicrotask(() => {
    fakeListener.emit("error", original);
    fakeListener.emit("error", new Error("secondary bind error"));
  });
  t.mock.method(http, "createServer", () => fakeListener);
  let cleanups = 0;
  await assert.rejects(listenApi(express(), { host: "127.0.0.1", port: 1 }, async () => {
    cleanups += 1;
    throw new Error("synthetic cleanup failure");
  }), (error) => {
    assert.equal(error.listenerCode, "EACCES");
    assert.equal(error.cause, original);
    assert.equal(safeStartupMessage(error), "The API listener could not start. (code: EACCES)");
    assert.doesNotMatch(safeStartupMessage(error), /synthetic permission diagnostic/);
    return true;
  });
  assert.equal(cleanups, 1);
  assert.equal(fakeListener.listenerCount("error"), 0);
  assert.equal(fakeListener.listenerCount("listening"), 0);
});

test("invalid listener options reject predictably and invoke cleanup only once", async () => {
  let cleanups = 0;
  await assert.rejects(listenApi(express(), { port: -1 }, async () => { cleanups += 1; }), (error) => {
    assert.equal(error.code, "LISTENER_STARTUP_FAILED");
    assert.ok(error.cause);
    assert.equal(safeStartupMessage(error), "The API listener could not start.");
    return true;
  });
  assert.equal(cleanups, 1);
});

test("startup cleanup attempts both database and Redis disconnects even if one fails", async () => {
  const calls = [];
  await cleanupStartupDependencies({
    disconnectDatabase: async () => { calls.push("mongo"); throw new Error("private cleanup detail"); },
    disconnectCache: async () => { calls.push("redis"); },
  });
  assert.deepEqual(calls.sort(), ["mongo", "redis"]);
});

test("anonymous CSRF responses prohibit caching", () => {
  const { csrfTokenResponse } = require("../src/middleware/csrfMiddleware");
  const old = process.env.CSRF_SECRET;
  const oldRuntime = process.env.SALONSATHI_RUNTIME;
  process.env.CSRF_SECRET = "csrf-test-secret-for-response-" + "a".repeat(32);
  process.env.SALONSATHI_RUNTIME = "isolated";
  const headers = new Map();
  let token;
  try {
    csrfTokenResponse({ headers: { "x-salonsathi-session": "anonymous" }, cookies: {} }, {
      set(name, value) { headers.set(name, value); },
      cookie(name, value, options) {
        assert.equal(options.httpOnly, true);
        assert.equal(options.sameSite, "lax");
      },
      status(code) { assert.equal(code, 200); return this; },
      json(body) { token = body.csrfToken; },
    });
  } finally {
    if (old === undefined) delete process.env.CSRF_SECRET; else process.env.CSRF_SECRET = old;
    if (oldRuntime === undefined) delete process.env.SALONSATHI_RUNTIME; else process.env.SALONSATHI_RUNTIME = oldRuntime;
  }
  assert.equal(headers.get("Cache-Control"), "no-store");
  assert.equal(typeof token, "string");
});

test("listener fallback cleanup resolves both default dependency modules", async t => {
  const disconnect = t.mock.method(mongoose, "disconnect", async () => {});
  const close = t.mock.method(require("../src/config/redis"), "closeRedis", async () => {});
  await cleanupStartupDependencies();
  assert.equal(disconnect.mock.callCount(), 1);
  assert.equal(close.mock.callCount(), 1);
});
