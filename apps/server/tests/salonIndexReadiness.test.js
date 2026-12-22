const assert = require("node:assert/strict");
const test = require("node:test");
const { salonOwnerIndex, isExpectedSalonOwnerIndex, verifySalonOwnerIndex } = require("../src/config/salonIndexReadiness");
const { safeStartupMessage } = require("../src/config/runtime");
const Salon = require("../src/models/Salon");

const correctIndex = { name: "owner_1", key: { owner: 1 }, unique: true };

function connectionWith(indexes, error) {
  const calls = [];
  const connection = { db: { collection(name) {
    calls.push(["collection", name]);
    return { listIndexes() {
      calls.push(["listIndexes"]);
      return { async toArray() { if (error) throw error; return indexes; } };
    } };
  } } };
  return { connection, calls };
}

test("Salon owner index contract is explicitly named and unique", () => {
  assert.deepEqual(salonOwnerIndex, { name: "owner_1", key: { owner: 1 }, unique: true });
  assert.equal(isExpectedSalonOwnerIndex(correctIndex), true);
  assert.equal(Salon.schema.options.autoIndex, false);
  assert.deepEqual(Salon.schema.indexes(), [[{ owner: 1 }, { unique: true, name: "owner_1" }]]);
});

test("readiness accepts only the exact owner index and performs no writes", async (t) => {
  const cases = [
    ["correct index", [correctIndex], true],
    ["missing index", [], false],
    ["incorrect name", [{ ...correctIndex, name: "salon_owner_unique" }], false],
    ["incorrect key", [{ ...correctIndex, key: { owner: 1, salonName: 1 } }], false],
    ["non-unique index", [{ name: "owner_1", key: { owner: 1 }, unique: false }], false],
    ["sparse index", [{ ...correctIndex, sparse: true }], false],
    ["partial index", [{ ...correctIndex, partialFilterExpression: { owner: { $type: "objectId" } } }], false],
    ["unexpected collation", [{ ...correctIndex, collation: { locale: "en" } }], false],
    ["unexpected TTL option", [{ ...correctIndex, expireAfterSeconds: 3600 }], false],
    ["hidden index", [{ ...correctIndex, hidden: true }], false],
  ];
  for (const [name, indexes, expected] of cases) {
    await t.test(name, async () => {
      const { connection, calls } = connectionWith(indexes);
      if (expected) await assert.doesNotReject(verifySalonOwnerIndex(connection));
      else await assert.rejects(verifySalonOwnerIndex(connection), { code: "SALON_OWNER_INDEX_INVALID" });
      assert.deepEqual(calls, [["collection", "salons"], ["listIndexes"]]);
    });
  }
});

test("index inspection failures fail closed without exposing driver details", async () => {
  const { connection, calls } = connectionWith([], new Error("private connection string fixture"));
  await assert.rejects(verifySalonOwnerIndex(connection), (error) => {
    assert.equal(error.code, "SALON_OWNER_INDEX_INVALID");
    assert.equal(safeStartupMessage(error), "The required Salon owner index is missing or invalid.");
    assert.doesNotMatch(error.stack, /private connection string fixture/);
    return true;
  });
  assert.deepEqual(calls, [["collection", "salons"], ["listIndexes"]]);
});
