import assert from "node:assert/strict";
import test from "node:test";
import { openStaffProfile, staffProfileViewReducer } from "./staffManagementView.js";

test("View profile loads the selected staff ID and switches to that profile", async () => {
  const selectedMember = { _id: "staff-42" };
  const returnedProfile = { _id: "staff-42", name: "Selected stylist" };
  const actions = [];
  const requestedPaths = [];
  const dispatch = (action) => actions.push(action);
  const api = {
    get: async (path) => {
      requestedPaths.push(path);
      return { data: { staff: returnedProfile } };
    },
  };

  await openStaffProfile(selectedMember, api, dispatch);
  const view = actions.reduce(staffProfileViewReducer, { mode: "list", staff: null });

  assert.deepEqual(requestedPaths, ["/staff/staff-42"]);
  assert.equal(view.mode, "profile");
  assert.equal(view.staff, returnedProfile);
});

test("closing a staff profile returns to the list view", () => {
  const profile = { mode: "profile", staff: { _id: "staff-42" } };
  assert.deepEqual(staffProfileViewReducer(profile, { type: "CLOSE_PROFILE" }), { mode: "list", staff: null });
});

test("a failed profile request returns to the list view", () => {
  const loading = { mode: "profileLoading", staff: null };
  assert.deepEqual(staffProfileViewReducer(loading, { type: "PROFILE_FAILED" }), { mode: "list", staff: null });
});
