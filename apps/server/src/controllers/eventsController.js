const Salon = require("../models/Salon");
const Appointment = require("../models/Appointment");
const eventBus = require("../services/eventBus");

function createEventsController({ SalonModel = Salon, AppointmentModel = Appointment, bus = eventBus } = {}) {
  async function resolveSalonId(req) {
    const user = req.authUser;
    if (!user) return { status: 401, message: "Please sign in to receive live updates." };
    if (user.role === "salonOwner") {
      const salon = await SalonModel.findOne({ owner: user._id }).select("_id").lean();
      return salon ? { salonId: String(salon._id), owner: true } : { status: 404, message: "Salon profile not found." };
    }
    if (user.role === "staff" && req.staffProfile?.salon) {
      return { salonId: String(req.staffProfile.salon), owner: false };
    }
    if (user.role === "customer") {
      const salonIds = await AppointmentModel.distinct("salon", { customer: user._id });
      return { customerId: String(user._id), salonIds: salonIds.map(String), customer: true };
    }
    return { status: 403, message: "Live updates are available to salon owners and staff." };
  }

  async function stream(req, res) {
    if (!req.authUser) return res.status(401).json({ success: false, code: "AUTH_REQUIRED", message: "Please sign in to receive live updates." });

    let scope;
    try {
      scope = await resolveSalonId(req);
    } catch {
      return res.status(503).json({ success: false, message: "Live updates are temporarily unavailable." });
    }
    if (scope.status) return res.status(scope.status).json({ success: false, message: scope.message });

    let closed = false;
    let heartbeat;
    const unsubscribe = [];
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      for (const stop of unsubscribe.splice(0)) void stop();
    };
    const send = (event) => {
      if (closed || !/^[A-Z][A-Z0-9_]{0,63}$/.test(event?.type || "")) return;
      try { res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`); } catch { cleanup(); }
    };

    res.once("close", cleanup);
    req.once("aborted", cleanup);
    try {
      const salonIds = scope.customer ? scope.salonIds : [scope.salonId];
      const customerSend = scope.customer
        ? (event) => { if (String(event?.payload?.customerId || "") === scope.customerId) send(event); }
        : send;
      for (const salonId of salonIds) {
        if (closed) break;
        const stopSalon = await bus.subscribeSalonEvents(salonId, customerSend);
        if (closed) await stopSalon();
        else unsubscribe.push(stopSalon);
      }

      if (scope.owner && !closed) {
        const stopOwner = await bus.subscribeOwnerEvents(scope.salonId, send);
        if (closed) await stopOwner();
        else unsubscribe.push(stopOwner);
      }
      if (closed) return;

      res.status(200);
      res.set({
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      res.flushHeaders?.();
      res.write(": connected\n\n");
      heartbeat = setInterval(() => {
        if (!closed) {
          try { res.write(": ping\n\n"); } catch { cleanup(); }
        }
      }, 25_000);
      heartbeat.unref?.();
    } catch {
      cleanup();
      if (!res.headersSent) return res.status(503).json({ success: false, message: "Live updates are temporarily unavailable." });
      res.end();
    }
  }

  return { stream, resolveSalonId };
}

const controller = createEventsController();
module.exports = { createEventsController, stream: controller.stream, resolveSalonId: controller.resolveSalonId };
