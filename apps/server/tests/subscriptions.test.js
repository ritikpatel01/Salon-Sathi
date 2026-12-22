const assert = require("node:assert/strict");
const test = require("node:test");
const { createHash, randomUUID } = require("node:crypto");
const jwt = require("jsonwebtoken");
const { Types } = require("mongoose");
const Salon = require("../src/models/Salon");
const SalonSubscription = require("../src/models/SalonSubscription");
const User = require("../src/models/User");
const RevokedSession = require("../src/models/RevokedSession");
const { authAudience, authCookieName } = require("../src/config/sessionCookies");
const { doubleCsrfProtection, generateCsrfToken } = require("../src/middleware/csrfMiddleware");
const settings = require("../src/config/subscriptions");
const { DAY_MS, availablePlans, readPlanVersion, subscriptionConfig } = settings;
const { advanceSubscription, lifecycleAt, startTrial, trialEligibility } = require("../src/services/subscriptions");
const router = require("../src/routes/subscriptionRoutes");

const now = new Date("2031-03-01T18:20:30.123Z");
const salonId = new Types.ObjectId();
const otherSalonId = new Types.ObjectId();
const owner = new Types.ObjectId();
const otherOwner = new Types.ObjectId();
const staff = new Types.ObjectId();
const ownerWithoutSalon = new Types.ObjectId();
const invalidSalonOwner = new Types.ObjectId();
const signingKey = "offline-subscription-signing-key";
const same = (a, b) => String(a) === String(b);
const query = (read) => ({
  select() { return this; }, read() { return this; }, readConcern() { return this; },
  async lean() { return read(); },
  then(resolve, reject) { return this.lean().then(resolve, reject); },
});

