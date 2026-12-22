const { EventEmitter } = require("node:events");
const assert = require("node:assert/strict");
const test = require("node:test");
const { lifecycle, signals } = require("../src/bootstrap/lifecycle");
const { startupPolicy } = require("../src/bootstrap/startupPolicy");
const { startApplication } = require("../src/bootstrap/startApplication");
const { workerManager } = require("../src/workers/workerManager");
const primary = startupPolicy({ SALONSATHI_RUNTIME: "primary" });
const isolated = startupPolicy({ SALONSATHI_RUNTIME: "isolated" });

function fixture(t, failAt) {
  const previous = process.env.SALONSATHI_RUNTIME;
  process.env.SALONSATHI_RUNTIME = "primary";
  t.after(() => {
    if (previous === undefined) delete process.env.SALONSATHI_RUNTIME;
    else process.env.SALONSATHI_RUNTIME = previous;
  });
  const calls = [];
  function record(name) {
    calls.push(name);
    if (name === failAt) throw new Error("fixture " + name);
  }
  const close = name => () => record(name);
  let connected = true;
  let health;
  const deps = {
    mongo: close("mongo"), disconnect: close("disconnect"), mongoReady: () => connected,
    redis: close("redis"), closeRedis: close("quit"), redisReady: () => connected, verify: close("verify"),
    booking: { verifyBookingStorage: async () => true, storageReady: () => true, setExpiryProbe() {} },
    limiters: async () => close("limiters"), media: () => close("media"), email: () => close("email"),
    workers: () => ({ start: close("workers"), stop: close("stop"), status: () => ({ healthy: true }) }),
    app: h => { health = h; record("app"); return {}; },
  };
  const listen = async () => {
    record("listen");
    assert.equal(health.ready(), false);
    return { close(done) { record("close"); done(); } };
  };
  return { calls, start: () => startApplication(primary, {}, listen, () => false, deps),
    ready: () => health?.ready() ?? false, disconnect() { connected = false; } };
}

for (const point of ["mongo", "verify", "redis", "app", "listen", "workers"]) {
  test("partial failure releases acquired resources at " + point, async t => {
    const f = fixture(t, point);
    await assert.rejects(f.start(), new RegExp("fixture " + point));
    assert.equal(f.ready(), false);
    assert.equal(f.calls.at(-1), "disconnect");
    if (f.calls.includes("redis")) assert.equal(f.calls.at(-2), "quit");
    if (point === "workers") {
      assert.ok(f.calls.includes("close"));
      assert.ok(f.calls.includes("stop"));
    } else assert.ok(!f.calls.includes("workers"));
  });
}

test("readiness follows dependencies and shutdown drains before releasing stores once", async t => {
  const f = fixture(t);
  const app = await f.start();
  assert.equal(f.ready(), true);
  assert.equal(app.components().bookingExpiry.healthy, true);
  f.disconnect();
  assert.equal(f.ready(), false);
  const stopping = app.stop();
  assert.equal(stopping, app.stop());
  await stopping;
  assert.deepEqual(f.calls.slice(-7), ["stop", "close", "email", "media", "limiters", "quit", "disconnect"]);
});

test("invalid transitions and timeouts fail closed after stopping scheduling", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const life = lifecycle({ timeout: 20 });
  assert.throws(() => life.advance("READY"));
  let stopped = false;
  life.own(() => { stopped = true; return new Promise(() => {}); }, true);
  const result = assert.rejects(life.stop(), { code: "CLEANUP_FAILED" });
  await Promise.resolve();
  assert.ok(stopped);
  t.mock.timers.tick(21);
  await result;
  assert.equal(life.state, "FAILED");
});

test("cleanup failures are reported after all release functions run", async () => {
  const life = lifecycle();
  let released = false;
  life.own(() => { released = true; });
  life.own(() => { throw new Error("fixture"); });
  await assert.rejects(life.stop(), { code: "CLEANUP_FAILED" });
  assert.ok(released);
});

for (const signal of ["SIGINT", "SIGTERM", "SIGUSR2"]) {
  test(signal + " handles repeated signals once and removes all handlers", async () => {
    const host = new EventEmitter();
    const calls = [];
    host.exit = code => calls.push(code);
    host.kill = (_, name) => calls.push(name);
    signals(Promise.resolve({ stop: async () => calls.push("stop") }), host);
    host.emit(signal);
    host.emit(signal);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, ["stop", signal === "SIGUSR2" ? signal : 0]);
    assert.deepEqual(host.eventNames(), []);
  });
}

test("primary retains both responsibilities and local workers default to zero", async () => {
  for (const [policy, storage, expected] of [[primary, true, ["cleanup", "expiry"]], [primary, false, ["cleanup"]],
    [isolated, true, []], [startupPolicy({ SALONSATHI_RUNTIME: "isolated", SALONSATHI_BOOKING_EXPIRY_ENABLED: "true" }), true, ["expiry"]]]) {
    const started = [];
    const stopped = [];
    const factory = name => () => ({ start: () => started.push(name), healthy: () => true, stop: () => stopped.push(name) });
    const manager = workerManager(policy, storage, { cleanup: factory("cleanup"), bookingExpiry: factory("expiry") });
    assert.equal(manager.status("bookingExpiry").healthy, false);
    manager.start();
    assert.throws(manager.start);
    assert.deepEqual(started, expected);
    assert.equal(manager.status("bookingExpiry").healthy, expected.includes("expiry"));
    await Promise.all([manager.stop(), manager.stop()]);
    assert.deepEqual(stopped, expected);
    assert.equal(manager.status("bookingExpiry").healthy, false);
  }
});

test("expiry health requires a successful scan and recovers after a failed scan with fake timers", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let runs = 0;
  const worker = require("../src/services/bookingExpiry").createBookingExpiryWorker({
    policy: primary, report() {}, load: async () => {
      if (++runs === 1) throw new Error("fixture");
      return { rows: [], now: new Date() };
    },
  });
  worker.start();
  assert.throws(worker.start);
  t.mock.timers.tick(0);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(worker.healthy(), false);
  t.mock.timers.tick(30000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(worker.healthy(), true);
  await worker.stop();
  t.mock.timers.tick(60000);
  assert.equal(runs, 2);
  assert.equal(worker.healthy(), false);
});

test("cleanup drains in-flight fake task and schedules no more work", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let complete;
  let tasks = 0;
  const { createCleanupWorker } = require("../src/services/cloudinaryCleanup");
  assert.throws(() => createCleanupWorker(isolated));
  const worker = createCleanupWorker(primary, () => {
    tasks++;
    return new Promise(resolve => { complete = resolve; });
  });
  worker.start();
  assert.throws(worker.start);
  t.mock.timers.tick(30000);
  const drain = worker.stop();
  complete(true);
  await drain;
  t.mock.timers.tick(60000);
  assert.equal(tasks, 1);
  assert.equal(worker.healthy(), false);
});

test("binding fails before any worker starts and failure cleanup does not expose raw listener diagnostics", async t => {
  const listener = new EventEmitter();
  listener.listen = () => queueMicrotask(() => listener.emit("error", Object.assign(new Error("fixture private"), { code: "EADDRINUSE" })));
  t.mock.method(require("node:http"), "createServer", () => listener);
  let releases = 0;
  await assert.rejects(require("../src/server").listenApi({}, { port: 0 }, async () => { releases++; }), error => {
    assert.equal(error.listenerCode, "EADDRINUSE");
    assert.doesNotMatch(error.message, /fixture private/);
    return true;
  });
  assert.equal(releases, 1);
});
