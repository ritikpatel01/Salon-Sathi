const { createHash } = require("node:crypto");
const Salon = require("../models/Salon");
const SalonSubscription = require("../models/SalonSubscription");
const settings = require("../config/subscriptions");
const { DAY_MS, TRIAL_DAYS, salonIdFormat, versionLabel, trialRequest } = settings;

class SubscriptionError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const validDate = (date) => date instanceof Date && Number.isFinite(date.getTime());
const validReference = (value) => typeof value === "string" && versionLabel.test(value);
const sha256 = (value) => createHash("sha256").update(value, "utf8").digest("hex");

function lifecycleAt(subscription, now = new Date()) {
  const { state, trialStartedAt, trialEndsAt } = subscription;
  // Historical paid states are observations only. No paid deadlines or transitions are inferred.
  if (state !== "trialing") {
    return ["active", "grace_period", "expired", "cancelled"].includes(state)
      ? { state, recordedOnly: true } : { state: "unavailable" };
  }
  if (!validDate(trialStartedAt) || !validDate(trialEndsAt) || trialStartedAt >= trialEndsAt
    || !validDate(now) || now < trialStartedAt) return { state: "unavailable" };
  return { state: now < trialEndsAt ? "trialing" : "expired" };
}

// Trial expiry is read-only. There is no approved lifecycle writer.
async function advanceSubscription() {
  throw new SubscriptionError(409, "INVALID_SUBSCRIPTION_TRANSITION", "Subscription changes are unavailable.");
}

const ownedSalon = (ownerId) => Salon.findOne({ owner: ownerId })
  .select("_id owner createdAt isProfileComplete onboardingCompleted").read("primary").readConcern("majority").lean();
const readSubscription = (salonId) => SalonSubscription.findById(salonId).read("primary").readConcern("majority").lean();

const messages = {
  BILLING_DISABLED: "Subscriptions and trials are currently disabled.",
  ENROLLMENT_DISABLED: "Trial enrollment is currently disabled.",
  SUBSCRIPTION_EXISTS: "This salon already has a subscription record.",
  SETUP_INCOMPLETE: "Complete your salon setup before requesting a trial.",
  ELIGIBILITY_UNCONFIRMED: "Trial eligibility could not be confirmed for this salon.",
  TRIAL_PLAN_UNAVAILABLE: "An approved trial plan is unavailable.",
  TRIAL_TERMS_UNAVAILABLE: "Approved trial terms are unavailable.",
};

function gateReason(config) {
  if (config.enabled !== true) return "BILLING_DISABLED";
  if (config.trialEnrollmentEnabled !== true) return "ENROLLMENT_DISABLED";
  return null;
}

function resolveTrial(salon, config, now) {
  if (!Salon.hasCompletedOnboarding(salon)) return { reason: "SETUP_INCOMPLETE" };
  const salonId = String(salon._id);
  const ownerId = String(salon.owner);
  if (!salonIdFormat.test(salonId) || !salonIdFormat.test(ownerId) || (!config.manualTrial && !config.candidateSalons?.has(salonId))) {
    return { reason: "ELIGIBILITY_UNCONFIRMED" };
  }
  const plan = config.trialPlan;
  if (config.manualTrial) {
    // This manual offer requires completed onboarding and a fresh salon record.
    // Bind consent to the owner and retain the exact v1 terms in source.
    const termsText = "Try Pro for 14 days at no cost. The trial ends automatically. No payment or automatic renewal is scheduled.";
    const termsVersion = "manual-pro-v1";
    const termsDigest = sha256(termsText);
    const offerVersion = sha256(JSON.stringify([salonId, ownerId, plan.code, plan.version, termsVersion, termsDigest]));
    return {
      offer: { termsText, termsVersion, offerVersion, plan: { code: plan.code, version: plan.version, name: plan.name } },
      evidence: { schemaVersion: 1, accepted: true, durationDays: TRIAL_DAYS, planName: plan.name,
        termsDigest, termsVersion, offerVersion, eligibilityDecisionId: salonId, eligibilityPolicyVersion: "first-enrollment-v1" },
    };
  }
  if (!plan || !validDate(now) || !settings.availablePlans(now).some(({ code, version }) =>
    code === plan.code && version === plan.version)) return { reason: "TRIAL_PLAN_UNAVAILABLE" };

  // Only a trusted source can attest historical eligibility and supply retained terms.
  const decision = settings.approvedTrialFor(salon, now);
  if (decision?.approved !== true || decision.existingSalonVerified !== true || decision.revoked !== false
    || decision.salonId !== salonId || decision.ownerId !== ownerId
    || !validReference(decision.id) || !validReference(decision.policyVersion)) {
    return { reason: "ELIGIBILITY_UNCONFIRMED" };
  }
  const { terms } = decision;
  if (decision.planCode !== plan.code || decision.planVersion !== plan.version || decision.durationDays !== TRIAL_DAYS) {
    return { reason: "TRIAL_PLAN_UNAVAILABLE" };
  }
  if (!validReference(terms?.version) || terms.retained !== true || typeof terms.text !== "string"
    || !terms.text.trim() || terms.digest !== sha256(terms.text)) return { reason: "TRIAL_TERMS_UNAVAILABLE" };

  // Bind the public offer to the exact decision without sending private evidence to the client.
  const offerVersion = sha256(JSON.stringify([salonId, ownerId, decision.id, decision.policyVersion,
    plan.code, plan.version, plan.name, TRIAL_DAYS, terms.version, terms.digest]));
  return {
    offer: { offerVersion, termsVersion: terms.version, termsText: terms.text,
      plan: { code: plan.code, version: plan.version, name: plan.name } },
    evidence: { schemaVersion: 1, accepted: true, durationDays: TRIAL_DAYS, planName: plan.name,
      termsDigest: terms.digest, termsVersion: terms.version, offerVersion,
      eligibilityDecisionId: decision.id, eligibilityPolicyVersion: decision.policyVersion },
  };
}

