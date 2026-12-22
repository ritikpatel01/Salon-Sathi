const assert = require("node:assert/strict");
const test = require("node:test");
const mongoose = require("mongoose");
const Staff = require("../src/models/Staff");
const User = require("../src/models/User");
const Salon = require("../src/models/Salon");
const RevokedSession = require("../src/models/RevokedSession");
const jwt = require("jsonwebtoken");
const { updateStaff, deleteStaff, auditStaffLinks } = require("../src/controllers/staffController");
const { protect } = require("../src/middleware/authMiddleware");

const staffId = "507f1f77bcf86cd799439011";
const userId = "507f1f77bcf86cd799439012";
const salonId = "507f1f77bcf86cd799439013";
const ownerId = "507f1f77bcf86cd799439014";
const otherSalon = "507f1f77bcf86cd799439015";
const email = "staff-fixture@example.test";

const response = () => ({
  statusCode: 200,
  status(code) { this.statusCode = code; return this; },
  set() { return this; },
  json(body) { this.body = body; return this; },
});

function staffFixture(t) {
  let state = {
    staff: { _id: staffId, salon: salonId, user: userId, email, status: "active", invitation: { status: "accepted" }, name: "Fixture" },
    user: { _id: userId, email, role: "staff", isActive: true, sessionVersion: 0, passwordRecovery: { attemptsRemaining: 2 } },
  };
  let writing = Promise.resolve();
  let failStaffSave = false;
  let unmatchedUser = false;
  let failTransactions = false;

  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "error", () => {});
  t.mock.method(Salon, "findOne", async ({ owner }) => ({ _id: owner === ownerId ? salonId : otherSalon }));
  t.mock.method(mongoose, "startSession", async () => ({
    withTransaction(callback) {
      const transaction = writing.then(async () => {
        if (failTransactions) throw Object.assign(new Error("unsupported"), { code: 20 });
        this.data = structuredClone(state);
        const result = await callback();
        state = this.data;
        return result;
      });
      writing = transaction.catch(() => {});
      return transaction;
    },
    endSession: async () => {},
  }));
  t.mock.method(Staff, "exists", () => ({ session: async () => null }));
  t.mock.method(Staff, "findOne", (filter) => ({
    async session(session) {
      const record = session?.data.staff ?? state.staff;
      if (record._id !== filter._id || record.salon !== filter.salon) return null;
      return {
        ...structuredClone(record),
        async save({ session: writeSession }) {
          assert.equal(writeSession, session);
          if (failStaffSave) throw new Error("simulated staff write failure");
          const { save, populate, ...fields } = this;
          Object.assign(record, fields);
        },
        async populate() {},
      };
    },
  }));
  t.mock.method(User, "findById", (id) => {
    assert.equal(id, userId);
    return {
      select() { return this; },
      session: async (session) => session.data.user,
      then(resolve, reject) { return Promise.resolve(state.user).then(resolve, reject); },
    };
  });
  const updates = t.mock.method(User, "updateOne", async (filter, update, { session }) => {
    const user = session.data.user;
    assert.deepEqual(filter, { _id: userId, role: "staff", email, sessionVersion: user.sessionVersion ? user.sessionVersion : { $in: [0, null] } });
    if (unmatchedUser) return { matchedCount: 0 };
    Object.assign(user, update.$set);
    delete user.passwordRecovery;
    return { matchedCount: 1 };
  });
  return {
    get state() { return state; },
    failSave: () => { failStaffSave = true; },
    unmatchUser: () => { unmatchedUser = true; },
    unsupported: () => { failTransactions = true; },
    updates,
  };
}

async function change(status, actor = ownerId) {
  const res = response();
  await updateStaff({ userId: actor, params: { id: staffId }, body: { status } }, res);
  return res;
}

