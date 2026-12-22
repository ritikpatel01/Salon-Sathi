import assert from "node:assert/strict";
import test from "node:test";
import {
  formatStaffCount, salonTeamRows, catalogueSalons, teamBookingChoice, bookingToday, bookingTimeError, quickVisitTimes, suggestionReply, staffConflict, customerInitials, filterCustomerAppointments, formatSalonWorkingHours, relativeNotificationTime, titleCaseCustomerName, upcomingAppointments,
} from "./customerDashboardPresentation.js";

test("customer greetings and initials use title case", () => {
  assert.equal(titleCaseCustomerName("  karan patel  "), "Karan Patel");
  assert.equal(customerInitials("karan patel"), "KP");
});

test("upcoming and past booking filters use real statuses and appointment times", () => {
  const now = Date.parse("2030-01-06T12:00:00+05:45");
  const rows = [
    { _id: "next", status: "confirmed", appointmentDate: "2030-01-07T00:00:00.000Z", startTime: "11:15" },
    { _id: "pending", status: "pending", appointmentDate: "2030-01-07T00:00:00.000Z", startTime: "10:00" },
    { _id: "past", status: "completed", appointmentDate: "2029-12-20T00:00:00.000Z", startTime: "10:00" },
    { _id: "cancelled", status: "cancelled", appointmentDate: "2030-01-08T00:00:00.000Z", startTime: "10:00" },
  ];
  assert.deepEqual(upcomingAppointments(rows, now).map(({ _id }) => _id), ["pending", "next"]);
  assert.deepEqual(filterCustomerAppointments(rows, "past", now).map(({ _id }) => _id), ["past", "cancelled"]);
  assert.equal(filterCustomerAppointments(rows, "all", now).length, 4);
});

test("notification timestamps are relative without inventing missing dates", () => {
  const now = Date.parse("2030-01-01T00:10:00Z");
  assert.equal(relativeNotificationTime("2030-01-01T00:08:00Z", now), "2 minutes ago");
  assert.equal(relativeNotificationTime("2030-01-01T00:10:00Z", now), "Just now");
  assert.equal(relativeNotificationTime("invalid", now), "Recently");
});

test("salon opening hours are shown only when valid hours exist in loaded data", () => {
  const hours = { monday: "09:00-17:30", tuesday: "", wednesday: "10:00-18:00" };
  assert.equal(formatSalonWorkingHours(hours), "Mon 09:00–17:30 · Wed 10:00–18:00");
  assert.equal(formatSalonWorkingHours(hours, "monday"), "Monday 09:00–17:30");
  assert.equal(formatSalonWorkingHours(hours, "tuesday"), "Tuesday closed");
  assert.equal(formatSalonWorkingHours({ monday: "bad-hours" }), "");
  assert.equal(formatSalonWorkingHours(null), "");
});

test("booking dates roll over in Nepal and full visits fit around lunch and closing", () => {
  assert.equal(bookingToday(new Date("2030-01-01T18:15:00Z")), "2030-01-02");
  const check = startTime => bookingTimeError({ appointmentDate: "2030-01-02", startTime }, 60, new Date("2030-01-02T04:15Z"));
  assert.match(check("09:59"), /future/);
  for (const time of ["12:00", "14:00", "16:00"]) assert.equal(check(time), "");
  for (const time of ["12:01", "13:00", "13:59"]) assert.match(check(time), /break/);
  assert.match(check("16:01"), /full visit/);
});

test("only staff conflicts provide the banner message and replacement choices", () => {
  const banner = { message: "Maya is already booked", alternatives: [{ _id: "1", name: "Sam" }] };
  assert.deepEqual(staffConflict({ status: 409, data: { ...banner, code: "STAFF_UNAVAILABLE" } }), banner);
  assert.equal(staffConflict({ status: 409, data: banner }), null);
});

test("quick times hide past, lunch and long visits that would run late", () => {
  const now = new Date("2030-01-01T10:15:00+05:45");
  assert.deepEqual(quickVisitTimes("2030-01-01", 90, now), ["11:00", "14:00", "15:00"]);
  assert.deepEqual(quickVisitTimes("2030-01-02", 60, now), ["09:00", "10:00", "11:00", "12:00", "14:00", "15:00", "16:00"]);
});

test("accept uses the saved suggestion and another time sends a fresh choice", () => {
  assert.deepEqual(suggestionReply("latest"), { action: "accept", token: "latest" });
  assert.deepEqual(suggestionReply("latest", { date: "2030-01-02", startTime: "11:00", note: "ignored" }),
    { action: "request", token: "latest", date: "2030-01-02", startTime: "11:00" });
});

test("staff chips preserve zero and show a dash for missing or invalid totals", () => {
  assert.equal(formatStaffCount(0), "0");
  assert.equal(formatStaffCount(12), "12");
  for (const value of [null, undefined, -1, NaN, Infinity, 1.5, "2", {}, false]) {
    assert.equal(formatStaffCount(value), "—");
  }
});

test("salon team chips title-case names and only select active staff offering this service", () => {
  const team = {
    activeStaff: [{ id: "a", name: "  laxman PATEL " }, { id: "b", name: "ram patel" }],
    inactiveStaff: [{ id: "c", name: "MAYA" }],
  };
  const [active, inactive] = salonTeamRows(team, [{ _id: "a" }, { _id: "c" }]);
  assert.deepEqual(active.members, [
    { id: "a", name: "Laxman Patel", selectable: true },
    { id: "b", name: "Ram Patel", selectable: false },
  ]);
  assert.deepEqual(inactive.members, [{ id: "c", name: "Maya", selectable: false }]);
});

test("empty teams are distinct from loading, failed or counts-only responses", () => {
  for (const data of [undefined, null, { activeCount: 2 }]) assert.equal(salonTeamRows(data, []), null);
  const rows = salonTeamRows({ activeStaff: [], inactiveStaff: [] }, []);
  assert.deepEqual(rows.map(row => row.empty), ["None right now", "None"]);
});

test("Browse groups by salon ID and enables only active team chips", () => {
  const salons = catalogueSalons([
    { _id: "cut", salon: { _id: "a", salonName: "Studio" } },
    { _id: "wash", salon: { _id: "a", salonName: "Studio" } },
    { _id: "trim", salon: { _id: "b", salonName: "Studio" } },
    { _id: "missing", salon: null },
  ]);
  assert.deepEqual(salons, [
    { id: "a", name: "Studio", serviceIds: ["cut", "wash"] },
    { id: "b", name: "Studio", serviceIds: ["trim"] },
  ]);
  const rows = salonTeamRows({ activeStaff: [{ id: "1", name: "maya" }], inactiveStaff: [{ id: "2", name: "ram" }] });
  assert.equal(rows[0].members[0].selectable, true);
  assert.equal(rows[1].members[0].selectable, false);
});

test("team booking prefers visible matching services and stays with the selected salon", () => {
  const salon = { id: "a", serviceIds: ["wash"] };
  const services = [
    { _id: "other", salon: { _id: "b" } },
    { _id: "cut", salon: { _id: "a" } },
    { _id: "wash", salon: { _id: "a" } },
  ];
  const staff = [{ _id: "1" }];
  const choose = byService => teamBookingChoice(salon, "1", services, byService);
  assert.deepEqual(choose({ other: staff, cut: staff, wash: staff }), { service: "wash", staffId: "1" });
  assert.deepEqual(choose({ cut: staff }), { service: "cut", staffId: "1" });
  assert.deepEqual(choose({ other: staff }), { service: "cut", staffId: "" });
  assert.deepEqual(teamBookingChoice(salon, "1", [], {}), { service: "", staffId: "" });
});
