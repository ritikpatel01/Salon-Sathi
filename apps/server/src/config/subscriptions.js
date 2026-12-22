const { z } = require("zod");

const DAY_MS = 86_400_000;
const TRIAL_DAYS = 14;
const salonIdFormat = /^[a-f0-9]{24}$/i;
const versionLabel = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const trialRequest = z.strictObject({
  acceptedTerms: z.literal(true),
  termsVersion: z.string().regex(versionLabel),
  offerVersion: z.string().regex(/^[a-f0-9]{64}$/),
  requestId: z.uuidv4(),
});

// Append a version to change commercial terms. Subscriptions also retain their own snapshot.
const base = { version: 1, interval: "monthly", currency: "NPR", effectiveFrom: "2026-12-13T00:00:00.000Z",
  effectiveUntil: null, active: true, provisional: true };
const planVersions = Object.freeze([
  { code: "starter", name: "Starter", priceMinor: 49_900, activeStaffLimit: 3 },
  { code: "professional", name: "Professional", priceMinor: 99_900, activeStaffLimit: 10 },
  { code: "business", name: "Business", priceMinor: 199_900, activeStaffLimit: 30 },
].map((plan) => Object.freeze({
  ...base, ...plan,
  entitlements: Object.freeze(["appointments", "publicBooking", "customers", "services", "inventory", "notifications", "reports"]),
})));

const plans = [
  { code: "starter", version: 2, name: "Starter", monthly: 0, yearly: 0, activeStaffLimit: 3,
    features: ["One salon", "Up to 3 staff", "Core booking and dashboard"] },
  { code: "pro", version: 1, name: "Pro", monthly: 999, yearly: 9999, activeStaffLimit: 15,
    features: ["Unlimited appointments", "Up to 15 staff", "Daily Earnings and CSV export", "Inventory and payment tracking"] },
  { code: "enterprise", version: 1, name: "Enterprise", monthly: 2499, yearly: 24999, activeStaffLimit: null,
    features: ["Multiple branches", "Unlimited staff", "Priority support", "Advanced reports"] },
].map(plan => ({ ...base, ...plan, priceMinor: plan.monthly * 100 }));
const methods = ["esewa", "khalti", "bank_transfer", "cash"];
const planRequest = z.strictObject({
  planId: z.enum(["pro", "enterprise"]),
  billingCycle: z.enum(["monthly", "yearly"]),
  paymentMethod: z.enum(methods),
  paymentReference: z.string().trim().max(160).optional().default(""),
});
const cancelRequest = z.strictObject({});

function readPlanVersion(code, version, catalogue = [...planVersions, ...plans]) {
  return catalogue.find((plan) => plan.code === code && plan.version === version) ?? null;
}

function availablePlans(now = new Date(), catalogue = planVersions) {
  const latest = new Map();
  for (const plan of catalogue) {
    if (Date.parse(plan.effectiveFrom) > now.getTime()) continue;
    if ((latest.get(plan.code)?.version ?? 0) < plan.version) latest.set(plan.code, plan);
  }
  return [...latest.values()].filter((plan) => plan.active && (!plan.effectiveUntil || now.getTime() < Date.parse(plan.effectiveUntil)));
}

function subscriptionConfig(env = process.env) {
  const list = env.SALONSATHI_TRIAL_ELIGIBLE_SALONS;
  const ids = typeof list === "string" ? list.split(",").map((id) => id.trim().toLowerCase()) : [];
  const validList = ids.every((id) => salonIdFormat.test(id)) && new Set(ids).size === ids.length;
  const code = env.SALONSATHI_TRIAL_PLAN;
  const version = env.SALONSATHI_TRIAL_PLAN_VERSION;
  const exactPlan = typeof code === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(code)
    && typeof version === "string" && /^[1-9]\d*$/.test(version) && Number.isSafeInteger(Number(version))
    ? readPlanVersion(code, Number(version)) : null;
  return {
    enabled: env.SALONSATHI_BILLING_ENABLED === "true",
    trialEnrollmentEnabled: env.SALONSATHI_TRIAL_ENROLLMENT_ENABLED === "true",
    candidateSalons: new Set(validList ? ids : []),
    trialPlan: exactPlan,
    manualTrial: env.SALONSATHI_RUNTIME === "isolated" && exactPlan?.code === "pro",
  };
}

// No historical eligibility authority or retained terms archive has been approved.
// Environment variables and the candidate list cannot supply these decisions.
function approvedTrialFor() {
  return null;
}

module.exports = { plans, methods, planRequest, cancelRequest, DAY_MS, TRIAL_DAYS, availablePlans, readPlanVersion, subscriptionConfig, salonIdFormat,
  versionLabel, trialRequest, approvedTrialFor };