// A withdrawn manual request creates a free Starter record but consumes no trial.
function unusedStarter(record, config) {
  return config.manualTrial && record?.planId === "starter" && record.planVersion?.version === 2
    && record.state === "active" && !record.pendingRequest && !record.trialConsent && !record.trialStartedAt
    && !record.paidPeriodStart && ["cancelled", "withdrawn"].includes(record.history?.at(-1)?.status)
    && !record.history.some(entry => entry.status === "trial" || entry.status === "active");
}

function trialEligibility(salon, subscription, config, now = new Date()) {
  const reason = gateReason(config) || (subscription && !unusedStarter(subscription, config) ? "SUBSCRIPTION_EXISTS" : null);
  const result = reason ? { reason } : resolveTrial(salon, config, now);
  return { eligible: Boolean(result.offer), reason: result.reason ?? null, offer: result.offer ?? null };
}

function matchEnrollment(record, salonId, ownerId, plan, evidence, now) {
  const consent = record?.trialConsent;
  if (!consent || lifecycleAt(record, now).state !== "trialing") {
    throw new SubscriptionError(409, "SUBSCRIPTION_EXISTS", messages.SUBSCRIPTION_EXISTS);
  }
  const start = record.trialStartedAt.getTime();
  const matchesPlan = record.planVersion?.code === plan.code && record.planVersion?.version === plan.version;
  const fromStarter = record.planVersion?.code === "starter" && record.planVersion.version === 2
    && record.planId === "pro" && plan.code === "pro" && plan.version === 1;
  if (String(record._id) !== String(salonId) || String(record.trialStartedBy) !== String(ownerId)
    || (!matchesPlan && !fromStarter)
    || record.trialEndsAt.getTime() !== start + TRIAL_DAYS * DAY_MS
    || !validDate(consent.acceptedAt) || consent.acceptedAt.getTime() !== start
    || !validDate(consent.eligibilityCheckedAt) || consent.eligibilityCheckedAt.getTime() !== start
    || Object.entries(evidence).some(([key, value]) => consent[key] !== value)) {
    throw new SubscriptionError(409, "ENROLLMENT_CONFLICT", "This request does not match the existing enrollment.");
  }
  return record;
}

