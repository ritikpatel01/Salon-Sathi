const { randomUUID } = require("node:crypto");

function requestObservability(req, res, next) {
  const requestId = randomUUID();
  const startedAt = Date.now();
  req.requestId = requestId;
  res.set("X-Request-Id", requestId);
  res.once("finish", () => {
    console.info(JSON.stringify({
      event: "http_request",
      requestId,
      method: req.method,
      status: res.statusCode,
      durationMs: Math.max(0, Date.now() - startedAt),
    }));
  });
  return next();
}

module.exports = requestObservability;
