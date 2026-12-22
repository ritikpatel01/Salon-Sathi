const { authorize } = require("../bootstrap/startupPolicy");

function workerManager(policy, storageReady, factories = {
  cleanup: () => require("../services/cloudinaryCleanup").createCleanupWorker(policy),
  bookingExpiry: () => require("../services/bookingExpiry").createBookingExpiryWorker({ policy }),
}) {
  authorize(policy, "mongo");
  const workers = new Map();
  let started = false;
  let stopping;
  function status(name) {
    const worker = workers.get(name);
    return { enabled: policy.capabilities[name], started: Boolean(worker && !stopping),
      healthy: Boolean(worker && !stopping && worker.healthy()) };
  }
  function start() {
    if (started || stopping) throw new Error("Worker manager already used");
    started = true;
    for (const name of ["cleanup", "bookingExpiry"]) {
      if (!policy.capabilities[name] || (name === "bookingExpiry" && !storageReady)) continue;
      authorize(policy, name);
      const worker = factories[name]();
      workers.set(name, worker);
      worker.start();
    }
  }
  function stop() {
    stopping ||= Promise.allSettled([...workers.values()].map(async worker => worker.stop())).then(results => {
      if (results.some(r => r.status === "rejected")) throw new Error("Worker shutdown failed");
    });
    return stopping;
  }
  return { start, stop, status };
}
module.exports = { workerManager };
