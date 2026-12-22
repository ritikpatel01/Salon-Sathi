const { operationalPolicy } = require("../bootstrap/startupPolicy");
const { localRedis } = require("./localResources");
const { StartupError, isLoopbackHost } = require("./runtime");

let redisClient;

function redisTarget(env = process.env) {
  const isolated = operationalPolicy(env).mode === "isolated";
  const url = env.REDIS_URL ?? (isolated ? undefined : "redis://127.0.0.1:6379");
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new StartupError("REDIS_CONFIGURATION_INVALID");
  }
  if (!["redis:", "rediss:"].includes(parsed.protocol) || !parsed.hostname) {
    throw new StartupError("REDIS_CONFIGURATION_INVALID");
  }
  if (isolated && !isLoopbackHost(parsed.hostname)) throw new StartupError("REDIS_TARGET_FORBIDDEN");
  return url;
}

async function connectRedis(env = process.env, policy = operationalPolicy(env)) {
  operationalPolicy(env, policy);
  if (redisClient) throw new StartupError("REDIS_STARTUP_FAILED");
  const url = redisTarget(env);
  const id = policy.mode === "isolated" ? localRedis(env) : null;
  let client;
  try {
    client = require("redis").createClient({ url, ...(id && { socket: { reconnectStrategy: false } }) });
    client.on("error", () => console.error("Redis client error."));
    await client.connect();
    await client.ping();
    if (id && await client.get("salonsathi:disposable:identity") !== id) throw new StartupError("REDIS_TARGET_FORBIDDEN");
    redisClient = client;
    console.log("Redis connected.");
  } catch (error) {
    if (client?.isOpen) client.destroy();
    if (error instanceof StartupError) throw error;
    throw new StartupError("REDIS_STARTUP_FAILED");
  }
}

async function closeRedis() {
  const client = redisClient;
  redisClient = undefined;
  if (!client) return;
  try {
    if (client.isOpen) await client.quit();
  } catch (error) {
    if (client.isOpen) client.destroy?.();
    throw error;
  }
}

function sendRedisCommand(args) {
  if (!redisClient) throw new StartupError("REDIS_STARTUP_FAILED");
  return redisClient.sendCommand(args);
}

function duplicateRedisSubscriberClient() {
  if (!redisClient?.isReady) throw new StartupError("REDIS_STARTUP_FAILED");
  const subscriber = redisClient.duplicate();
  subscriber.on("error", () => console.error("Redis Pub/Sub subscriber error."));
  return subscriber;
}

function isRedisReady() {
  return Boolean(redisClient?.isReady);
}

async function sendBookingRedisCommand(args) {
  if (!redisClient?.isReady) throw new Error("Booking rate limit unavailable.");
  return redisClient.withAbortSignal(AbortSignal.timeout(1500)).sendCommand(args);
}

module.exports = { connectRedis, closeRedis, redisTarget, sendRedisCommand, duplicateRedisSubscriberClient, sendBookingRedisCommand, isRedisReady };
