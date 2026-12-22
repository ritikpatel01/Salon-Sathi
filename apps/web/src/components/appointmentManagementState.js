const availabilityInputs = new Set(["service", "staff", "appointmentDate"]);
const scheduleFields = ["staff", "appointmentDate", "startTime"];
const statusOptions = {
  pending: ["pending", "confirmed", "cancelled"],
  confirmed: ["confirmed", "cancelled", "completed", "noShow"],
};

export const editableAppointmentStatuses = (status) => statusOptions[status] || [];
export const appointmentScheduleChanged = (original, current) => scheduleFields.some((field) => original[field] !== current[field]);
export const appointmentUpdatePayload = (original, current) => Object.fromEntries(
  [...scheduleFields, "status", "notes"].filter((field) => original[field] !== current[field]).map((field) => [field, current[field]]),
);

export const updateAppointmentForm = (current, field, value) => {
  const next = { ...current, [field]: value };
  if (availabilityInputs.has(field)) next.startTime = "";
  if (field === "service") next.staff = "";
  return next;
};
