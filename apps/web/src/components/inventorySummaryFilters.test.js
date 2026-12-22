import assert from "node:assert/strict";
import test from "node:test";
import { inventorySummaryRequest } from "./inventorySummaryFilters.js";

test("legacy summary pauses requests for incomplete, reversed, and oversized custom ranges", () => {
  for (const [from, to, message] of [
    ["2030-01-01", "", /both dates/], ["2030-01-02", "2030-01-01", /on or after/],
    ["2030-01-01", "2030-04-01", /90 calendar days/],
  ]) {
    const request = inventorySummaryRequest("Reports", { period: "custom", from, to });
    assert.equal(request.params, undefined);
    assert.match(request.validationError, message);
  }
});

test("legacy summary sends Kathmandu calendar dates and preserves product and category filters", () => {
  const custom = { period: "custom", from: "2030-01-01", to: "2030-03-31", productId: "product", category: "Hair" };
  assert.deepEqual(inventorySummaryRequest("Reports", custom), { params: custom });
  assert.deepEqual(inventorySummaryRequest("Reports", { ...custom, period: "90d" }), {
    params: { period: "90d", productId: "product", category: "Hair" },
  });
  assert.deepEqual(inventorySummaryRequest("Products", custom), { params: { period: "today" } });
});
