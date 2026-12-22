const days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const timePattern = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const normalizeSchedule = (schedule = {}) => Object.fromEntries(days.map((day) => {
  const value = schedule[day] || {};
  const isWorking = Boolean(value.isWorking ?? value.enabled);
  return [day, {
    isWorking,
    startTime: value.startTime || "09:00",
    endTime: value.endTime || "17:00",
    breaks: isWorking && Array.isArray(value.breaks) ? value.breaks.map((period) => ({ ...period })) : [],
  }];
}));

export const updateScheduleDay = (schedule, day, field, value) => {
  const updated = { ...schedule[day], [field]: value };
  if (field === "isWorking" && !value) updated.breaks = [];
  return { ...schedule, [day]: updated };
};

export const appendScheduleBreak = (schedule, day) => ({
  ...schedule,
  [day]: { ...schedule[day], breaks: [...schedule[day].breaks, { startTime: "", endTime: "" }] },
});

export const updateScheduleBreak = (schedule, day, index, field, value) => ({
  ...schedule,
  [day]: {
    ...schedule[day],
    breaks: schedule[day].breaks.map((period, periodIndex) => periodIndex === index ? { ...period, [field]: value } : period),
  },
});

export const removeScheduleBreak = (schedule, day, index) => ({
  ...schedule,
  [day]: { ...schedule[day], breaks: schedule[day].breaks.filter((_, periodIndex) => periodIndex !== index) },
});

export const validateStaffScheduleForm = (schedule) => {
  for (const day of days) {
    const value = schedule[day] || {};
    const breaks = Array.isArray(value.breaks) ? value.breaks : [];
    if (!value.isWorking && breaks.length) return `${day}: days off cannot have breaks.`;
    if (!value.isWorking) continue;
    if (!timePattern.test(value.startTime) || !timePattern.test(value.endTime) || value.startTime >= value.endTime) {
      return `${day}: enter valid working hours.`;
    }
    for (let index = 0; index < breaks.length; index += 1) {
      const period = breaks[index];
      if (!timePattern.test(period.startTime) || !timePattern.test(period.endTime) || period.startTime >= period.endTime) {
        return `${day}: each break must have a valid start before its end.`;
      }
      if (period.startTime < value.startTime || period.endTime > value.endTime) {
        return `${day}: breaks must fall within working hours.`;
      }
      if (breaks.slice(0, index).some((other) => period.startTime < other.endTime && other.startTime < period.endTime)) {
        return `${day}: breaks cannot overlap.`;
      }
    }
  }
  return "";
};
