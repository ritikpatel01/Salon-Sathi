const assert = require("node:assert/strict");
const test = require("node:test");
const { reportDateRange, reportDays } = require("../src/services/reportDateRange");
const { appointmentReportQuery } = require("../src/validations/reportValidation");

test("the 30-day default is anchored at Kathmandu midnight", () => {
  const before = reportDateRange({}, new Date("2030-01-30T18:14:59.999Z"));
  const at = reportDateRange({}, new Date("2030-01-30T18:15:00.000Z"));
  assert.equal(before.from, "2030-01-01");
  assert.equal(before.to, "2030-01-30");
  assert.equal(before.start.toISOString(), "2029-12-31T18:15:00.000Z");
  assert.equal(before.end.toISOString(), "2030-01-30T18:15:00.000Z");
  assert.equal(at.from, "2030-01-02");
  assert.equal(at.to, "2030-01-31");
  assert.equal(at.days, 30);
  assert.equal(at.timezone, "Asia/Kathmandu");
});

test("inclusive calendar dates produce a half-open interval over a leap day", () => {
  const range = reportDateRange({ from: "2028-02-28", to: "2028-03-01" });
  assert.deepEqual(reportDays(range), ["2028-02-28", "2028-02-29", "2028-03-01"]);
  assert.equal(range.start.toISOString(), "2028-02-27T18:15:00.000Z");
  assert.equal(range.end.toISOString(), "2028-03-01T18:15:00.000Z");
  const contains = (value) => new Date(value) >= range.start && new Date(value) < range.end;
  assert.equal(contains("2028-02-27T18:14:59.999Z"), false);
  assert.equal(contains("2028-02-27T18:15:00.000Z"), true);
  assert.equal(contains("2028-02-28T00:00:00.000Z"), true);
  assert.equal(contains("2028-03-01T18:14:59.999Z"), true);
  assert.equal(contains("2028-03-01T18:15:00.000Z"), false);
});

test("report query enforces valid paired dates, a 90-day limit and bounded sorting options", () => {
  const parse = (query) => appointmentReportQuery.safeParse(query).success;
  assert.equal(parse({}), true);
  assert.equal(parse({ from: "2030-01-01", to: "2030-03-31" }), true);
  for (const query of [
    { from: "2030-01-01", to: "2030-04-01" }, { from: "2030-01-01" },
    { from: "2027-02-29", to: "2027-03-01" }, { from: "2030-01-02", to: "2030-01-01" },
    { from: "2030-01-01T00:00:00Z", to: "2030-01-02" }, { limit: "101" }, { page: "1e2" },
    { sort: "guestContact" }, { direction: "0" }, { basis: ["created", "scheduled"] },
    { source: "walkIn" }, { status: "unknown" }, { salon: "123" }, { staffId: ["123"] },
  ]) assert.equal(parse(query), false, JSON.stringify(query));
});
