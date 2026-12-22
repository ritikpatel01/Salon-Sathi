const assert = require("node:assert/strict");
const test = require("node:test");
const bcrypt = require("bcryptjs");
const User = require("../src/models/User");
const Staff = require("../src/models/Staff");
const Salon = require("../src/models/Salon");
const RevokedSession = require("../src/models/RevokedSession");
const { loginUser, logoutUser } = require("../src/controllers/authController");
const { protect } = require("../src/middleware/authMiddleware");
const { generateCsrfToken, doubleCsrfProtection } = require("../src/middleware/csrfMiddleware");
const { authCookieName, csrfCookieName } = require("../src/config/sessionCookies");

const sessionHeader = "x-salonsathi-session";
const request = (cookies, scope, csrf) => ({
  cookies: { ...cookies },
  headers: {
    ...(scope && { [sessionHeader]: scope }),
    ...(csrf && { "x-csrf-token": csrf }),
  },
  method: "POST",
});

function response(jar) {
  return {
    statusCode: 200,
    cookie(name, value) { jar[name] = value; },
    clearCookie(name) { delete jar[name]; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
  };
}

function checkCsrf(req, jar) {
  return new Promise((resolve) => doubleCsrfProtection(req, response(jar), (error) => resolve(error)));
}

test("staff and owner logins in one cookie jar keep separate identities and CSRF sessions", async (t) => {
  const overrides = { JWT_SECRET: "unit-test-jwt", CSRF_SECRET: "unit-test-csrf", PORT: "5000" };
  const original = Object.fromEntries(Object.keys(overrides).map((key) => [key, process.env[key]]));
  Object.assign(process.env, overrides);
  t.after(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const people = [
    { _id: "507f1f77bcf86cd799439011", email: "staff@example.test", role: "staff", isActive: true, sessionVersion: 0 },
    { _id: "507f1f77bcf86cd799439012", email: "owner@example.test", role: "salonOwner", isActive: true, sessionVersion: 0 },
  ];
  t.mock.method(User, "findOne", ({ email }) => ({ select: async () => people.find((user) => user.email === email) }));
  t.mock.method(User, "findById", (id) => ({ select: async () => people.find((user) => user._id === id) }));
  t.mock.method(bcrypt, "compare", async () => true);
  t.mock.method(Staff, "find", () => ({
    select() { return this; }, limit() { return this; },
    lean: async () => [{ _id: "staff-profile", salon: "salon-id", user: people[0]._id, email: people[0].email, status: "active" }],
  }));
  t.mock.method(Salon, "exists", async () => true);
  const revoked = new Set();
  let revocationStoreUnavailable = false;
  t.mock.method(RevokedSession, "findOne", ({ _id }) => ({ lean: async () => revoked.has(_id) }));
  t.mock.method(RevokedSession, "updateOne", async ({ _id }, update) => {
    if (revocationStoreUnavailable) throw new Error("fixture storage outage");
    assert.match(_id, /^[a-f0-9]{64}$/);
    assert.ok(update.$setOnInsert.expiresAt > new Date());
    revoked.add(_id);
  });

  const jar = {};
  const signIn = async (user) => {
    const csrf = generateCsrfToken(request(jar, "anonymous"), response(jar));
    const req = request(jar, "anonymous", csrf);
    assert.equal(await checkCsrf(req, jar), undefined);
    req.body = { email: user.email, password: "fixture-password" };
    const res = response(jar);
    await loginUser(req, res);
    assert.equal(res.statusCode, 200);
    return res.body;
  };

  const staff = await signIn(people[0]);
  const owner = await signIn(people[1]);
  assert.notEqual(staff.sessionScope, owner.sessionScope);
  assert.ok(jar[authCookieName(staff.sessionScope)] && jar[authCookieName(owner.sessionScope)]);

  for (const [login, expected] of [[staff, people[0]], [owner, people[1]]]) {
    const req = request(jar, login.sessionScope, login.csrfToken);
    assert.equal(await checkCsrf(req, jar), undefined);
    const res = response(jar);
    await protect(req, res, () => {});
    assert.equal(req.userId, expected._id);
  }

  const wrongCsrf = await checkCsrf(request(jar, staff.sessionScope, owner.csrfToken), jar);
  assert.equal(wrongCsrf.code, "EBADCSRFTOKEN");
  const scopeCookie = authCookieName(staff.sessionScope);
  const originalStaffCookie = jar[scopeCookie];
  jar[scopeCookie] = jar[authCookieName(owner.sessionScope)];
  const copied = response(jar);
  await protect(request(jar, staff.sessionScope), copied, () => assert.fail("Wrong scope accepted"));
  assert.equal(copied.statusCode, 401);
  jar[scopeCookie] = originalStaffCookie;

  const otherOwnerTab = await signIn(people[1]);
  const oldOwnerRequest = request(jar, owner.sessionScope);
  revocationStoreUnavailable = true;
  const failedLogout = response(jar);
  await logoutUser(request(jar, owner.sessionScope, owner.csrfToken), failedLogout);
  assert.equal(failedLogout.statusCode, 503);
  assert.ok(jar[authCookieName(owner.sessionScope)]);
  revocationStoreUnavailable = false;
  const logout = response(jar);
  await logoutUser(request(jar, owner.sessionScope, owner.csrfToken), logout);
  const replay = response(jar);
  await protect(oldOwnerRequest, replay, () => assert.fail("Signed-out session was accepted"));
  assert.equal(replay.statusCode, 401);
  const otherOwnerRequest = request(jar, otherOwnerTab.sessionScope);
  await protect(otherOwnerRequest, response(jar), () => {});
  assert.equal(otherOwnerRequest.userId, people[1]._id);
  assert.equal(logout.body.sessionScope, null);
  assert.equal(jar[authCookieName(owner.sessionScope)], undefined);
  assert.equal(jar[csrfCookieName(owner.sessionScope)], undefined);
  assert.equal(await checkCsrf(request(jar, staff.sessionScope, staff.csrfToken), jar), undefined);
  const staffRequest = request(jar, staff.sessionScope);
  await protect(staffRequest, response(jar), () => {});
  assert.equal(staffRequest.userId, people[0]._id);
});
