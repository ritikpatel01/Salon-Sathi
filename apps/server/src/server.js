const { StartupError, runtimeMode, safeStartupMessage } = require("./config/runtime");
const { operationalPolicy } = require("./bootstrap/startupPolicy");

function loadStartupEnvironment(env = process.env) {
  if (env.SALONSATHI_RUNTIME !== undefined && runtimeMode(env) === "isolated") return;

  // Isolated mode must be selected before reading the primary environment file.
  if (env.SALONSATHI_RUNTIME === "inspection") throw new StartupError("POLICY_DENIED");
  const dotenv = require("dotenv");
  const fileEnv = {};
  dotenv.config({ quiet: true, processEnv: fileEnv });
  if (env.SALONSATHI_RUNTIME && fileEnv.SALONSATHI_RUNTIME && env.SALONSATHI_RUNTIME !== fileEnv.SALONSATHI_RUNTIME) {
    throw new StartupError("POLICY_DENIED");
  }
  if (runtimeMode({ ...fileEnv, ...env }) !== "primary") {
    throw new StartupError("ISOLATED_RUNTIME_PROCESS_ENV_REQUIRED");
  }
  dotenv.populate(env, fileEnv);
}

function validateStartup(env = process.env) {
  const policy = operationalPolicy(env);
  const options = apiListenOptions(env);
  require("./config/authSecurity").validateAuthConfiguration(env);
  if (policy.mode === "primary") require("./config/db").mongoTarget(env);
  require("./config/redis").redisTarget(env);
  if (policy.mode === "isolated") {
    const { localMongo, localRedis } = require("./config/localResources");
    localMongo(env);
    localRedis(env);
  }
  return { policy, options };
}

function apiListenOptions(env = process.env) {
  operationalPolicy(env);
  const rawPort = env.PORT || "5000";
  const port = typeof rawPort === "number" ? rawPort : /^\d{1,5}$/.test(rawPort) ? Number(rawPort) : NaN;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new StartupError("PORT_CONFIGURATION_INVALID");
  }
  return {
    port,
    ...(runtimeMode(env) === "isolated" && { host: "127.0.0.1" }),
  };
}

function listenerStartupError(error) {
  const startupError = new StartupError("LISTENER_STARTUP_FAILED");
  startupError.listenerCode = error?.code;
  // Keep the original OS error available to trusted internal callers, while
  // safeStartupMessage exposes only its allowlisted code.
  startupError.cause = error;
  return startupError;
}

async function listenApi(application, options, cleanup = cleanupStartupDependencies) {
  let listener;
  let onError;
  let onListening;
  try {
    return await new Promise((resolve, reject) => {
      // Register the startup handlers before binding the HTTP server.
      listener = require("node:http").createServer(application);
      onListening = () => resolve(listener);
      onError = reject;
      listener.once("listening", onListening);
      listener.on("error", onError);
      listener.listen(options);
    });
  } catch (error) {
    const startupError = listenerStartupError(error);
    try {
      await cleanup();
    } catch {
      console.error("Listener cleanup failed.");
      // Keep the bind failure as the startup error if cleanup also fails.
    }
    throw startupError;
  } finally {
    if (listener && onError) {
      listener.off("error", onError);
      listener.off("listening", onListening);
    }
  }
}

async function cleanupStartupDependencies({ disconnectDatabase = () => require("mongoose").disconnect(), disconnectCache = require("./config/redis").closeRedis } = {}) {
  const results = await Promise.allSettled([
    Promise.resolve().then(disconnectDatabase),
    Promise.resolve().then(disconnectCache),
  ]);
  if (results.some(result => result.status === "rejected")) console.error("Startup dependency cleanup failed.");
}

let running = false;
async function startServer(cancelled = () => false) {
  if (running) throw new StartupError("POLICY_DENIED");
  const { policy, options } = validateStartup();
  running = true;
  try {
    const { startApplication } = require("./bootstrap/startApplication");
    return await startApplication(policy, options, listenApi, cancelled);
  } catch (error) {
    running = false;
    throw error;
  }
}

async function launch() {
  const args = process.argv.slice(2);
  if (args.length) {
    if (args.length !== 1 || args[0] !== "--isolated" || process.env.SALONSATHI_RUNTIME !== "isolated") {
      throw new StartupError("LOCAL_APPROVAL_REQUIRED");
    }
  }
  loadStartupEnvironment();
  let control;
  const starting = Promise.resolve().then(() => startServer(() => control.cancelled()));
  control = require("./bootstrap/lifecycle").signals(starting);
  try { await starting; } catch (error) { control.detach(); throw error; }
}

if (require.main === module) {
  launch().catch((error) => {
    console.error(safeStartupMessage(error));
    process.exit(1);
  });
}

module.exports = { loadStartupEnvironment, startServer, validateStartup, apiListenOptions, listenApi, cleanupStartupDependencies };