test("deactivation changes both records, clears recovery, rejects old JWTs, and reactivation requires a fresh JWT", async (t) => {
  const fixture = staffFixture(t);
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "staff-activation-fixture";
  t.after(() => {
    if (previous === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previous;
  });
  t.mock.method(RevokedSession, "findOne", () => ({ lean: async () => null }));
  const authorize = async (sessionVersion) => {
    const res = response();
    const token = jwt.sign({ userId, sessionVersion }, process.env.JWT_SECRET, { expiresIn: "5m" });
    const req = { cookies: { token }, headers: {} };
    await protect(req, res, () => {});
    return { status: res.statusCode, allowed: req.userId === userId };
  };

  assert.deepEqual(await authorize(0), { status: 200, allowed: true });
  assert.equal((await change("inactive")).statusCode, 200);
  assert.equal(fixture.state.staff.status, "inactive");
  assert.equal(fixture.state.user.isActive, false);
  assert.equal(fixture.state.user.passwordRecovery, undefined);
  assert.deepEqual(await authorize(0), { status: 401, allowed: false });

  const repeated = response();
  await deleteStaff({ userId: ownerId, params: { id: staffId } }, repeated);
  assert.equal(repeated.statusCode, 200);
  assert.equal(fixture.updates.mock.callCount(), 1);

  assert.equal((await change("active")).statusCode, 200);
  assert.equal(fixture.state.staff.status, "active");
  assert.equal(fixture.state.user.isActive, true);
  assert.equal(fixture.state.user.sessionVersion, 2);
  assert.deepEqual(await authorize(0), { status: 401, allowed: false });
  assert.deepEqual(await authorize(2), { status: 200, allowed: true });
});

test("only an owner can persist an explicit inventory permission change through the staff update path", async (t) => {
  const fixture = staffFixture(t);
  const res = response();
  await updateStaff({ userId: ownerId, params: { id: staffId }, body: { permissions: { inventoryManagement: true } } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(fixture.state.staff.permissions, { inventoryManagement: true });
  assert.deepEqual(res.body.staff.permissions, { inventoryManagement: true });
});

test("a failed staff write rolls back the account change in the transaction fixture", async (t) => {
  const fixture = staffFixture(t);
  fixture.failSave();
  const before = structuredClone(fixture.state);
  assert.equal((await change("inactive")).statusCode, 500);
  assert.equal(fixture.updates.mock.callCount(), 1);
  assert.deepEqual(fixture.state, before);
});

test("a linked user update matching zero documents fails without a staff write", async (t) => {
  const fixture = staffFixture(t);
  fixture.unmatchUser();
  const before = structuredClone(fixture.state);
  assert.equal((await change("inactive")).statusCode, 409);
  assert.deepEqual(fixture.state, before);
});

test("wrong-role, wrong-email, missing linked users and cross-salon owners cannot change a staff account", async (t) => {
  const fixture = staffFixture(t);
  const original = structuredClone(fixture.state.user);
  for (const invalidUser of [null, { ...original, role: "customer" }, { ...original, email: "other@example.test" }]) {
    fixture.state.user = invalidUser;
    assert.equal((await change("inactive")).statusCode, 409);
    assert.equal(fixture.state.staff.status, "active");
  }
  fixture.state.user = original;
  assert.equal((await change("inactive", otherSalon)).statusCode, 404);
  assert.equal(fixture.updates.mock.callCount(), 0);
});

test("status drift never auto-reactivates and a deactivation reconciles an already-inactive profile", async (t) => {
  const fixture = staffFixture(t);
  fixture.state.staff.status = "inactive";
  assert.equal((await change("active")).statusCode, 409);
  assert.equal(fixture.state.staff.status, "inactive");
  const res = response();
  await deleteStaff({ userId: ownerId, params: { id: staffId } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(fixture.state.user.isActive, false);
  assert.equal(fixture.state.user.sessionVersion, 1);
});

test("opposing concurrent status changes preserve the invariant in the serialized transaction fixture", async (t) => {
  const fixture = staffFixture(t);
  const results = await Promise.all([change("inactive"), change("active"), change("inactive")]);
  assert.deepEqual(results.map((res) => res.statusCode), [200, 200, 200]);
  assert.equal(fixture.state.staff.status, "inactive");
  assert.equal(fixture.state.user.isActive, false);
  assert.equal(fixture.state.user.sessionVersion, 3);
});

test("unsupported transaction topology fails closed", async (t) => {
  const fixture = staffFixture(t);
  fixture.unsupported();
  const before = structuredClone(fixture.state);
  assert.equal((await change("inactive")).statusCode, 503);
  assert.equal(fixture.updates.mock.callCount(), 0);
  assert.deepEqual(fixture.state, before);
});

function mockAuditSnapshot(t, source, onProfilesRead = () => {}) {
  let snapshotSession;
  t.mock.method(mongoose, "startSession", async () => ({
    async withTransaction(callback, options) {
      assert.deepEqual(options, { readConcern: { level: "snapshot" }, readPreference: "primary" });
      snapshotSession = this;
      this.snapshot = structuredClone(source);
      return callback();
    },
    endSession: async () => {},
  }));
  t.mock.method(Salon, "findOne", (filter) => {
    assert.deepEqual(filter, { owner: ownerId });
    return { session: async (session) => {
      assert.equal(session, snapshotSession);
      return { _id: salonId };
    } };
  });
  t.mock.method(Staff, "find", (filter) => {
    assert.deepEqual(filter, { salon: salonId });
    return {
      select() { return this; }, sort() { return this; }, limit() { return this; },
      session(session) {
        assert.equal(session, snapshotSession);
        return { lean: async () => {
          onProfilesRead();
          return [session.snapshot.staff];
        } };
      },
    };
  });
  t.mock.method(User, "find", (filter) => {
    assert.deepEqual(filter, { _id: { $in: [userId] } });
    return { select() { return this; }, session: async (session) => {
      assert.equal(session, snapshotSession);
      return [User.hydrate(session.snapshot.user)];
    } };
  });
  t.mock.method(Staff, "aggregate", () => ({ session: async (session) => {
    assert.equal(session, snapshotSession);
    return [];
  } }));
  t.mock.method(User, "updateOne", async () => assert.fail("The identity audit must not write"));
}

test("the owner identity audit reports scoped issues using only snapshot reads", async (t) => {
  mockAuditSnapshot(t, {
    staff: { _id: staffId, user: userId, email, status: "active" },
    user: { _id: userId, email, role: "staff", isActive: false },
  });
  const res = response();
  await auditStaffLinks({ userId: ownerId, query: {} }, res);
  assert.deepEqual(res.body, { success: true, scanned: 1, issues: [{ staffId, code: "STAFF_STATUS_MISMATCH" }], nextCursor: null });
});

test("an audit cannot mix profile and user state across a concurrent change and honors legacy active defaults", async (t) => {
  const source = {
    staff: { _id: staffId, user: userId, email, status: "active" },
    user: { _id: userId, email, role: "staff" },
  };
  mockAuditSnapshot(t, source, () => {
    source.staff.status = "inactive";
    source.user.isActive = false;
  });
  const res = response();
  await auditStaffLinks({ userId: ownerId, query: {} }, res);
  assert.equal(source.staff.status, "inactive");
  assert.deepEqual(res.body, { success: true, scanned: 1, issues: [], nextCursor: null });
});

test("staff activation and deactivation advance missing and null legacy session generations", async (t) => {
  const fixture = staffFixture(t);
  delete fixture.state.user.sessionVersion;
  assert.equal((await change("inactive")).statusCode, 200);
  assert.equal(fixture.state.user.sessionVersion, 1);
  fixture.state.user.sessionVersion = null;
  assert.equal((await change("active")).statusCode, 200);
  assert.equal(fixture.state.user.sessionVersion, 1);
});
