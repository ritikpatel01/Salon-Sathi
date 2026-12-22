import test from "node:test";
import assert from "node:assert/strict";
import { appointmentScheduleChanged, appointmentUpdatePayload, editableAppointmentStatuses, updateAppointmentForm } from "./appointmentManagementState.js";

test("status-only changes preserve the schedule sent to the reservation engine", () => {
  const original = { staff: "staff-id", appointmentDate: "2030-01-07", startTime: "10:00", notes: "", status: "confirmed" };
  const completed = { ...original, status: "completed" };
  assert.equal(appointmentScheduleChanged(original, completed), false);
  assert.deepEqual(appointmentUpdatePayload(original, completed), { status: "completed" });
  const moved = { ...original, staff: "any", startTime: "11:00" };
  assert.equal(appointmentScheduleChanged(original, moved), true);
  assert.deepEqual(appointmentUpdatePayload(original, moved), { staff: "any", startTime: "11:00" });
  assert.deepEqual(editableAppointmentStatuses("pending"), ["pending", "confirmed", "cancelled"]);
  assert.deepEqual(editableAppointmentStatuses("completed"), []);
});

test("changing service, staff, or date clears the selected availability slot", () => {
  const initial = { service: "service-a", staff: "staff-a", appointmentDate: "2030-01-01", startTime: "10:00" };
  for (const [field, value] of [["service", "service-b"], ["staff", "staff-b"], ["appointmentDate", "2030-01-02"]]) {
    assert.equal(updateAppointmentForm(initial, field, value).startTime, "");
  }
});

test("changing a service also clears staff; unrelated edits preserve the selected slot", () => {
  const initial = { service: "service-a", staff: "staff-a", appointmentDate: "2030-01-01", startTime: "10:00", notes: "" };
  const changedService = updateAppointmentForm(initial, "service", "service-b");
  assert.equal(changedService.staff, "");
  assert.equal(updateAppointmentForm(initial, "notes", "client note").startTime, "10:00");
});
