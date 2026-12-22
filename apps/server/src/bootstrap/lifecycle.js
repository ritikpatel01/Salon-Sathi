const { StartupError } = require("../config/runtime");
const phases = ["BOOTSTRAPPING", "POLICY_VALIDATED", "DEPENDENCIES_INITIALIZED", "STORAGE_VERIFIED",
  "APPLICATION_INITIALIZED", "HTTP_LISTENING", "WORKERS_INITIALIZED", "READY"];

function lifecycle({ timeout = 15000 } = {}) {
  let state = phases[0];
  let stopping;
  const drain = [];
  const release = [];
  function advance(next) {
    if (!phases.includes(state) || phases[phases.indexOf(state) + 1] !== next || !next) {
      throw new Error("Invalid startup transition");
    }
    state = next;
  }
  function own(close, concurrent = false) {
    if (!phases.includes(state) || state === "READY") throw new Error("Lifecycle closed");
    (concurrent ? drain : release).unshift(close);
  }
  async function closeAll() {
    const results = await Promise.allSettled(drain.map(async close => close()));
    let failed = results.some(r => r.status === "rejected");
    for (const close of release) {
      try { await close(); } catch { failed = true; }
    }
    if (failed) throw new StartupError("CLEANUP_FAILED");
  }
  function stop(failed = false) {
    if (stopping) return stopping;
    state = "DRAINING";
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new StartupError("CLEANUP_FAILED")), timeout);
    });
    stopping = Promise.race([Promise.resolve().then(closeAll), deadline]).then(() => {
      state = failed ? "FAILED" : "STOPPED";
    }, error => {
      state = "FAILED";
      throw error;
    }).finally(() => clearTimeout(timer));
    return stopping;
  }
  return { advance, own, stop, get state() { return state; } };
}

function signals(starting, host = process, timeout = 16000) {
  let stopping = false;
  const names = ["SIGINT", "SIGTERM", "SIGUSR2"];
  const handlers = new Map();
  const detach = () => handlers.forEach((fn, name) => host.off(name, fn));
  for (const signal of names) {
    const handler = async () => {
      if (stopping) return;
      stopping = true;
      const timer = setTimeout(() => {
        console.error("Shutdown deadline exceeded.");
        host.exit(1);
      }, timeout);
      try {
        const app = await starting;
        await app.stop();
        console.info("SalonSathi shutdown complete.");
        detach();
        if (signal === "SIGUSR2") host.kill(host.pid, signal);
        else host.exit(0);
      } catch {
        console.error("Shutdown failed.");
        host.exit(1);
      } finally { clearTimeout(timer); detach(); }
    };
    handlers.set(signal, handler);
    host.on(signal, handler);
  }
  return { detach, cancelled: () => stopping };
}

module.exports = { lifecycle, signals };