async function startTrial(salon, ownerId, config, body, clock = () => new Date()) {
  const gate = gateReason(config);
  if (gate) throw new SubscriptionError(409, gate, messages[gate]);
  const request = trialRequest.safeParse(body);
  if (!request.success) throw new SubscriptionError(400, "INVALID_CONSENT", "Review and accept the current trial terms.");
  const existing = await readSubscription(salon._id);
  // Recheck ownership after the subscription read, including on a retry.
  const current = await ownedSalon(ownerId);
  if (!current || String(current._id) !== String(salon._id) || String(current.owner) !== String(ownerId)) {
    throw new SubscriptionError(403, "OWNERSHIP_CHANGED", "Salon access changed. Refresh your dashboard.");
  }
  const now = clock();
  const { reason, offer, evidence } = resolveTrial(current, config, now);
  if (reason) throw new SubscriptionError(409, reason, messages[reason]);
  if (request.data.termsVersion !== offer.termsVersion || request.data.offerVersion !== offer.offerVersion) {
    throw new SubscriptionError(409, "STALE_OFFER", "The trial offer changed. Review the current terms.");
  }
  const expected = { ...evidence, enrollmentRequestId: request.data.requestId };
  const reconcile = (record) => matchEnrollment(record, current._id, ownerId, offer.plan, expected, clock());
  if (existing && !unusedStarter(existing, config)) return reconcile(existing);

  const enrollment = {
    _id: current._id,
    planVersion: { code: offer.plan.code, version: offer.plan.version },
    ...(config.manualTrial && {
      planId: "pro", billingCycle: "monthly", status: "trial", startedAt: now,
      expiresAt: new Date(now.getTime() + TRIAL_DAYS * DAY_MS), paymentMethod: null, paymentReference: "",
      history: [{ date: now, planName: "Pro", planId: "pro", billingCycle: "monthly",
        amount: 0, method: null, reference: "", status: "trial" }],
    }),
    state: "trialing",
    trialStartedAt: now,
    trialEndsAt: new Date(now.getTime() + TRIAL_DAYS * DAY_MS),
    trialStartedBy: ownerId,
    trialConsent: { ...expected, acceptedAt: now, eligibilityCheckedAt: now },
    revision: 0,
    createdAt: now,
    updatedAt: now,
  };
  // Validate the entire candidate. Update validators alone do not check cross-field invariants.
  await new SalonSubscription(enrollment).validate();
  let record;
  try {
    if (existing) {
      // Only initialize absent immutable trial fields on a manual Starter record.
      // Keep its original plan snapshot, request history and creation timestamp.
      const { planId, billingCycle, status, startedAt, expiresAt, trialStartedAt, trialStartedBy,
        trialEndsAt, trialConsent, state, history } = enrollment;
      record = await SalonSubscription.findOneAndUpdate(
        { _id: current._id, revision: existing.revision, planId: "starter", pendingRequest: null,
          trialStartedAt: { $exists: false }, trialConsent: { $exists: false } },
        { $set: { planId, billingCycle, status, startedAt, expiresAt, trialStartedAt, trialStartedBy,
          trialEndsAt, trialConsent, state }, $push: { history: history[0] }, $inc: { revision: 1 } },
        { overwriteImmutable: true, runValidators: true, returnDocument: "after", writeConcern: { w: "majority" } }
      ).lean();
    } else record = await SalonSubscription.findOneAndUpdate(
      { _id: current._id }, { $setOnInsert: enrollment },
      { upsert: true, returnDocument: "after", runValidators: true, timestamps: false,
        setDefaultsOnInsert: false, writeConcern: { w: "majority" } },
    ).lean();
  } catch (error) {
    // A duplicate key or lost acknowledgement may mean an enrollment already committed.
    // Never issue a second write to recover an uncertain outcome.
    record = await readSubscription(current._id);
    if (!record) throw error;
  }
  return reconcile(record);
}

function subscriptionResponse(salon, subscription, config, now = new Date()) {
  const { eligible, reason, offer } = trialEligibility(salon, subscription, config, now);
  const date = (value) => validDate(value) ? value : null;
  const name = subscription?.trialConsent?.planName ?? subscription?.planSnapshot?.name;
  return {
    success: true,
    billingEnabled: config.enabled === true,
    trialEnrollmentEnabled: config.trialEnrollmentEnabled === true,
    trialDays: TRIAL_DAYS,
    trialEligibility: { eligible, reason },
    trialOffer: offer,
    subscription: subscription ? {
      ...lifecycleAt(subscription, now),
      plan: { name: typeof name === "string" ? name : null },
      trialStartedAt: date(subscription.trialStartedAt),
      trialEndsAt: date(subscription.trialEndsAt),
      paidPeriodEnd: date(subscription.paidPeriodEnd),
      graceDeadline: date(subscription.graceDeadline),
    } : null,
  };
}

function currentPlan(record, now) {
  const code = record?.planVersion?.code;
  const planId = record?.planId ?? ({ professional: "pro", business: "enterprise" }[code] || code || "starter");
  const plan = settings.plans.find(item => item.code === planId);
  const billingCycle = record?.billingCycle ?? "monthly";
  const expiresAt = record?.expiresAt ?? (record?.state === "trialing" ? record.trialEndsAt : record?.paidPeriodEnd);
  const ended = expiresAt && expiresAt <= now;
  let status = record ? lifecycleAt(record, now).state : "active";
  if (status === "trialing") status = "trial";
  if (ended) status = record.cancelAtPeriodEnd ? "cancelled" : "expired";
  return {
    planId, name: record?.trialConsent?.planName ?? record?.planSnapshot?.name ?? plan?.name ?? code,
    billingCycle, status, startedAt: record?.startedAt ?? record?.trialStartedAt ?? record?.paidPeriodStart ?? null,
    expiresAt: expiresAt ?? null, trialEndsAt: record?.trialEndsAt ?? null,
    rate: record?.state === "trialing" ? 0 : record?.planSnapshot ? record.planSnapshot.priceMinor / 100 : plan?.[billingCycle],
    cancelAtPeriodEnd: Boolean(record?.cancelAtPeriodEnd),
    paymentMethod: record?.paymentMethod ?? null, paymentReference: record?.paymentReference ?? "",
  };
}

