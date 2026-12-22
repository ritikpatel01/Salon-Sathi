const { runtimeMode, StartupError } = require("../config/runtime");
const issued = new WeakSet();
const localSmtpKeys = new Set(["SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_USER", "SMTP_PASS", "SMTP_FROM"]);

function workerFlag(value, mode) {
  if (value === undefined) return mode === "primary";
  if (!["true", "false"].includes(value) || (mode === "primary" && value !== "true") ||
      (mode === "inspection" && value !== "false")) throw new StartupError("POLICY_DENIED");
  return value === "true";
}

function startupPolicy(env = process.env) {
  const mode = runtimeMode(env);
  const online = mode !== "inspection";
  const primary = mode === "primary";
  const localSmtpSetting = env.SALONSATHI_LOCAL_SMTP_ENABLED;
  if (localSmtpSetting !== undefined && (mode !== "isolated" || !["true", "false"].includes(localSmtpSetting))) {
    throw new StartupError("POLICY_DENIED");
  }
  const localSmtpEnabled = mode === "isolated" && localSmtpSetting === "true";
  if (mode === "isolated" && Object.keys(env).some(key => {
    if (key.startsWith("SMTP_")) return Boolean(env[key]) && (!localSmtpEnabled || !localSmtpKeys.has(key));
    return /^(CLOUDINARY_|KHALTI_|ESEWA_|EMAIL_TEST_RECIPIENT$)/.test(key) && Boolean(env[key]);
  })) throw new StartupError("POLICY_DENIED");
  if (primary && (env.SALONSATHI_LOCAL_RESOURCE_ID || env.SALONSATHI_DISPOSABLE_APPROVAL)) throw new StartupError("POLICY_DENIED");
  const capabilities = Object.freeze({
    report: true, mongo: online, redis: online, models: online, rateLimits: online,
    http: online, network: online, records: online, providers: online,
    realMedia: primary, smtp: primary || localSmtpEnabled, payments: false, maintenance: false,
    compatibilityIndexes: primary,
    bookingExpiry: workerFlag(env.SALONSATHI_BOOKING_EXPIRY_ENABLED, mode),
    cleanup: workerFlag(env.SALONSATHI_CLOUDINARY_CLEANUP_ENABLED, mode),
  });
  const policy = Object.freeze({ mode, capabilities });
  issued.add(policy);
  return policy;
}

function authorize(policy, capability) {
  if (!issued.has(policy) || policy.capabilities[capability] !== true) throw new StartupError("POLICY_DENIED");
}

function operationalPolicy(env, policy = startupPolicy(env)) {
  authorize(policy, "network");
  const current = startupPolicy(env);
  if (policy.mode !== current.mode || policy.capabilities.cleanup !== current.capabilities.cleanup ||
      policy.capabilities.bookingExpiry !== current.capabilities.bookingExpiry ||
      policy.capabilities.smtp !== current.capabilities.smtp) throw new StartupError("POLICY_DENIED");
  return policy;
}

module.exports = { startupPolicy, authorize, operationalPolicy };
