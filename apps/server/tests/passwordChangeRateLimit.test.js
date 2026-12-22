const assert = require("node:assert/strict");
const test = require("node:test");
const { rateLimit } = require("express-rate-limit");

let failRedisCommands = false;
const { initializeLimiters } = require("../src/middleware/rateLimitMiddleware");
test.before(async () => {
  const policy = require("../src/bootstrap/startupPolicy").startupPolicy({ SALONSATHI_RUNTIME: "primary" });
  await initializeLimiters(policy, async () => {
    if (failRedisCommands) throw new Error("offline Redis failure fixture");
    return "offline-script-sha";
  });
});
const {
  passwordChangeLimiter,
  passwordChangeIpLimiter,
  passwordChangeIpLimiterPolicy,
  passwordChangeAccountLimiterPolicy,
  passwordChangeAccountRateLimitKey,
} = require("../src/middleware/rateLimitMiddleware");


const { protect } = require("../src/middleware/authMiddleware");
const { changePassword } = require("../src/controllers/authController");
const authRoutes = require("../src/routes/authRoutes");

const ownerA = "507f1f77bcf86cd799439011";
const ownerB = "507f191e810c19729de860ea";

function makeRequest({ userId, ip, bodyUserId } = {}) {
  return {
    ...(userId && { userId }), ip: ip || "192.0.2.1", method: "POST",
    originalUrl: "/api/auth/change-password", url: "/api/auth/change-password",
    headers: {}, socket: { remoteAddress: ip || "192.0.2.1" },
    app: { get: () => false }, body: { userId: bodyUserId, password: "must-not-be-a-key" },
  };
}

function invoke(middleware, req) {
  return new Promise((resolve) => {
    const response = {
      statusCode: 200, headers: {},
      set(name, value) { this.headers[name] = value; return this; },
      setHeader(name, value) { this.headers[name] = value; return this; },
      append(name, value) { this.headers[name] = this.headers[name] ? `${this.headers[name]}, ${value}` : value; return this; },
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; resolve({ next: false, response: this }); return this; },
    };
    middleware(req, response, (error) => resolve({ next: !error, error, response }));
  });
}

test("password-change account limiter uses authenticated IDs only and preserves the five-per-15-minute policy", async () => {
  assert.equal(passwordChangeAccountLimiterPolicy.limit, 5);
  assert.equal(passwordChangeAccountLimiterPolicy.windowMs, 15 * 60 * 1000);
  assert.equal(passwordChangeAccountLimiterPolicy.passOnStoreError, false);

  const limiter = rateLimit(passwordChangeAccountLimiterPolicy);
  for (let attempt = 0; attempt < 5; attempt++) {
    const result = await invoke(limiter, makeRequest({ userId: ownerA, ip: `192.0.2.${attempt + 1}`, bodyUserId: ownerB }));
    assert.equal(result.next, true, result.error?.stack || JSON.stringify(result.response.body));
  }
  const blocked = await invoke(limiter, makeRequest({ userId: ownerA, ip: "198.51.100.99", bodyUserId: ownerB }));
  assert.equal(blocked.response.statusCode, 429);

  const independent = await invoke(limiter, makeRequest({ userId: ownerB, ip: "198.51.100.99", bodyUserId: ownerA }));
  assert.equal(independent.next, true);
  assert.equal(passwordChangeAccountRateLimitKey(makeRequest({ userId: ownerA, bodyUserId: ownerB })), `account:${ownerA}`);
  assert.equal(passwordChangeAccountRateLimitKey(makeRequest({ userId: ownerB, bodyUserId: ownerA })), `account:${ownerB}`);
  assert.doesNotMatch(passwordChangeAccountRateLimitKey(makeRequest({ userId: ownerA, bodyUserId: ownerB })), /password|must-not-be-a-key|token/i);
  assert.throws(() => passwordChangeAccountRateLimitKey(makeRequest({ bodyUserId: ownerA })), /Authenticated identity/);
  const missingIdentity = await invoke(passwordChangeLimiter, makeRequest({ bodyUserId: ownerA }));
  assert.ok(missingIdentity.error, "missing identity must fail before a Redis increment or controller continuation");
  assert.equal(missingIdentity.next, false);
});

test("the existing IP limit remains independent of authenticated account identity", async () => {
  assert.equal(passwordChangeIpLimiterPolicy.limit, 5);
  assert.equal(passwordChangeIpLimiterPolicy.windowMs, 15 * 60 * 1000);
  const limiter = rateLimit(passwordChangeIpLimiterPolicy);
  for (let attempt = 0; attempt < 5; attempt++) {
    const result = await invoke(limiter, makeRequest({ userId: attempt % 2 ? ownerA : ownerB, ip: "192.0.2.30" }));
    assert.equal(result.next, true, result.error?.stack || JSON.stringify(result.response.body));
  }
  const blocked = await invoke(limiter, makeRequest({ userId: ownerB, ip: "192.0.2.30" }));
  assert.equal(blocked.response.statusCode, 429);
  assert.equal((await invoke(limiter, makeRequest({ userId: ownerA, ip: "198.51.100.30" }))).next, true);
});

test("password-change route authenticates before both limits, validation, and controller", async () => {
  const route = authRoutes.stack.find((layer) => layer.route?.path === "/change-password").route;
  const handlers = route.stack.map((layer) => layer.handle);
  assert.deepEqual(handlers.slice(0, 3), [protect, passwordChangeIpLimiter, passwordChangeLimiter]);
  assert.equal(handlers.at(-1), changePassword);

  const req = { headers: {}, cookies: {}, method: "POST", originalUrl: "/api/auth/change-password" };
  const response = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  let reachedNext = false;
  await protect(req, response, () => { reachedNext = true; });
  assert.equal(response.statusCode, 401);
  assert.equal(reachedNext, false);
});

test("production Redis limits fail closed on store errors", async () => {
  assert.equal(passwordChangeAccountLimiterPolicy.passOnStoreError, false);
  assert.equal(passwordChangeIpLimiterPolicy.passOnStoreError, false);
  failRedisCommands = true;
  const result = await invoke(passwordChangeLimiter, makeRequest({ userId: ownerA }));
  failRedisCommands = false;
  assert.ok(result.error);
  assert.equal(result.next, false);
});
