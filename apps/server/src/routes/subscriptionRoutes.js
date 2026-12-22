const express = require("express");
const { protect, requireRole } = require("../middleware/authMiddleware");
const validate = require("../middleware/validateMiddleware");
const { availablePlans, readPlanVersion, subscriptionConfig, salonIdFormat, trialRequest } = require("../config/subscriptions");
const { ownedSalon, readSubscription, startTrial, subscriptionResponse, SubscriptionError } = require("../services/subscriptions");

const { doubleCsrfProtection } = require("../middleware/csrfMiddleware");
const { plans, planRequest, cancelRequest } = require("../config/subscriptions");
const { changePlan, managementResponse } = require("../services/subscriptions");
const router = express.Router();
router.use((_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
}, protect, requireRole("salonOwner"), doubleCsrfProtection);

const forOwner = (handle) => async (req, res) => {
  try {
    if (Object.keys(req.query).length) {
      throw new SubscriptionError(400, "INVALID_SUBSCRIPTION_REQUEST", "Subscription requests do not take query parameters.");
    }
    const salon = await ownedSalon(req.userId);
    if (!salon || !salonIdFormat.test(String(salon._id))) {
      throw new SubscriptionError(404, "SALON_NOT_FOUND", "Salon profile not found.");
    }
    await handle(req, res, salon);
  } catch (error) {
    if (error instanceof SubscriptionError) {
      return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    }
    console.error("Subscription request failed.");
    return res.status(503).json({ success: false, code: "SUBSCRIPTION_UNAVAILABLE", message: "Subscriptions are temporarily unavailable." });
  }
};

const forCatalogue = (handle) => forOwner((req, res) => {
  if (!subscriptionConfig().enabled) {
    throw new SubscriptionError(409, "BILLING_DISABLED", "Subscription plans are unavailable.");
  }
  return handle(req, res);
});

router.get("/plans", forCatalogue((_req, res) => res.json({ success: true, plans: subscriptionConfig().manualTrial ? plans : availablePlans() })));

router.get("/plans/:code/:version", forCatalogue((req, res) => {
  const { code, version } = req.params;
  const number = Number(version);
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(code) || !/^[1-9]\d*$/.test(version) || !Number.isSafeInteger(number)) {
    throw new SubscriptionError(400, "INVALID_PLAN_VERSION", "Provide a valid plan code and version.");
  }
  const plan = readPlanVersion(code, number);
  if (!plan) throw new SubscriptionError(404, "PLAN_NOT_FOUND", "Subscription plan version not found.");
  return res.json({ success: true, plan });
}));

router.get("/", forOwner(async (_req, res, salon) => {
  const config = subscriptionConfig();
  const record = config.enabled ? await readSubscription(salon._id) : null;
  return res.json(managementResponse(salon, record, config));
}));

for (const [action, schema] of [["request", planRequest], ["cancel", cancelRequest]]) {
  router.post("/" + action, validate(schema), forOwner(async (req, res, salon) => {
    const config = subscriptionConfig();
    const record = await changePlan(salon, req.userId, config, action, req.body);
    return res.json(managementResponse(salon, record, config));
  }));
}

router.get("/current", forOwner(async (_req, res, salon) => {
  const config = subscriptionConfig();
  const subscription = config.enabled ? await readSubscription(salon._id) : null;
  return res.json(subscriptionResponse(salon, subscription, config));
}));

router.post("/trial", validate(trialRequest), forOwner(async (req, res, salon) => {
  const config = subscriptionConfig();
  const subscription = await startTrial(salon, req.userId, config, req.body);
  if (config.manualTrial) return res.json(managementResponse(salon, subscription, config));
  return res.json(subscriptionResponse(salon, subscription, config));
}));

module.exports = router;
