const mongoose = require("mongoose");
const { methods, plans, DAY_MS, TRIAL_DAYS, versionLabel } = require("../config/subscriptions");
const { Schema } = mongoose;
const states = ["trialing", "active", "grace_period", "expired", "cancelled"];
const positiveInteger = { type: Number, required: true, min: 1, validate: Number.isSafeInteger };

const planVersionSchema = new Schema({
  code: { type: String, required: true, match: /^[a-z][a-z0-9-]{0,39}$/ },
  version: positiveInteger,
}, { _id: false });

const planSnapshotSchema = new Schema({
  name: { type: String, required: true },
  interval: { type: String, enum: ["monthly"], required: true },
  currency: { type: String, enum: ["NPR"], required: true },
  priceMinor: { ...positiveInteger, min: 0 },
  activeStaffLimit: positiveInteger,
  entitlements: { type: [String], required: true, default: undefined },
  provisional: { type: Boolean, required: true },
}, { _id: false });

const reference = { type: String, required: true, immutable: true, match: versionLabel };
const digest = { type: String, required: true, immutable: true, match: /^[a-f0-9]{64}$/ };
const trialConsentSchema = new Schema({
  schemaVersion: { type: Number, required: true, immutable: true, enum: [1] },
  accepted: { type: Boolean, required: true, immutable: true, validate: (value) => value === true },
  acceptedAt: { type: Date, required: true, immutable: true },
  durationDays: { type: Number, required: true, immutable: true, enum: [TRIAL_DAYS] },
  planName: { type: String, required: true, immutable: true },
  termsVersion: reference,
  termsDigest: digest,
  offerVersion: digest,
  eligibilityDecisionId: reference,
  eligibilityPolicyVersion: reference,
  eligibilityCheckedAt: { type: Date, required: true, immutable: true },
  enrollmentRequestId: { ...reference, match: /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i },
}, { _id: false, strict: "throw" });

const planId = { type: String, enum: plans.map(plan => plan.code) };
const billingCycle = { type: String, enum: ["monthly", "yearly"] };
const paymentMethod = { type: String, enum: [...methods, null] };
const paymentReference = { type: String, trim: true, maxlength: 160 };
const status = { type: String, enum: ["trial", "active", "pending_verification", "expired", "cancelled", "grace_period"] };
const entry = new Schema({
  date: { type: Date, required: true }, planId, planName: String, billingCycle,
  amount: { type: Number, min: 0, required: true }, method: paymentMethod, reference: paymentReference,
  status: { type: String, enum: [...status.enum, "cancellation_scheduled", "withdrawn"] },
  effectiveAt: Date,
}, { _id: false });

const subscriptionSchema = new Schema({
  // The unique MongoDB _id is the salon reference. There is one durable current record per salon.
  _id: { type: Schema.Types.ObjectId, ref: "Salon", required: true },
  planVersion: { type: planVersionSchema, required: true, immutable: true },
  // Retain historical commercial snapshots. New trials bind their name and exact terms separately.
  planSnapshot: { type: planSnapshotSchema, required() {
    return !this.trialConsent || !["trialing", "expired"].includes(this.state);
  }, immutable: true },
  trialConsent: { type: trialConsentSchema, immutable: true, default: undefined },
  planId, billingCycle, status, startedAt: Date, expiresAt: Date, paymentMethod, paymentReference,
  pendingRequest: { type: entry, default: undefined },
  history: { type: [entry], default: undefined },
  state: { type: String, enum: states, required: true },
  trialStartedAt: { type: Date, immutable: true },
  trialEndsAt: { type: Date, immutable: true },
  trialStartedBy: { type: Schema.Types.ObjectId, ref: "User", immutable: true },
  paidPeriodStart: Date,
  paidPeriodEnd: Date,
  graceDeadline: Date,
  renewalMode: { type: String, enum: ["manual"] },
  cancelAtPeriodEnd: Boolean,
  scheduledPlanChange: { type: new Schema({
    planVersion: { type: planVersionSchema, required: true },
    effectiveAt: { type: Date, required: true },
  }, { _id: false }) },
  revision: { type: Number, required: true, min: 0, default: 0, validate: Number.isSafeInteger },
}, { timestamps: true, versionKey: false, autoCreate: false, autoIndex: false });

subscriptionSchema.pre("validate", function validateNewTrial() {
  if (!this.isNew || this.state !== "trialing") return;
  for (const field of ["renewalMode", "cancelAtPeriodEnd", "paidPeriodStart", "paidPeriodEnd", "graceDeadline", "scheduledPlanChange"]) {
    if (this[field] != null) this.invalidate(field, "A new trial cannot set paid lifecycle fields.");
  }
  const start = this.trialStartedAt?.getTime();
  if (!this.trialStartedBy || !this.trialConsent || !Number.isFinite(start)
    || this.trialEndsAt?.getTime() !== start + TRIAL_DAYS * DAY_MS
    || this.trialConsent.acceptedAt?.getTime() !== start
    || this.trialConsent.eligibilityCheckedAt?.getTime() !== start) {
    this.invalidate("trialConsent", "A new trial requires complete consent and a valid interval.");
  }
});

module.exports = mongoose.model("SalonSubscription", subscriptionSchema);
