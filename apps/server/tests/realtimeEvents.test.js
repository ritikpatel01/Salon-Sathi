const test = require("node:test");
const assert = require("node:assert/strict");
const { createEventBus } = require("../src/services/eventBus");
const { createEventsController } = require("../src/controllers/eventsController");

const salonA = "aaaaaaaaaaaaaaaaaaaaaaaa";
const salonB = "bbbbbbbbbbbbbbbbbbbbbbbb";

function memoryRedis() {
  const channels = new Map();
  const subscriber = {
    isOpen: false,
    async connect() { this.isOpen = true; },
    async subscribe(channel, listener) {
      if (!channels.has(channel)) channels.set(channel, new Set());
      channels.get(channel).add(listener);
    },
    async unsubscribe(channelOrChannels) {
      for (const channel of Array.isArray(channelOrChannels) ? channelOrChannels : [channelOrChannels]) channels.delete(channel);
    },
    async quit() { this.isOpen = false; },
  };
  return {
    channels,
    createSubscriber: () => subscriber,
    async publishRaw(channel, message) {
      for (const listener of channels.get(channel) || []) listener(message);
    },
  };
}

test("salon Pub/Sub isolates events by salon and keeps owner events private", async () => {
  const redis = memoryRedis();
  const bus = createEventBus(redis);
  const receivedA = [];
  const receivedB = [];
  const staffA = [];
  const stopA = await bus.subscribeSalonEvents(salonA, (event) => receivedA.push(event));
  const stopB = await bus.subscribeSalonEvents(salonB, (event) => receivedB.push(event));
  const stopStaff = await bus.subscribeSalonEvents(salonA, (event) => staffA.push(event));
  await bus.publishSalonEvent(salonA, { type: "APPOINTMENT_UPDATED", payload: { appointmentId: "a1" } });
  await bus.publishSalonEvent(salonB, { type: "APPOINTMENT_UPDATED", payload: { appointmentId: "b1" } });

  assert.deepEqual(receivedA.map(({ payload }) => payload.appointmentId), ["a1"]);
  assert.deepEqual(receivedB.map(({ payload }) => payload.appointmentId), ["b1"]);

  const ownerOnly = [];
  const stopOwner = await bus.subscribeOwnerEvents(salonA, (event) => ownerOnly.push(event));
  await bus.publishOwnerEvent(salonA, { type: "PAYMENT_UPDATED", payload: { appointmentId: "a1", paymentStatus: "paid" } });
  assert.equal(ownerOnly.length, 1);
  assert.equal(receivedA.length, 1);
  assert.equal(staffA.length, 1);
  assert.equal("amount" in ownerOnly[0].payload, false);

  await Promise.all([stopA(), stopB(), stopStaff(), stopOwner()]);
  await bus.close();
});

test("anonymous stream requests are rejected before salon lookup", async () => {
  let lookups = 0;
  const controller = createEventsController({
    SalonModel: { findOne() { lookups += 1; throw new Error("must not query"); } },
    bus: {},
  });
  const response = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await controller.stream({ authUser: null }, response);
  assert.equal(response.statusCode, 401);
  assert.equal(lookups, 0);
});

test("owner salon scope comes from authenticated user, never request salon input", async () => {
  let filter;
  const controller = createEventsController({
    SalonModel: { findOne(value) { filter = value; return { select() { return this; }, lean: async () => ({ _id: salonA }) }; } },
    bus: {},
  });
  const scope = await controller.resolveSalonId({ authUser: { _id: "owner-user", role: "salonOwner" }, query: { salonId: salonB }, body: { salonId: salonB } });
  assert.deepEqual(filter, { owner: "owner-user" });
  assert.equal(scope.salonId, salonA);
});

test("publish failures are best-effort and do not reject", async () => {
  const warnings = [];
  const bus = createEventBus({ publishRaw: async () => { throw new Error("offline"); }, createSubscriber: () => ({}), log: (message) => warnings.push(message) });
  assert.equal(await bus.publishSalonEvent(salonA, { type: "INVENTORY_ALERT" }), false);
  assert.deepEqual(warnings, ["Salon event publish failed."]);
});
