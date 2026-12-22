const redis = require("../config/redis");

const salonIdPattern = /^[a-f\d]{24}$/i;
const eventTypePattern = /^[A-Z][A-Z0-9_]{0,63}$/;

function safeLog(message) {
  console.warn(message);
}

function channelForSalon(salonId) {
  const id = String(salonId || "");
  if (!salonIdPattern.test(id)) throw new TypeError("A valid salon ID is required for an event channel.");
  return `salon:${id.toLowerCase()}:events`;
}

function channelForOwner(salonId) {
  const id = String(salonId || "");
  if (!salonIdPattern.test(id)) throw new TypeError("A valid salon ID is required for an owner event channel.");
  return `salon:${id.toLowerCase()}:owner:events`;
}

function createEventBus({
  publishRaw = (channel, message) => redis.sendRedisCommand(["PUBLISH", channel, message]),
  createSubscriber = () => redis.duplicateRedisSubscriberClient(),
  log = safeLog,
} = {}) {
  let subscriber;
  let subscriberConnect;
  const subscriptions = new Map();

  async function getSubscriber() {
    if (!subscriber) {
      subscriber = createSubscriber();
      const current = subscriber;
      subscriberConnect = Promise.resolve().then(() => current.connect()).catch((error) => {
        if (subscriber === current) {
          subscriber = undefined;
          subscriberConnect = undefined;
        }
        current.destroy?.();
        throw error;
      });
    }
    await subscriberConnect;
    return subscriber;
  }

  async function publish(channel, event) {
    try {
      if (!event || typeof event !== "object" || !eventTypePattern.test(event.type || "")) return false;
      const message = JSON.stringify({
        type: event.type,
        payload: event.payload ?? {},
        timestamp: new Date().toISOString(),
      });
      if (!message) return false;
      await publishRaw(channel, message);
      return true;
    } catch {
      // Pub/Sub is a best-effort notification path; committed API writes remain successful.
      log("Salon event publish failed.");
      return false;
    }
  }

  async function subscribe(channel, listener) {
    if (typeof listener !== "function") throw new TypeError("An event listener is required.");
    const client = await getSubscriber();
    let state = subscriptions.get(channel);
    if (!state) {
      state = { listeners: new Set(), ready: null };
      subscriptions.set(channel, state);
    }
    state.listeners.add(listener);
    if (!state.ready) {
      state.ready = client.subscribe(channel, (message) => {
        let event;
        try {
          event = JSON.parse(message);
          if (!event || !eventTypePattern.test(event.type || "")) return;
        } catch {
          return;
        }
        for (const callback of [...state.listeners]) {
          try { callback(event); } catch { log("Salon event listener failed."); }
        }
      }).catch((error) => {
        if (subscriptions.get(channel) === state) subscriptions.delete(channel);
        throw error;
      });
    }
    try {
      await state.ready;
    } catch (error) {
      state.listeners.delete(listener);
      throw error;
    }

    let closed = false;
    return async () => {
      if (closed) return;
      closed = true;
      state.listeners.delete(listener);
      if (state.listeners.size || subscriptions.get(channel) !== state) return;
      subscriptions.delete(channel);
      try { await client.unsubscribe(channel); } catch { log("Salon event unsubscribe failed."); }
    };
  }

  return {
    publishSalonEvent(salonId, event) {
      try { return publish(channelForSalon(salonId), event); }
      catch { log("Salon event publish failed."); return Promise.resolve(false); }
    },
    publishOwnerEvent(salonId, event) {
      try { return publish(channelForOwner(salonId), event); }
      catch { log("Salon event publish failed."); return Promise.resolve(false); }
    },
    subscribeSalonEvents(salonId, listener) {
      return subscribe(channelForSalon(salonId), listener);
    },
    subscribeOwnerEvents(salonId, listener) {
      return subscribe(channelForOwner(salonId), listener);
    },
    async close() {
      const client = subscriber;
      subscriber = undefined;
      subscriberConnect = undefined;
      const channels = [...subscriptions.keys()];
      subscriptions.clear();
      if (!client) return;
      try { if (channels.length) await client.unsubscribe(channels); } catch { log("Salon event subscriber cleanup failed."); }
      try { if (client.isOpen) await client.quit(); } catch {
        client.destroy?.();
        log("Salon event subscriber cleanup failed.");
      }
    },
  };
}

const eventBus = createEventBus();

module.exports = {
  createEventBus,
  publishSalonEvent: eventBus.publishSalonEvent,
  publishOwnerEvent: eventBus.publishOwnerEvent,
  subscribeSalonEvents: eventBus.subscribeSalonEvents,
  subscribeOwnerEvents: eventBus.subscribeOwnerEvents,
  closeEventBus: eventBus.close,
};
