const { isDeepStrictEqual } = require("node:util");
const mongoose = require("mongoose");
const { sendBookingRedisCommand } = require("./redis");

const bookingIndexes = {
  salons: [{ name: "public_booking_slug", key: { "publicBooking.slug": 1 }, unique: true,
    partialFilterExpression: { "publicBooking.slug": { $type: "string" } } }],
  appointments: [
    { name: "public_booking_reference", key: { publicReference: 1 }, unique: true, partialFilterExpression: { publicReference: { $type: "string" } } },
    { name: "public_booking_submission", key: { salon: 1, idempotencyDigest: 1 }, unique: true,
      partialFilterExpression: { idempotencyDigest: { $type: "string" } } },
    { name: "public_booking_due", key: { pendingExpiresAt: 1, _id: 1 },
      partialFilterExpression: { bookingSource: "public", status: "pending", pendingExpiresAt: { $type: "date" } } },
  ],
};

const requiredExistingIndexes = {
  saloncustomers: [{ name: "salon_1_phoneKey_1", key: { salon: 1, phoneKey: 1 }, unique: true,
    partialFilterExpression: { phoneKey: { $type: "string" } } }],
};

let verifiedStorage = false;
let expiryAvailable = () => false;
function setExpiryProbe(probe) { expiryAvailable = probe; }
const storageReady = () => verifiedStorage;
let recheckInFlight;
function bookingOrigin(env = process.env) {
  if (env.PUBLIC_BOOKING_DEPLOYMENT_READY !== "true" || !/^[a-f\d]{64}$/i.test(env.PUBLIC_BOOKING_FINGERPRINT_KEY || "")) return null;
  if (env.SALONSATHI_RUNTIME !== "isolated" && (env.SALONSATHI_RUNTIME !== "primary" || env.NODE_ENV !== "production")) return null;
  try {
    const url = new URL(env.PUBLIC_BOOKING_ORIGIN);
    const localTest = env.SALONSATHI_RUNTIME === "isolated" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    return url.origin === env.PUBLIC_BOOKING_ORIGIN && (url.protocol === "https:" || (localTest && url.protocol === "http:"))
      ? url.origin : null;
  } catch { return null; }
}

async function inspectBookingStorage(connection) {
  try {
    const hello = await connection.db.command({ hello: 1 });
    if ((!hello.setName && hello.msg !== "isdbgrid") || !hello.logicalSessionTimeoutMinutes || !hello.isWritablePrimary) return false;
    for (const [collection, definitions] of Object.entries({ ...bookingIndexes, ...requiredExistingIndexes })) {
      const found = await connection.db.collection(collection).listIndexes().toArray();
      for (const definition of definitions) {
        const matching = found.find((index) => index.name === definition.name);
        if (!matching || matching.hidden === true
          || !isDeepStrictEqual(Object.entries(definition.key), Object.entries(matching.key || {}))
          || !isDeepStrictEqual(definition.partialFilterExpression, matching.partialFilterExpression)
          || (definition.unique === true) !== (matching.unique === true)) return false;
      }
    }
    const session = await connection.startSession();
    try {
      await session.withTransaction(() => connection.db.collection("salons").findOne({}, { session, projection: { _id: 1 } }),
        { readConcern: { level: "snapshot" }, readPreference: "primary" });
    } finally { await session.endSession(); }
    return true;
  } catch { return false; }
}

async function verifyBookingStorage(connection = mongoose.connection) {
  verifiedStorage = await inspectBookingStorage(connection);
  return verifiedStorage;
}

async function bookingIsReady({ recheck = false } = {}) {
  // A process that failed its startup check did not schedule the expiry worker.
  if (!bookingOrigin() || !expiryAvailable()) return false;
  if (recheck) {
    recheckInFlight ||= inspectBookingStorage(mongoose.connection)
      .then((ready) => { verifiedStorage = ready; })
      .finally(() => { recheckInFlight = undefined; });
    await recheckInFlight;
  }
  if (!verifiedStorage || !expiryAvailable()) return false;
  try { return await sendBookingRedisCommand(["PING"]) === "PONG" && expiryAvailable(); }
  catch { return false; }
}

module.exports = { setExpiryProbe, storageReady, bookingIndexes, requiredExistingIndexes, bookingOrigin, verifyBookingStorage, bookingIsReady };
