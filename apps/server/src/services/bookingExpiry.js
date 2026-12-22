const { authorize } = require("../bootstrap/startupPolicy");

const BATCH_SIZE = 50;
const POLL_MS = 15_000;
const MAX_BACKOFF_MS = 120_000;

async function dueBookings(after) {
  const mongoose = require("mongoose");
  const Appointment = require("../models/Appointment");
  const { localTime } = await mongoose.connection.db.command({ hello: 1 });
  if (!(localTime instanceof Date)) throw new Error("Booking clock unavailable.");
  const rows = await Appointment.find({
    bookingSource: "public", status: "pending", pendingExpiresAt: { $type: "date", $lte: localTime },
    ...(after && { $or: [{ pendingExpiresAt: { $gt: after.pendingExpiresAt } },
      { pendingExpiresAt: after.pendingExpiresAt, _id: { $gt: after._id } }] }),
  }).hint("public_booking_due").select("_id salon pendingExpiresAt").sort({ pendingExpiresAt: 1, _id: 1 }).limit(BATCH_SIZE).lean();
  return { rows, now: localTime };
}

function createBookingExpiryWorker({ policy, load = dueBookings, expire = (...args) => require("./appointmentReservations").expireReservation(...args), report = console.info } = {}) {
  authorize(policy, "bookingExpiry");
  let healthy = false;
  let lastScan = 0;
  let stopped = true;
  let timer;
  let active;
  let failures = 0;
  const retryAfter = new Map();
  let cursor;

  async function batch(background = false) {
    const { rows, now } = await load(cursor);
    cursor = rows.length === BATCH_SIZE ? rows.at(-1) : undefined;
    let expired = 0;
    let failed = 0;
    let oldest = 0;
    for (const row of rows) {
      if (background && stopped) break;
      const key = String(row._id);
      oldest = Math.max(oldest, now - row.pendingExpiresAt);
      const retry = retryAfter.get(key);
      if (retry?.at > now.getTime()) continue;
      try {
        if (await expire(row.salon, row._id)) expired++;
        retryAfter.delete(key);
      } catch {
        failed++;
        const attempts = (retry?.attempts || 0) + 1;
        retryAfter.set(key, { attempts, at: now.getTime() + Math.min(MAX_BACKOFF_MS, POLL_MS * 2 ** Math.min(attempts, 3)) });
      }
    }
    for (const [key, retry] of retryAfter) if (retry.at + MAX_BACKOFF_MS < now.getTime()) retryAfter.delete(key);
    while (retryAfter.size > BATCH_SIZE * 4) retryAfter.delete(retryAfter.keys().next().value);
    lastScan = Date.now();
    healthy = failed === 0 && retryAfter.size === 0;
    if (rows.length) report("Booking expiry batch", { scanned: rows.length, expired, failed, oldestLagMs: oldest });
  }

  function schedule(delay) {
    if (stopped) return;
    timer = setTimeout(() => {
      active = batch(true).then(() => { failures = 0; }, () => {
        healthy = false;
        failures++;
        report("Booking expiry scan failed.");
      }).finally(() => {
        active = undefined;
        schedule(Math.min(MAX_BACKOFF_MS, POLL_MS * 2 ** Math.min(failures, 3)));
      });
    }, delay);
    timer.unref();
  }

  return {
    runBatch() { authorize(policy, "bookingExpiry"); return batch(); },
    healthy: () => !stopped && healthy && Date.now() - lastScan < MAX_BACKOFF_MS,
    start() {
      authorize(policy, "bookingExpiry");
      if (!stopped || active) throw new Error("Expiry already active");
      stopped = false;
      healthy = false;
      schedule(0);
    },
    async stop() { stopped = true; clearTimeout(timer); await active; },
  };
}

module.exports = { createBookingExpiryWorker };
