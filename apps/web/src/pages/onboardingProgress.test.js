import assert from "node:assert/strict";
import test from "node:test";
import { isMissingSalon, readOwnerSetup } from "./onboardingProgress.js";

test("owner setup uses the persisted boolean from the owned salon response", () => {
  for (const onboardingCompleted of [true, false]) {
    const salon = { _id: "salon", onboardingCompleted };
    assert.equal(readOwnerSetup({ success: true, salon }).onboardingCompleted, onboardingCompleted);
  }
});

test("absent, malformed and unsuccessful setup responses cannot grant dashboard access", () => {
  for (const data of [
    undefined,
    { success: true },
    { success: true, salon: { _id: "salon" } },
    { success: true, salon: { _id: "", onboardingCompleted: true } },
    { success: true, salon: { _id: "salon", onboardingCompleted: "true" } },
    { success: false, salon: { _id: "salon", onboardingCompleted: true } },
  ]) {
    assert.throws(() => readOwnerSetup(data), /Invalid salon setup response/);
  }
  assert.equal(isMissingSalon({ response: { status: 404, data: { code: "SALON_PROFILE_NOT_FOUND" } } }), true);
  assert.equal(isMissingSalon({ response: { status: 404 } }), false);
  assert.equal(isMissingSalon({ response: { status: 500 } }), false);
  assert.equal(isMissingSalon(new Error("Offline")), false);
});