function managementResponse(salon, record, config, now = new Date()) {
  const response = subscriptionResponse(salon, record, config, now);
  if (!config.enabled) return response;
  const current = currentPlan(record, now);
  const history = (record?.history ?? []).map(entry => {
    // Older entries used "cancelled" for both withdrawals and scheduled cancellations.
    if (entry.status === "cancelled" && entry.method) return { ...entry, status: "withdrawn" };
    const legacySchedule = entry.status === "cancelled" && current.cancelAtPeriodEnd
      && entry.planId === current.planId && entry.date >= current.startedAt;
    if (entry.status !== "cancellation_scheduled" && !legacySchedule) return entry;
    const effectiveAt = entry.effectiveAt ?? current.expiresAt;
    return { ...entry, status: effectiveAt && effectiveAt <= now ? "cancelled" : "cancellation_scheduled" };
  });
  return {
    ...response, plans: settings.plans, history,
    subscription: {
      ...response.subscription, ...current, currentStatus: current.status,
      status: record?.pendingRequest ? "pending_verification" : current.status,
      pendingRequest: record?.pendingRequest ?? null,
    },
  };
}

async function changePlan(salon, ownerId, config, action, body) {
  if (!config.enabled) throw new SubscriptionError(409, "BILLING_DISABLED", messages.BILLING_DISABLED);
  const record = await readSubscription(salon._id);
  const owned = await ownedSalon(ownerId);
  if (String(owned?._id) !== String(salon._id) || String(owned?.owner) !== String(ownerId)) {
    throw new SubscriptionError(403, "OWNERSHIP_CHANGED", "Salon access changed.");
  }
  const now = new Date();
  const current = currentPlan(record, now);
  const pending = record?.pendingRequest;
  let entry;
  let changes;
  if (action === "request") {
    if (pending) throw new SubscriptionError(409, "REQUEST_PENDING", "A request is already awaiting verification.");
    const { planId, billingCycle, paymentMethod, paymentReference } = body;
    const plan = settings.plans.find(item => item.code === planId);
    entry = { date: now, planId, planName: plan.name, billingCycle, amount: plan[billingCycle],
      method: paymentMethod, reference: paymentReference, status: "pending_verification" };
    changes = { pendingRequest: entry, status: entry.status };
  } else if (pending) {
    entry = { date: now, status: "withdrawn", planId: pending.planId, planName: pending.planName,
      billingCycle: pending.billingCycle, method: pending.method, amount: pending.amount, reference: pending.reference };
    changes = { pendingRequest: null, status: current.status };
  } else {
    if (!record || current.cancelAtPeriodEnd || !["trial", "active", "grace_period"].includes(current.status)
      || !current.expiresAt) {
      throw new SubscriptionError(409, "NO_PERIOD", "There is no renewable period to cancel.");
    }
    entry = { date: now, planId: current.planId, planName: current.name, billingCycle: current.billingCycle,
      amount: 0, method: null, reference: "", status: "cancellation_scheduled", effectiveAt: current.expiresAt };
    changes = { cancelAtPeriodEnd: true };
  }

  // Preserve the effective plan while an upgrade is pending. Compare revisions so
  // concurrent requests cannot replace another request or duplicate its history.
  const starter = settings.plans[0];
  const initial = {
    state: "active", planId: starter.code, billingCycle: "monthly", startedAt: now,
    planVersion: { code: starter.code, version: starter.version },
    planSnapshot: { name: starter.name, interval: "monthly", currency: "NPR", priceMinor: 0,
      activeStaffLimit: starter.activeStaffLimit, entitlements: ["appointments"], provisional: true },
  };
  const conflict = new SubscriptionError(409, "PLAN_CHANGED", "Subscription changed. Refresh before trying again.");
  try {
    const updated = await SalonSubscription.findOneAndUpdate(
      { _id: salon._id, revision: record ? record.revision ?? { $exists: false } : { $exists: false } },
      { $set: changes, $inc: { revision: 1 }, $push: { history: entry },
        ...(!record && { $setOnInsert: initial }) },
      { upsert: !record, returnDocument: "after", runValidators: true, setDefaultsOnInsert: false, writeConcern: { w: "majority" } }
    ).lean();
    if (!updated) throw conflict;
    return updated;
  } catch (error) {
    if (error.code === 11000) throw conflict;
    throw error;
  }
}

module.exports = { changePlan, managementResponse, SubscriptionError, lifecycleAt, advanceSubscription, trialEligibility, startTrial, ownedSalon,
  readSubscription, subscriptionResponse };
