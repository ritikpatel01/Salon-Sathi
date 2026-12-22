import assert from "node:assert/strict";
import test from "node:test";
import { appointmentStatus, formatAppointmentTime } from "./customerAppointmentStatus.js";

test("customer appointment statuses have distinct labels, colors, and helper copy", () => {
  assert.deepEqual(appointmentStatus("pending"), {
    label: "Pending", style: "border-amber-300/20 bg-amber-300/10 text-amber-200", helper: "Waiting for salon confirmation.",
  });
  assert.equal(appointmentStatus("confirmed", formatAppointmentTime("11:15")).label, "Confirmed");
  assert.equal(appointmentStatus("confirmed", formatAppointmentTime("11:15")).helper, "Confirmed — see you at 11:15 AM.");
  assert.match(appointmentStatus("confirmed").style, /emerald/);
  assert.match(appointmentStatus("completed").style, /sky/);
  assert.match(appointmentStatus("cancelled").style, /rose/);
  assert.equal(appointmentStatus("expired").label, "expired");
});

test("appointment start times render in a readable 12-hour format", () => {
  assert.equal(formatAppointmentTime("00:05"), "12:05 AM");
  assert.equal(formatAppointmentTime("12:00"), "12:00 PM");
  assert.equal(formatAppointmentTime("18:30"), "6:30 PM");
  assert.equal(formatAppointmentTime("invalid"), "invalid");
});
