const { authorize } = require("../bootstrap/startupPolicy");
const definitions = [];
let active;

function createRateLimiter(options) {
  const index = definitions.push(options) - 1;
  return function distributedLimit(req, res, next) {
    if (!active) return next(new Error("Rate limiter unavailable"));
    return active[index](req, res, next);
  };
}

async function initializeLimiters(policy, send = require("../config/redis").sendRedisCommand) {
  authorize(policy, "rateLimits");
  const { rateLimit } = require("express-rate-limit");
  const { RedisStore } = require("rate-limit-redis");
  const handlers = [];
  for (const { windowMs, limit, prefix, message, keyGenerator } of definitions) {
    const store = new RedisStore({
      sendCommand: (...args) => send(args),
      prefix: policy.mode === "isolated" ? "test:" + prefix : prefix,
    });
    // Await both scripts ourselves. Express otherwise logs async init errors and continues.
    await store.init({ windowMs });
    store.init = undefined;
    handlers.push(rateLimit({
      windowMs, limit, store, passOnStoreError: false, ...(keyGenerator && { keyGenerator }),
      standardHeaders: "draft-8", legacyHeaders: false, message: { success: false, message },
    }));
  }
  active = handlers;
  return () => { if (active === handlers) active = undefined; };
}

// Registration: 5 requests per minute
const registerLimiter = createRateLimiter({
  windowMs: 1 * 60 * 1000,
  limit: 5,
  prefix: "salonsathi:register:",
  message: "Too many registration attempts. Please try again later.",
});

// Login: 5 requests per 15 minutes
const loginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  prefix: "salonsathi:login:",
  message: "Too many login attempts. Please try again later.",
});

const passwordChangeIpLimiterPolicy = Object.freeze({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  passOnStoreError: false,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: "Too many password change attempts. Please try again later.",
});

const passwordChangeAccountRateLimitKey = (req) => {
  const userId = req.userId;
  if (typeof userId !== "string" || !/^[a-f\d]{24}$/i.test(userId)) {
    throw new Error("Authenticated identity is unavailable for password change rate limiting.");
  }
  return `account:${userId.toLowerCase()}`;
};

const passwordChangeAccountLimiterPolicy = Object.freeze({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  message: "Too many password change attempts. Please try again later.",
  keyGenerator: passwordChangeAccountRateLimitKey,
  passOnStoreError: false,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});

const passwordChangeIpLimiter = createRateLimiter({
  ...passwordChangeIpLimiterPolicy,
  prefix: "salonsathi:change-password:",
});

const passwordChangeLimiter = createRateLimiter({
  ...passwordChangeAccountLimiterPolicy,
  prefix: "salonsathi:change-password:account:",
});

const forgotPasswordLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 12,
  prefix: "salonsathi:recovery-code:",
  message: "Too many recovery requests. Please try again later.",
});

const verifyPasswordOtpLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  prefix: "salonsathi:verify-password-otp:",
  message: "Too many verification attempts. Please try again later.",
});

const resetPasswordLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  prefix: "salonsathi:reset-password:",
  message: "Too many reset attempts. Please try again later.",
});

module.exports = {
  initializeLimiters,
  forgotPasswordLimiter,
  verifyPasswordOtpLimiter,
  resetPasswordLimiter,
  registerLimiter,
  loginLimiter,
  passwordChangeLimiter,
  passwordChangeIpLimiter,
  passwordChangeIpLimiterPolicy,
  passwordChangeAccountLimiterPolicy,
  passwordChangeAccountRateLimitKey,
};
