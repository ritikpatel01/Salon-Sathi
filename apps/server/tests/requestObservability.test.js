const assert = require("node:assert/strict");
const test = require("node:test");
const requestObservability = require("../src/middleware/requestObservabilityMiddleware");

test("request telemetry emits a server-generated correlation ID without URL, identity, or body data", (t) => {
  const messages = [];
  t.mock.method(console, "info", (message) => messages.push(message));
  let onFinish;
  const req = {
    method: "POST", url: "/auth/reset-password?token=sensitive", body: { password: "sensitive" },
    headers: { authorization: "Bearer sensitive", "x-request-id": "client-controlled" },
  };
  const res = { statusCode: 200, set(name, value) { this[name] = value; }, once(event, callback) { assert.equal(event, "finish"); onFinish = callback; } };
  let advanced = false;
  requestObservability(req, res, () => { advanced = true; });
  res.statusCode = 204;
  onFinish();
  assert.equal(advanced, true);
  assert.match(res["X-Request-Id"], /^[0-9a-f-]{36}$/i);
  assert.notEqual(req.requestId, "client-controlled");
  const log = JSON.parse(messages[0]);
  assert.deepEqual(Object.keys(log).sort(), ["durationMs", "event", "method", "requestId", "status"].sort());
  assert.equal(log.status, 204);
  assert.doesNotMatch(messages[0], /sensitive|reset-password|authorization|client-controlled/);
});
