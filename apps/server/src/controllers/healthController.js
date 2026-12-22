const mongoose = require("mongoose");
const { isRedisReady } = require("../config/redis");

const live = (req, res) => res.status(200).json({ success: true, status: "live" });

function createReadinessController({ getMongoReady = () => mongoose.connection.readyState === 1, getRedisReady = isRedisReady, isReady = () => true } = {}) {
  return (req, res) => {
    const ready = isReady() && getMongoReady() && getRedisReady();
    return res.status(ready ? 200 : 503).json({ success: ready, status: ready ? "ready" : "not_ready" });
  };
}

module.exports = { live, readiness: createReadinessController(), createReadinessController };
