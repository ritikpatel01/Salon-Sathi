const { lifecycle } = require("./lifecycle");
const { operationalPolicy } = require("./startupPolicy");
const { StartupError } = require("../config/runtime");

function resources(policy, env) {
  operationalPolicy(env, policy);
  const db = require("../config/db");
  const mongoose = db.configureMongoose(policy);
  const redis = require("../config/redis");
  const booking = require("../config/bookingReadiness");
  const indexes = require("../maintenance/indexManifest");
  return {
    mongo: () => db.connectDB(env, policy),
    disconnect: () => mongoose.disconnect(),
    mongoReady: () => mongoose.connection.readyState === 1,
    async verify() {
      await require("../config/salonIndexReadiness").verifySalonOwnerIndex();
      if (policy.capabilities.compatibilityIndexes) await indexes.compatibilityIndexes(policy);
      else await indexes.verify(mongoose.connection.db, indexes.manifest(policy));
    },
    redis: () => redis.connectRedis(env, policy),
    closeRedis: redis.closeRedis,
    redisReady: redis.isRedisReady,
    booking,
    limiters: () => require("../middleware/rateLimitMiddleware").initializeLimiters(policy),
    closeEventBus: () => require("../services/eventBus").closeEventBus(),
    media: () => require("../config/cloudinary").configureMedia(policy),
    email: () => require("../services/emailService").configureEmail(policy),
    workers: storage => require("../workers/workerManager").workerManager(policy, storage),
    app: health => require("../app/createApp").createApp(policy, health),
  };
}

async function startApplication(policy, options, listen, cancelled = () => false, deps) {
  const life = lifecycle();
  const env = Object.freeze({ ...process.env });
  operationalPolicy(env, policy);
  const r = deps || resources(policy, env);
  const advance = phase => {
    if (cancelled()) throw new StartupError("POLICY_DENIED");
    life.advance(phase);
  };
  try {
    advance("POLICY_VALIDATED");
    life.own(r.disconnect);
    await r.mongo();
    advance("DEPENDENCIES_INITIALIZED");
    await r.verify();
    if (cancelled()) throw new StartupError("POLICY_DENIED");
    life.own(r.closeRedis);
    await r.redis();
    if (r.closeEventBus) life.own(r.closeEventBus);
    if (cancelled()) throw new StartupError("POLICY_DENIED");
    const storage = await r.booking.verifyBookingStorage();
    advance("STORAGE_VERIFIED");
    life.own(await r.limiters());
    if (cancelled()) throw new StartupError("POLICY_DENIED");
    life.own(r.media());
    life.own(r.email());
    const manager = r.workers(storage);
    const expiry = () => manager.status("bookingExpiry").healthy;
    r.booking.setExpiryProbe(expiry);
    life.own(() => r.booking.setExpiryProbe(() => false));
    const serving = () => life.state === "READY";
    const ready = () => serving() && r.mongoReady() && r.redisReady();
    const components = () => ({
      application: ready(), mongo: r.mongoReady(), redis: r.redisReady(),
      bookingStorage: r.booking.storageReady(), bookingExpiry: manager.status("bookingExpiry"),
      cloudinaryCleanup: manager.status("cleanup"),
    });
    const app = r.app({ ready, components, serving });
    advance("APPLICATION_INITIALIZED");
    // Bind before consequential work. The application gate remains closed until initialization completes.
    const listener = await listen(app, options, async () => {});
    life.own(() => new Promise((resolve, reject) =>
      listener.close(error => error ? reject(error) : resolve())), true);
    advance("HTTP_LISTENING");
    life.own(manager.stop, true);
    if (!r.mongoReady() || !r.redisReady()) throw new StartupError("STORAGE_INVALID");
    manager.start();
    advance("WORKERS_INITIALIZED");
    advance("READY");
    console.info("SalonSathi API listening.");
    return { stop: life.stop, ready, components };
  } catch (error) {
    try { await life.stop(true); } catch { console.error("Startup resource cleanup failed."); }
    throw error;
  }
}

module.exports = { startApplication };
