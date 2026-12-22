const assert = require("node:assert/strict");
const test = require("node:test");
const { live, createReadinessController } = require("../src/controllers/healthController");

function response() {
  return { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}

test("liveness reports only process availability", () => {
  const res = response();
  live({}, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { success: true, status: "live" });
});

test("readiness requires both MongoDB and Redis connection states", () => {
  const readiness = createReadinessController({ getMongoReady: () => true, getRedisReady: () => false });
  const notReady = response();
  readiness({}, notReady);
  assert.equal(notReady.statusCode, 503);
  assert.deepEqual(notReady.body, { success: false, status: "not_ready" });

  const readyController = createReadinessController({ getMongoReady: () => true, getRedisReady: () => true });
  const ready = response();
  readyController({}, ready);
  assert.equal(ready.statusCode, 200);
  assert.deepEqual(ready.body, { success: true, status: "ready" });
});
