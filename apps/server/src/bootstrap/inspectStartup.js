// Dedicated one-shot process. Restrict the entire subsequent module graph to pure policy.
const { registerHooks } = require("node:module");

function inspect() {
  const allowed = new Set([__filename, require.resolve("./startupPolicy"), require.resolve("../config/runtime")]);
  const attempts = [];
  const deny = kind => () => { attempts.push(kind); throw new Error("Offline boundary"); };
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (!["./startupPolicy", "../config/runtime"].includes(specifier)) deny("module")();
      return next(specifier, context);
    },
  });
  const saved = new Map();
  try {
    for (const name of ["fetch", "WebSocket", "EventSource", "setInterval", "setTimeout", "setImmediate"]) {
      saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
      Object.defineProperty(globalThis, name, { configurable: true, value: deny(name) });
    }
    const { startupPolicy, authorize } = require("./startupPolicy");
    const env = process.env;
    const policy = startupPolicy({
      SALONSATHI_RUNTIME: env.SALONSATHI_RUNTIME ?? "inspection",
      SALONSATHI_BOOKING_EXPIRY_ENABLED: env.SALONSATHI_BOOKING_EXPIRY_ENABLED,
      SALONSATHI_CLOUDINARY_CLEANUP_ENABLED: env.SALONSATHI_CLOUDINARY_CLEANUP_ENABLED,
    });
    if (policy.mode !== "inspection" || process.argv.length !== 2) throw new Error("Conflicting selection");
    authorize(policy, "report");
    const loaded = Object.keys(require.cache);
    const unexpected = loaded.filter(file => !allowed.has(file));
    if (unexpected.length || attempts.length) throw new Error("Unexpected access");
    const list = enabled => Object.keys(policy.capabilities).filter(key => policy.capabilities[key] === enabled);
    return {
      mode: policy.mode, enabled: list(true), disabled: list(false), prohibitedResources: list(false),
      operationalModulesLoaded: unexpected.length > 0,
      workersStarted: loaded.some(file => file.includes("/workers/")),
      networkAccessAttempted: attempts.length > 0,
    };
  } finally {
    hooks.deregister();
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
}

if (require.main === module) {
  try { console.log(JSON.stringify(inspect(), null, 2)); }
  catch { console.error("Offline inspection rejected configuration or unexpected access."); process.exitCode = 1; }
}
module.exports = { inspect };
