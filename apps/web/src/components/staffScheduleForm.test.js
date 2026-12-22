import test from "node:test";
import assert from "node:assert/strict";
import {
  appendScheduleBreak,
  normalizeSchedule,
  removeScheduleBreak,
  updateScheduleDay,
  validateStaffScheduleForm,
} from "./staffScheduleForm.js";

test("legacy schedules without breaks normalize to an empty break list", () => {
  const schedule = normalizeSchedule({ monday: { enabled: true, startTime: "09:00", endTime: "17:00" } });
  assert.deepEqual(schedule.monday, { isWorking: true, startTime: "09:00", endTime: "17:00", breaks: [] });
  assert.equal(validateStaffScheduleForm(schedule), "");
});

test("frontend schedule validation rejects breaks outside hours, overlapping breaks, and breaks on days off", () => {
  const makeSchedule = (monday) => normalizeSchedule({ monday });
  assert.match(validateStaffScheduleForm(makeSchedule({ isWorking: true, startTime: "09:00", endTime: "17:00", breaks: [{ startTime: "08:00", endTime: "09:30" }] })), /within working hours/);
  assert.match(validateStaffScheduleForm(makeSchedule({ isWorking: true, startTime: "09:00", endTime: "17:00", breaks: [{ startTime: "12:00", endTime: "13:00" }, { startTime: "12:30", endTime: "13:30" }] })), /cannot overlap/);
  assert.match(validateStaffScheduleForm({ ...makeSchedule({ isWorking: false }), monday: { isWorking: false, startTime: "09:00", endTime: "17:00", breaks: [{ startTime: "12:00", endTime: "13:00" }] } }), /days off/);
});

test("break rows can be added and removed, and switching a day off clears them", () => {
  const schedule = normalizeSchedule({ monday: { isWorking: true } });
  const withBreak = appendScheduleBreak(schedule, "monday");
  assert.equal(withBreak.monday.breaks.length, 1);
  assert.equal(removeScheduleBreak(withBreak, "monday", 0).monday.breaks.length, 0);
  assert.deepEqual(updateScheduleDay(withBreak, "monday", "isWorking", false).monday.breaks, []);
});
