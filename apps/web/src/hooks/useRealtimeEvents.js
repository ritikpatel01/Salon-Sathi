import { useEffect, useRef } from "react";
import api, { getSessionScope } from "../api/axios.js";

const supportedEvents = ["APPOINTMENT_UPDATED", "PAYMENT_UPDATED", "INVENTORY_ALERT"];

/** Subscribe to server-authorized salon events; callers decide how to refresh UI. */
export default function useRealtimeEvents(onEvent, enabled = true) {
  const callback = useRef(onEvent);
  useEffect(() => {
    callback.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    if (!enabled || typeof window === "undefined" || typeof window.EventSource !== "function") return undefined;

    const baseUrl = api.defaults.baseURL || "/api";
    const streamUrl = new URL(`${String(baseUrl).replace(/\/$/, "")}/events/stream`, window.location.href);
    const scope = getSessionScope();
    if (scope && scope !== "anonymous" && /^[a-f0-9]{32}$/.test(scope)) {
      // This selects the existing tab-scoped cookie. The server derives salon identity from auth.
      streamUrl.searchParams.set("sessionScope", scope);
    }
    const source = new window.EventSource(streamUrl.toString(), { withCredentials: true });
    const listeners = supportedEvents.map((type) => {
      const listener = (message) => {
        try {
          const event = JSON.parse(message.data);
          if (event?.type === type) callback.current?.(event);
        } catch {
          // Ignore malformed or stale notifications without interrupting the stream.
        }
      };
      source.addEventListener(type, listener);
      return [type, listener];
    });

    // EventSource reconnects automatically. Avoid console output for expected network/auth transitions.
    source.onerror = () => {};
    return () => {
      for (const [type, listener] of listeners) source.removeEventListener(type, listener);
      source.close();
    };
  }, [enabled]);
}
