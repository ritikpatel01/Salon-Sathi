const { ipKeyGenerator } = require("express-rate-limit");
const { sendBookingRedisCommand } = require("../config/redis");
const { isIsolatedRuntime } = require("../config/runtime");

const WINDOW_MS = 60_000;
const INCREMENT = "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('PEXPIRE',KEYS[1],ARGV[1]); end; return n";

function bookingRateLimit(bucket, limit, { salon = false, send = sendBookingRedisCommand } = {}) {
  return async (req, res, next) => {
    const identity = salon ? req.bookingSlug : ipKeyGenerator(req.ip);
    const key = `${isIsolatedRuntime() ? "test:" : ""}salonsathi:public:${bucket}:${identity}`;
    try {
      const count = await send(["EVAL", INCREMENT, "1", key, String(WINDOW_MS)]);
      if (!Number.isInteger(count) || count < 1) throw new Error("Invalid counter.");
      if (count <= limit) return next();
      res.set("Retry-After", "60");
      return res.status(429).json({ success: false, code: "RATE_LIMITED", message: "Too many requests. Please try again shortly." });
    } catch {
      return res.status(503).json({ success: false, code: "BOOKING_UNAVAILABLE", message: "Booking is temporarily unavailable." });
    }
  };
}
module.exports = { bookingRateLimit };
