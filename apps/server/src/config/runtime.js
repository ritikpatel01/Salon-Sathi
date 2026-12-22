const configurationMessages = Object.freeze({
  POLICY_DENIED: "Startup capability denied or configuration conflicts with runtime.",
  LOCAL_APPROVAL_REQUIRED: "Approved disposable local resources are required.",
  STORAGE_INVALID: "Required storage contract is missing or incompatible.",
  CLEANUP_FAILED: "Resource cleanup failed or exceeded the deadline.",
  RUNTIME_MODE_REQUIRED: "Set SALONSATHI_RUNTIME to inspection, primary or isolated.",
  ISOLATED_RUNTIME_PROCESS_ENV_REQUIRED: "Set SALONSATHI_RUNTIME=isolated in the process environment before starting the API.",
  MONGO_CONFIGURATION_INVALID: "MongoDB configuration is missing or invalid.",
  MONGO_TARGET_FORBIDDEN: "The MongoDB target is forbidden for the selected runtime.",
  REDIS_CONFIGURATION_INVALID: "Redis configuration is missing or invalid.",
  REDIS_TARGET_FORBIDDEN: "The isolated runtime requires a loopback Redis server.",
  JWT_CONFIGURATION_INVALID: "JWT signing configuration is invalid.",
  CSRF_CONFIGURATION_INVALID: "CSRF signing configuration is invalid.",
  AUTH_KEYS_REUSED: "JWT and CSRF signing keys must be distinct.",
  MONGO_STARTUP_FAILED: "MongoDB connection failed.",
  INDEX_STARTUP_FAILED: "Required database indexes could not be created.",
  SALON_OWNER_INDEX_INVALID: "The required Salon owner index is missing or invalid.",
  REDIS_STARTUP_FAILED: "Redis connection failed.",
  LISTENER_STARTUP_FAILED: "The API listener could not start.",
  PORT_CONFIGURATION_INVALID: "The API port configuration is invalid.",
});

const mongoFailureCodes = new Map([
  ["ECONNREFUSED", "connection refused"],
  ["ETIMEDOUT", "network timeout"],
  ["ESOCKETTIMEDOUT", "network timeout"],
  [89, "network timeout"],
  ["ECONNRESET", "network failure"],
  ["ENETUNREACH", "network failure"],
  ["EHOSTUNREACH", "network failure"],
  ["ENOTFOUND", "DNS resolution failure"],
  ["ENODATA", "DNS resolution failure"],
  ["EAI_AGAIN", "DNS resolution failure"],
  ["ESERVFAIL", "DNS resolution failure"],
  ["CERT_HAS_EXPIRED", "TLS failure"],
  ["ERR_TLS_CERT_ALTNAME_INVALID", "TLS failure"],
  ["ERR_SSL_WRONG_VERSION_NUMBER", "TLS failure"],
  ["ERR_SSL_UNSUPPORTED_PROTOCOL", "TLS failure"],
  ["ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR", "TLS failure"],
  ["ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION", "TLS failure"],
  ["DEPTH_ZERO_SELF_SIGNED_CERT", "TLS failure"],
  ["SELF_SIGNED_CERT_IN_CHAIN", "TLS failure"],
  ["UNABLE_TO_VERIFY_LEAF_SIGNATURE", "TLS failure"],
  ["UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "TLS failure"],
  [18, "authentication failure"],
]);

const mongoFailureNames = new Map([
  ["MongoNetworkTimeoutError", "network timeout"],
  ["MongoAuthenticationError", "authentication failure"],
  ["MongoServerSelectionError", "server-selection failure"],
  ["MongooseServerSelectionError", "server-selection failure"],
  ["MongoNetworkError", "network failure"],
]);

const mongoDiagnosticLimit = 64;

function mongoFailureDetails(error) {
  const pending = [error];
  const visited = new Set();
  let fallback;

  // Mongoose can place the underlying errors in a topology description.
  while (pending.length && visited.size < mongoDiagnosticLimit) {
    const current = pending.shift();
    if (!current || typeof current !== "object" || visited.has(current)) continue;
    visited.add(current);

    const code = current.code;
    const category = mongoFailureCodes.get(code);
    if (category) return `Category: ${category}. Driver code: ${code}.`;

    // Atlas uses 8000 for several failures. Require an authentication-specific message.
    if (code === 8000 && current.name === "MongoServerError" && typeof current.message === "string"
      && /^(?:bad auth\s*:|authentication failed\b)/i.test(current.message)) {
      return "Category: authentication failure. Driver code: 8000.";
    }

    const namedCategory = mongoFailureNames.get(current.name)
      || (current.codeName === "AuthenticationFailed" ? "authentication failure" : undefined);
    if (namedCategory && (!fallback || fallback === "server-selection failure")) fallback = namedCategory;

    pending.push(current.cause, current.reason, current.error);
    if (Array.isArray(current.errors)) pending.push(...current.errors.slice(0, mongoDiagnosticLimit));
    if (current.servers instanceof Map) {
      let count = 0;
      for (const server of current.servers.values()) {
        pending.push(server?.error);
        if (++count === mongoDiagnosticLimit) break;
      }
    }
  }

  return `Category: ${fallback || "unknown"}.`;
}

class StartupError extends Error {
  #startupMessage;

  constructor(code, driverError) {
    const base = configurationMessages[code] || "Application startup failed.";
    const message = code === "MONGO_STARTUP_FAILED" ? `${base} ${mongoFailureDetails(driverError)}` : base;
    super(message);
    this.code = code;
    this.#startupMessage = message;
  }

  get startupMessage() {
    return this.#startupMessage;
  }
}

function runtimeMode(env = process.env) {
  const mode = env.SALONSATHI_RUNTIME;
  if (mode !== "inspection" && mode !== "primary" && mode !== "isolated") throw new StartupError("RUNTIME_MODE_REQUIRED");
  return mode;
}

const isIsolatedRuntime = (env = process.env) => env.SALONSATHI_RUNTIME === "isolated";
const isLoopbackHost = (host) => ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host?.toLowerCase());

function safeStartupMessage(error) {
  if (error instanceof StartupError && error.code === "LISTENER_STARTUP_FAILED"
    && ["EADDRINUSE", "EACCES"].includes(error.listenerCode)) {
    return `${error.startupMessage} (code: ${error.listenerCode})`;
  }
  return error instanceof StartupError ? error.startupMessage : "Application startup failed.";
}

module.exports = { StartupError, runtimeMode, isIsolatedRuntime, isLoopbackHost, safeStartupMessage };
