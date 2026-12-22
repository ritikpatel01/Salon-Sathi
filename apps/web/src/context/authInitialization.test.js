import assert from "node:assert/strict";
import test from "node:test";
import { initializeAuthenticatedCsrf } from "./authInitialization.js";

test("anonymous startup does not issue a competing CSRF token", async () => {
  const calls = [];
  const user = await initializeAuthenticatedCsrf(
    async () => { calls.push("restore"); return null; },
    async () => { calls.push("csrf"); }
  );
  assert.equal(user, null);
  assert.deepEqual(calls, ["restore"]);
});

test("authenticated startup fetches CSRF only after restoring the cookie session", async () => {
  const calls = [];
  const user = { id: "owner-id", role: "salonOwner" };
  const restored = await initializeAuthenticatedCsrf(
    async () => { calls.push("restore"); return user; },
    async () => { calls.push("csrf"); }
  );
  assert.equal(restored, user);
  assert.deepEqual(calls, ["restore", "csrf"]);
});