function environment(t, enabled = true) {
  const settings = {
    SALONSATHI_BILLING_ENABLED: enabled ? "true" : undefined,
    SALONSATHI_TRIAL_ELIGIBLE_SALONS: String(salonId),
    SALONSATHI_TRIAL_ENROLLMENT_ENABLED: "true",
    SALONSATHI_TRIAL_PLAN: "starter",
    SALONSATHI_TRIAL_PLAN_VERSION: "1",
    JWT_SECRET: signingKey,
    CSRF_SECRET: "offline-subscription-csrf-fixture-value",
  };
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  const apply = (values) => {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  apply(settings);
  t.after(() => apply(previous));
  t.mock.timers.enable({ apis: ["Date"], now });
}

function invoke(method, url, { userId = owner, csrf = true, body = {}, query: params = {} } = {}) {
  return new Promise((resolve, reject) => {
    const headers = {};
    const cookies = userId ? { [authCookieName()]: jwt.sign({
      userId: String(userId), aud: authAudience(), sessionVersion: 0,
    }, signingKey, { expiresIn: "5m" }) } : {};
    const req = { method, url, query: params, body, headers, cookies };
    const result = { status: 200, headers: {} };
    const res = {
      status(code) { result.status = code; return this; },
      set(key, value) { result.headers[key] = value; return this; },
      cookie(key, value) { cookies[key] = value; return this; },
      json(data) { resolve({ ...result, data }); },
    };
    if (csrf && method === "POST") headers["x-csrf-token"] = generateCsrfToken(req, res);
    doubleCsrfProtection(req, res, (error) => {
      if (error) return resolve({ status: error.statusCode, data: { code: error.code } });
      router(req, res, (routeError) => routeError ? reject(routeError) : resolve({ status: 404 }));
    });
  });
}

function fixture(t, { enabled = true, concurrent = false, approved = true, failure } = {}) {
  environment(t, enabled);
  const text = "Offline test fixture only.";
  const decision = {
    approved: true, existingSalonVerified: true, revoked: false,
    id: "fixture-decision", policyVersion: "fixture-policy",
    salonId: String(salonId), ownerId: String(owner),
    planCode: "starter", planVersion: 1, durationDays: 14,
    terms: { version: "fixture-terms", retained: true, text, digest: createHash("sha256").update(text).digest("hex") },
  };
  if (approved) t.mock.method(settings, "approvedTrialFor", () => decision);
  let revoked = false;
  let duplicateRaces = 0;
  let inserts = 0;
  const salons = [
    { _id: salonId, owner, isProfileComplete: true }, // legacy owner
    { _id: otherSalonId, owner: otherOwner, onboardingCompleted: true }, // newly onboarded owner
    { _id: "invalid-id", owner: invalidSalonOwner, onboardingCompleted: true },
  ];
  const records = new Map();
  const salonReads = t.mock.method(Salon, "findOne", (filter) => query(() => {
    assert.deepEqual(Object.keys(filter), ["owner"]);
    return salons.find((salon) => same(salon.owner, filter.owner)) ?? null;
  }));
  t.mock.method(User, "findById", (id) => query(() => ({ role: same(id, staff) ? "staff" : "salonOwner", isActive: true })));
  t.mock.method(RevokedSession, "findOne", () => query(() => revoked));
  const reads = t.mock.method(SalonSubscription, "findById", (id) => query(() => {
    const record = records.get(String(id));
    return record ? { ...record } : null;
  }));
  const writes = t.mock.method(SalonSubscription, "findOneAndUpdate", (filter, update, options) => query(async () => {
    const id = String(filter._id);
    assert.equal(options.upsert, true);
    if (failure === "before") throw new Error("private storage failure");
    assert.deepEqual(Object.keys(filter), ["_id"]);
    assert.deepEqual(Object.keys(update), ["$setOnInsert"]);
    assert.equal(options.timestamps, false);
    assert.equal(options.writeConcern.w, "majority");
    const existing = records.get(id);
    if (concurrent && !existing) {
      await new Promise((resolve) => setImmediate(resolve));
      if (records.has(id)) {
        duplicateRaces += 1;
        throw Object.assign(new Error("fixture duplicate"), { code: 11000 });
      }
    }
    if (existing) return { ...existing };
    const record = { _id: filter._id, ...update.$setOnInsert };
    await new SalonSubscription(record).validate();
    // A competing save may win while this fixture awaits validation.
    if (records.has(id)) {
      duplicateRaces += 1;
      throw Object.assign(new Error("fixture duplicate"), { code: 11000 });
    }
    inserts += 1;
    records.set(id, record);
    if (failure === "after") throw new Error("acknowledgement lost");
    return { ...record };
  }));
  return { decision, records, salons, reads, writes, salonReads, revoke: () => { revoked = true; },
    insertCount: () => inserts, raceCount: () => duplicateRaces };
}

test("catalogue versions preserve historical terms and select the available version at an effective date", () => {
  const starter = readPlanVersion("starter", 1);
  const plans = availablePlans(now);
  assert.deepEqual(plans.map(({ priceMinor, activeStaffLimit }) => [priceMinor, activeStaffLimit]), [[49900, 3], [99900, 10], [199900, 30]]);
  assert.ok(plans.every(({ priceMinor, currency, provisional }) => Number.isSafeInteger(priceMinor) && currency === "NPR" && provisional));
  assert.ok(Object.isFrozen(starter) && Object.isFrozen(starter.entitlements));
  assert.equal(readPlanVersion("unknown", 1), null);
  const next = { ...starter, version: 2, priceMinor: 59900, effectiveFrom: now.toISOString(), effectiveUntil: "2031-05-01T00:00:00Z" };
  const catalogue = [starter, next];
  assert.deepEqual(availablePlans(new Date(now - 1), catalogue), [starter]);
  assert.deepEqual(availablePlans(now, catalogue), [next]);
  assert.deepEqual(availablePlans(new Date(next.effectiveUntil), catalogue), []);
  assert.deepEqual(availablePlans(now, [starter, { ...next, active: false }]), []);
  assert.equal(readPlanVersion("starter", 1, catalogue).priceMinor, 49900);
});

const request = (offer = {}) => ({
  acceptedTerms: true, requestId: randomUUID(),
  termsVersion: offer.termsVersion ?? "fixture-terms", offerVersion: offer.offerVersion ?? "0".repeat(64),
});
const post = (body, options = {}) => invoke("POST", "/trial", { ...options, body });

async function reviewOffer() {
  const { data } = await invoke("GET", "/current");
  assert.equal(data.trialEligibility.eligible, true);
  assert.equal(data.trialOffer.plan.code, "starter");
  assert.equal(data.trialOffer.plan.version, 1);
  assert.equal(data.trialOffer.termsText, "Offline test fixture only.");
  assert.doesNotMatch(JSON.stringify(data), /fixture-decision|fixture-policy|termsDigest|trialStartedBy/);
  return request(data.trialOffer);
}

test("independent strict gates and exact plan configuration have no defaults that authorize trials", () => {
  const empty = subscriptionConfig({});
  assert.equal(empty.enabled, false);
  assert.equal(empty.trialEnrollmentEnabled, false);
  assert.equal(empty.trialPlan, null);
  for (const value of ["TRUE", "true ", "1", true, "", undefined]) {
    const config = subscriptionConfig({ SALONSATHI_BILLING_ENABLED: value, SALONSATHI_TRIAL_ENROLLMENT_ENABLED: value });
    assert.equal(config.enabled, false);
    assert.equal(config.trialEnrollmentEnabled, false);
  }
  for (const version of ["0", "01", "1.0", " 1", "1e0", "999", undefined]) {
    assert.equal(subscriptionConfig({ SALONSATHI_TRIAL_PLAN: "starter", SALONSATHI_TRIAL_PLAN_VERSION: version }).trialPlan, null);
  }
  for (const list of [undefined, "", String(salonId) + ",*", "," + salonId, [salonId, salonId].join(",")]) {
    assert.equal(subscriptionConfig({ SALONSATHI_TRIAL_ELIGIBLE_SALONS: list }).candidateSalons.size, 0);
  }
});

test("billing off blocks catalogue and enrollment independently of the trial switch", async (t) => {
  const f = fixture(t, { enabled: false });
  const result = await invoke("GET", "/current");
  assert.equal(result.headers["Cache-Control"], "private, no-store");
  assert.equal(result.data.billingEnabled, false);
  assert.equal(result.data.subscription, null);
  assert.equal(result.data.trialOffer, null);
  for (const path of ["/plans", "/plans/starter/1"]) assert.equal((await invoke("GET", path)).data.code, "BILLING_DISABLED");
  assert.equal((await post(request())).data.code, "BILLING_DISABLED");
  assert.equal(f.reads.mock.callCount(), 0);
  assert.equal(f.writes.mock.callCount(), 0);
});

test("billing alone permits owner reads but cannot authorize enrollment", async (t) => {
  const f = fixture(t);
  delete process.env.SALONSATHI_TRIAL_ENROLLMENT_ENABLED;
  assert.equal((await invoke("GET", "/current")).data.trialEnrollmentEnabled, false);
  assert.equal((await post(request())).data.code, "ENROLLMENT_DISABLED");
  assert.equal((await invoke("GET", "/plans")).data.plans.length, 3);
  assert.equal((await invoke("GET", "/plans/starter/1")).data.plan.priceMinor, 49900);
  assert.equal((await invoke("GET", "/plans/starter/0")).status, 400);
  assert.equal((await invoke("GET", "/plans/starter/99")).status, 404);
  assert.equal((await invoke("POST", "/plans")).status, 404);
  assert.equal(f.writes.mock.callCount(), 0);
});

test("an allowlist and both switches cannot supply historical approval", async (t) => {
  const f = fixture(t, { approved: false });
  process.env.SALONSATHI_TRIAL_ELIGIBLE_SALONS = [salonId, otherSalonId].join(",");
  for (const userId of [owner, otherOwner]) {
    assert.equal((await post(request(), { userId })).data.code, "ELIGIBILITY_UNCONFIRMED");
  }
  assert.equal(f.writes.mock.callCount(), 0);
});

test("legacy onboarding, explicit approval, retained terms and exact plan must all agree", async (t) => {
  const f = fixture(t);
  const salon = f.salons[0];
  const config = subscriptionConfig();
  assert.equal(trialEligibility(salon, null, config, now).eligible, true);
  salon.onboardingCompleted = false;
  assert.equal((await post(request())).data.code, "SETUP_INCOMPLETE");
  delete salon.onboardingCompleted;
  for (const [field, value] of [["existingSalonVerified", false], ["approved", false], ["revoked", true],
    ["id", ""], ["policyVersion", undefined], ["ownerId", String(otherOwner)], ["salonId", String(otherSalonId)]]) {
    const original = f.decision[field];
    f.decision[field] = value;
    assert.equal((await post(request())).data.code, "ELIGIBILITY_UNCONFIRMED");
    f.decision[field] = original;
  }
  const terms = f.decision.terms;
  for (const invalid of [null, { ...terms, retained: false }, { ...terms, text: "" }, { ...terms, digest: "0".repeat(64) }]) {
    f.decision.terms = invalid;
    assert.equal((await post(request())).data.code, "TRIAL_TERMS_UNAVAILABLE");
  }
  f.decision.terms = terms;
  f.decision.planVersion = 2;
  assert.equal((await post(request())).data.code, "TRIAL_PLAN_UNAVAILABLE");
  f.decision.planVersion = 1;
  delete process.env.SALONSATHI_TRIAL_PLAN;
  assert.equal((await post(request())).data.code, "TRIAL_PLAN_UNAVAILABLE");
  assert.equal(f.writes.mock.callCount(), 0);
});

test("owner authorization, CSRF, tenant isolation and strict affirmative consent", async (t) => {
  const f = fixture(t);
  const body = await reviewOffer();
  assert.equal((await invoke("GET", "/current", { userId: null })).status, 401);
  assert.equal((await post(body, { userId: staff })).status, 403);
  assert.equal((await post(body, { csrf: false })).status, 403);
  assert.equal((await invoke("GET", "/current", { userId: ownerWithoutSalon })).status, 404);
  assert.equal((await post(body, { userId: invalidSalonOwner })).status, 404);
  assert.equal((await invoke("GET", "/current", { query: { salon: otherSalonId } })).status, 400);
  assert.equal((await post(body, { userId: otherOwner })).data.code, "ELIGIBILITY_UNCONFIRMED");
  for (const invalid of [{}, { acceptedTerms: false }, { acceptedTerms: "true" }, { acceptedTerms: undefined },
    { termsVersion: "" }, { offerVersion: undefined }, { requestId: "invalid" }]) {
    assert.equal((await post(Object.keys(invalid).length ? { ...body, ...invalid } : {})).status, 400);
  }
  for (const key of ["salon", "salonId", "ownerId", "trialStartedAt", "trialEndsAt", "durationDays", "acceptedAt",
    "priceMinor", "activeStaffLimit", "planVersion", "entitlements", "state", "payment", "eligibilityDecisionId"]) {
    assert.equal((await post({ ...body, [key]: "injected" })).status, 400, key);
  }
  assert.equal((await post({ ...body, termsVersion: "older" })).data.code, "STALE_OFFER");
  f.decision.policyVersion = "changed";
  assert.equal((await post(body)).data.code, "STALE_OFFER");
  f.revoke();
  assert.equal((await invoke("GET", "/current")).status, 401);
  assert.equal((await post(body)).status, 401);
  assert.equal(f.writes.mock.callCount(), 0);
});

test("owner is checked again after the subscription read", async (t) => {
  const f = fixture(t);
  const body = await reviewOffer();
  f.reads.mock.mockImplementationOnce(() => query(() => {
    f.salons[0].owner = otherOwner;
    return null;
  }));
  assert.equal((await post(body)).data.code, "OWNERSHIP_CHANGED");
  assert.equal(f.writes.mock.callCount(), 0);
});

test("server timestamps, immutable consent and private evidence survive retries and exact expiry", async (t) => {
  const f = fixture(t);
  const external = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected provider call"); });
  const body = await reviewOffer();
  const started = await post(body);
  assert.equal(started.status, 200);
  assert.doesNotMatch(JSON.stringify(started.data), /trialConsent|trialStartedBy|enrollmentRequestId|eligibilityDecisionId/);
  const saved = f.records.get(String(salonId));
  assert.equal(String(saved.trialStartedBy), String(owner));
  assert.equal(saved.trialStartedAt.getTime(), now.getTime());
  assert.equal(saved.trialEndsAt - saved.trialStartedAt, 1_209_600_000);
  assert.equal(saved.trialConsent.accepted, true);
  assert.equal(saved.trialConsent.acceptedAt.getTime(), now.getTime());
  assert.equal(saved.trialConsent.enrollmentRequestId, body.requestId);
  assert.equal(saved.trialConsent.termsDigest, f.decision.terms.digest);
  assert.equal(saved.trialConsent.eligibilityDecisionId, f.decision.id);
  assert.equal(saved.trialConsent.durationDays, 14);
  for (const key of ["renewalMode", "graceDeadline", "paidPeriodStart", "cancelAtPeriodEnd", "planSnapshot"]) {
    assert.equal(saved[key], undefined);
  }
  assert.equal((await invoke("GET", "/current", { userId: otherOwner })).data.subscription, null);
  t.mock.timers.tick(500);
  assert.deepEqual((await post(body)).data.subscription, started.data.subscription);
  assert.equal((await post({ ...body, requestId: randomUUID() })).data.code, "ENROLLMENT_CONFLICT");
  assert.equal((await post({ ...body, termsVersion: "changed" })).data.code, "STALE_OFFER");
  for (const change of [{ _id: otherSalonId }, { trialStartedBy: otherOwner },
    { trialConsent: { ...saved.trialConsent, termsDigest: "0".repeat(64) } }]) {
    f.records.set(String(salonId), { ...saved, ...change });
    assert.equal((await post(body)).data.code, "ENROLLMENT_CONFLICT");
  }
  f.records.set(String(salonId), saved);
  t.mock.timers.setTime(now.getTime() + 14 * DAY_MS - 1);
  assert.equal((await invoke("GET", "/current")).data.subscription.state, "trialing");
  t.mock.timers.tick(1);
  assert.equal((await invoke("GET", "/current")).data.subscription.state, "expired");
  assert.equal((await post(body)).data.code, "SUBSCRIPTION_EXISTS");
  assert.equal(saved.state, "trialing");
  assert.equal(f.writes.mock.callCount(), 1);
  assert.equal(f.records.size, 1);
  assert.equal(external.mock.callCount(), 0);
});

for (const identical of [true, false]) {
  test("duplicate-key race reconciles " + (identical ? "identical" : "conflicting") + " requests", async (t) => {
    const f = fixture(t, { concurrent: true });
    const body = await reviewOffer();
    const results = await Promise.all([post(body), post(identical ? body : { ...body, requestId: randomUUID() })]);
    assert.deepEqual(results.map((r) => r.status).sort(), identical ? [200, 200] : [200, 409]);
    assert.equal(f.insertCount(), 1);
    assert.equal(f.raceCount(), 1);
  });
}

test("a competing record returned directly by upsert must match the request", async (t) => {
  const f = fixture(t);
  const body = await reviewOffer();
  f.writes.mock.mockImplementationOnce((_filter, update) => query(() => ({
    ...update.$setOnInsert, trialStartedBy: otherOwner,
  })));
  assert.equal((await post(body)).data.code, "ENROLLMENT_CONFLICT");
});

test("lost write acknowledgement reconciles on a majority read without another write", async (t) => {
  const f = fixture(t, { failure: "after" });
  const body = await reviewOffer();
  assert.equal((await post(body)).status, 200);
  assert.equal((await post(body)).status, 200);
  assert.equal(f.writes.mock.callCount(), 1);
});

test("failed persistence creates neither trial nor consent and hides error detail", async (t) => {
  const f = fixture(t, { failure: "before" });
  const result = await post(await reviewOffer());
  assert.equal(result.status, 503);
  assert.doesNotMatch(JSON.stringify(result), /private storage failure/);
  assert.equal(f.records.size, 0);
});

test("Mongoose casts the complete insert without paid defaults (mocked collection)", async (t) => {
  const f = fixture(t);
  const body = await reviewOffer();
  f.writes.mock.restore();
  let saved;
  t.mock.method(SalonSubscription.collection, "findOneAndUpdate", async (filter, update, options) => {
    assert.equal(String(filter._id), String(salonId));
    assert.deepEqual(Object.keys(update), ["$setOnInsert"]);
    assert.equal(options.upsert, true);
    saved = update.$setOnInsert;
    return saved;
  });
  await startTrial(f.salons[0], owner, subscriptionConfig(), body);
  assert.equal(saved.planVersion.code, "starter");
  assert.equal(saved.trialConsent.enrollmentRequestId, body.requestId);
  assert.equal(saved.renewalMode, undefined);
  assert.equal(saved.planSnapshot, undefined);
  assert.equal(SalonSubscription.schema.options.autoIndex, false);
  assert.equal(SalonSubscription.schema.options.autoCreate, false);
  for (const path of ["trialConsent", "trialStartedBy", "trialStartedAt", "trialEndsAt", "planSnapshot", "planVersion"]) {
    assert.equal(SalonSubscription.schema.path(path).options.immutable, true);
  }
  const hydrated = SalonSubscription.hydrate(saved);
  hydrated.trialConsent.termsVersion = "tampered";
  assert.equal(hydrated.trialConsent.termsVersion, body.termsVersion);
  await assert.rejects(new SalonSubscription({ ...saved, trialConsent: undefined }).validate());
  await assert.rejects(new SalonSubscription({ ...saved, trialEndsAt: now }).validate());
  await assert.rejects(new SalonSubscription({ ...saved, renewalMode: "manual" }).validate());
  await assert.rejects(new SalonSubscription({ ...saved, graceDeadline: now }).validate());
});

test("legacy data remains readable without invented acceptance or paid transitions", async (t) => {
  const f = fixture(t);
  const body = await reviewOffer();
  const legacy = { _id: salonId, state: "trialing", trialStartedAt: now, trialEndsAt: new Date(now.getTime() + 14 * DAY_MS),
    planSnapshot: { name: "Archived", privateMetadata: "secret" } };
  f.records.set(String(salonId), legacy);
  const current = (await invoke("GET", "/current")).data.subscription;
  assert.deepEqual(current.plan, { name: "Archived" });
  assert.equal((await post(body)).data.code, "SUBSCRIPTION_EXISTS");
  assert.equal(legacy.trialConsent, undefined);
  for (const state of ["active", "grace_period", "cancelled", "expired"]) {
    const paid = { _id: salonId, state, paidPeriodEnd: now, paidPeriodStart: new Date(now - DAY_MS), cancelAtPeriodEnd: true };
    assert.deepEqual(lifecycleAt(paid, new Date(now.getTime() + 10 * DAY_MS)), { state, recordedOnly: true });
    for (const target of ["active", "grace_period", "expired", "cancelled"]) {
      await assert.rejects(advanceSubscription(paid, target), { code: "INVALID_SUBSCRIPTION_TRANSITION" });
    }
  }
  assert.equal(lifecycleAt({ ...legacy, trialEndsAt: null }, now).state, "unavailable");
  assert.equal(f.writes.mock.callCount(), 0);
});

test("management rejects anonymous users, customers and staff before salon reads", async t => {
  const f = fixture(t);
  for (const path of ["/", "/trial", "/request", "/cancel", "/plans", "/current"]) {
    const method = ["/", "/plans", "/current"].includes(path) ? "GET" : "POST";
    for (const role of ["staff", "customer"]) {
      User.findById.mock.mockImplementation(() => query(() => ({ role, isActive: true })));
      assert.equal((await invoke(method, path, { userId: staff })).status, 403);
    }
    assert.equal((await invoke(method, path, { userId: null })).status, 401);
  }
  assert.equal(f.salonReads.mock.callCount(), 0);
});

function manualFixture(t) {
  const f = fixture(t, { approved: false });
  const runtime = process.env.SALONSATHI_RUNTIME;
  t.after(() => {
    if (runtime === undefined) delete process.env.SALONSATHI_RUNTIME;
    else process.env.SALONSATHI_RUNTIME = runtime;
  });
  process.env.SALONSATHI_RUNTIME = "isolated";
  process.env.SALONSATHI_TRIAL_PLAN = "pro";
  f.writes.mock.restore();
  // Exercise actual Mongoose casting, validation and revision guards without a database.
  t.mock.method(SalonSubscription.collection, "findOneAndUpdate", async (filter, update, options) => {
    const id = String(filter._id);
    const old = f.records.get(id);
    if (old && filter.revision !== undefined && filter.revision !== old.revision) return null;
    if (!old && !options.upsert) return null;
    const record = { _id: filter._id, ...(old ?? update.$setOnInsert), ...update.$set };
    if (update.$inc) record.revision = (old?.revision ?? 0) + update.$inc.revision;
    if (update.$push) record.history = [...(old?.history ?? []), update.$push.history];
    await SalonSubscription.hydrate(record).validate();
    f.records.set(id, record);
    return record;
  });
  return f;
}

test("manual Pro trial requires consent, starts once and cancellation takes effect at expiry", async t => {
  manualFixture(t);
  const initial = await invoke("GET", "/");
  assert.equal(initial.status, 200);
  assert.equal(initial.data.subscription.planId, "starter");
  assert.equal(initial.data.history.length, 0);
  const body = request(initial.data.trialOffer);
  const trial = await post(body);
  assert.equal(trial.status, 200);
  assert.equal(trial.data.subscription.status, "trial");
  assert.equal(trial.data.subscription.planId, "pro");
  assert.equal(trial.data.subscription.expiresAt - now, 14 * DAY_MS);
  assert.equal((await post(request(initial.data.trialOffer))).status, 409);
  const cancelled = await invoke("POST", "/cancel");
  assert.equal(cancelled.data.subscription.cancelAtPeriodEnd, true);
  assert.equal(cancelled.data.subscription.status, "trial");
  assert.equal(cancelled.data.history.at(-1).status, "cancellation_scheduled");
  t.mock.timers.tick(14 * DAY_MS - 1);
  assert.equal((await invoke("GET", "/")).data.history.at(-1).status, "cancellation_scheduled");
  t.mock.timers.tick(1);
  const ended = (await invoke("GET", "/")).data;
  assert.equal(ended.subscription.status, "cancelled");
  assert.equal(ended.history.at(-1).status, "cancelled");
  assert.equal((await post(body)).status, 409);
});

test("pending and withdrawn requests preserve active payment details", async t => {
  const { records } = manualFixture(t);
  records.set(String(salonId), {
    _id: salonId, state: "active", planId: "pro", revision: 1, billingCycle: "monthly",
    planVersion: { code: "pro", version: 1 }, planSnapshot: { name: "Pro", priceMinor: 99900,
      interval: "monthly", currency: "NPR", activeStaffLimit: 15, entitlements: ["appointments"], provisional: true },
    paymentMethod: "cash", paymentReference: "original",
  });
  const body = { planId: "enterprise", billingCycle: "yearly", paymentMethod: "esewa", paymentReference: "new" };
  const pending = await invoke("POST", "/request", { body });
  assert.equal(pending.data.subscription.pendingRequest.method, "esewa");
  assert.equal(pending.data.subscription.pendingRequest.reference, "new");
  const withdrawn = await invoke("POST", "/cancel");
  for (const result of [pending, withdrawn, await invoke("GET", "/")]) {
    assert.equal(result.data.subscription.paymentMethod, "cash");
    assert.equal(result.data.subscription.paymentReference, "original");
  }
  assert.equal(withdrawn.data.subscription.pendingRequest, null);
  assert.equal(withdrawn.data.history.at(-1).status, "withdrawn");
});

test("manual requests use server rates and isolate salon history and cancellation", async t => {
  manualFixture(t);
  const body = { planId: "pro", billingCycle: "yearly", paymentMethod: "cash", paymentReference: " Ref-1 " };
  for (const extra of [{ amount: 1 }, { salonId }, { paymentMethod: "card" }, { planId: "starter" }]) {
    assert.equal((await invoke("POST", "/request", { body: { ...body, ...extra } })).status, 400);
  }
  for (const paymentMethod of ["esewa", "khalti", "bank_transfer", "cash"]) {
    const result = await invoke("POST", "/request", { body: { ...body, paymentMethod } });
    assert.equal(result.status, 200);
    assert.equal(result.data.subscription.status, "pending_verification");
    assert.equal(result.data.subscription.planId, "starter");
    assert.equal(result.data.history.at(-1).amount, 9999);
    assert.equal(result.data.history.at(-1).reference, "Ref-1");
    assert.equal(result.data.history.at(-1).method, paymentMethod);
    assert.equal((await invoke("POST", "/request", { body })).status, 409);
    assert.equal((await invoke("GET", "/", { userId: otherOwner })).data.history.length, 0);
    assert.equal((await invoke("POST", "/cancel", { userId: otherOwner })).status, 409);
    assert.equal((await invoke("POST", "/cancel")).data.subscription.status, "active");
  }
  const starter = (await invoke("GET", "/")).data;
  assert.equal(starter.history.length, 8);
  assert.equal(starter.trialEligibility.eligible, true);
  const trial = await post(request(starter.trialOffer));
  assert.equal(trial.status, 200);
  assert.equal(trial.data.subscription.name, "Pro");
  assert.equal(trial.data.history.length, 9);
  assert.equal((await post(request(starter.trialOffer))).status, 409);
});
