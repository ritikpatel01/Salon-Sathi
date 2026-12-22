const assert = require("node:assert/strict");
const test = require("node:test");
const mongoose = require("mongoose");
const Staff = require("../src/models/Staff");
const { createStaffSchema, updateStaffSchema } = require("../src/validations/staffValidation");

const profile = (schedule) => ({
  name: "Staff Member",
  email: "staff@example.test",
  phone: "1234567890",
  position: "Stylist",
  schedule,
});

const weekSchedule = (monday) => Object.fromEntries(
  ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
    .map((day) => [day, day === "monday" ? monday : { isWorking: false, startTime: "09:00", endTime: "17:00", breaks: [] }])
);

test("schedule validation accepts a lunch break and multiple non-overlapping breaks", () => {
  const parsed = createStaffSchema.safeParse(profile(weekSchedule({
    isWorking: true,
    startTime: "09:00",
    endTime: "17:00",
    breaks: [{ startTime: "13:00", endTime: "14:00" }, { startTime: "15:30", endTime: "15:45" }],
  })));
  assert.equal(parsed.success, true);
  assert.equal(parsed.data.schedule.monday.isWorking, true);
  assert.equal(parsed.data.schedule.monday.breaks.length, 2);
});

test("schedule validation rejects break order, range, overlap, and day-off violations", () => {
  const invalidSchedules = [
    { isWorking: true, startTime: "09:00", endTime: "17:00", breaks: [{ startTime: "13:00", endTime: "12:00" }] },
    { isWorking: true, startTime: "09:00", endTime: "17:00", breaks: [{ startTime: "08:00", endTime: "09:30" }] },
    { isWorking: true, startTime: "09:00", endTime: "17:00", breaks: [{ startTime: "13:00", endTime: "14:00" }, { startTime: "13:30", endTime: "14:30" }] },
    { isWorking: false, startTime: "09:00", endTime: "17:00", breaks: [{ startTime: "13:00", endTime: "14:00" }] },
  ];
  for (const day of invalidSchedules) assert.equal(createStaffSchema.safeParse(profile(weekSchedule(day))).success, false);
  assert.equal(updateStaffSchema.safeParse({ schedule: weekSchedule(invalidSchedules[2]) }).success, false);
});

test("legacy schedule data without breaks is backward compatible", () => {
  const legacy = { enabled: true, startTime: "09:00", endTime: "17:00" };
  const parsed = createStaffSchema.safeParse(profile(weekSchedule(legacy)));
  assert.equal(parsed.success, true);
  assert.equal(parsed.data.schedule.monday.isWorking, true);
  assert.deepEqual(parsed.data.schedule.monday.breaks, []);

  const staff = new Staff({
    salon: new mongoose.Types.ObjectId(),
    name: "Legacy Staff",
    email: "legacy@example.test",
    phone: "1234567890",
    position: "Stylist",
    schedule: { monday: legacy },
  });
  assert.deepEqual(staff.schedule.monday.breaks, []);
  assert.equal(staff.schedule.monday.isWorking, undefined);
  assert.equal(staff.schedule.monday.enabled, true);
});
