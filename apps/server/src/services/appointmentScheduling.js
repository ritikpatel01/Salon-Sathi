const timeToMinutes = (time) => {
  if (typeof time !== "string" || !/^([01]\d|2[0-3]):([0-5]\d)$/.test(time)) return NaN;
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
};

const SLOT_INTERVAL_MINUTES = 15;
const NEPAL_UTC_OFFSET_MS = (5 * 60 + 45) * 60 * 1000;

const getWeekday = (date) => new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Kathmandu",
  weekday: "long",
}).format(date).toLowerCase();

const formatDateInNepal = (date) => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kathmandu",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(date);

const getTimeInNepalMinutes = (date) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kathmandu",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const hour = Number(parts.find((part) => part.type === "hour")?.value);
  const minute = Number(parts.find((part) => part.type === "minute")?.value);
  return hour * 60 + minute;
};

const parseCalendarDay = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && formatDateInNepal(date) === value ? date : null;
};

const getAppointmentStart = (date, time) => {
  const day = parseCalendarDay(formatDateInNepal(date));
  return day.getTime() - NEPAL_UTC_OFFSET_MS + timeToMinutes(time) * 60 * 1000;
};

const MANDATORY_LUNCH_BREAK = Object.freeze({ startTime: "13:00", endTime: "14:00" });

const validateSalonSchedule = (salon, date, startTime, duration) => {
  const hours = salon.workingHours?.[getWeekday(date)];
  if (typeof hours !== "string") return { valid: false, message: "The salon is closed on this day." };
  const [openingText, closingText] = hours.split("-");
  const start = timeToMinutes(startTime);
  const opening = timeToMinutes(openingText);
  const closing = timeToMinutes(closingText);
  if (!Number.isFinite(start) || !Number.isFinite(opening) || !Number.isFinite(closing)
    || closing <= opening || !Number.isFinite(duration) || duration <= 0
    || start < opening || start + duration > closing) {
    return { valid: false, message: "Appointment is outside the salon working hours." };
  }
  return { valid: true };
};

const validateBreakSchedule = (day) => {
  const breaks = Array.isArray(day?.breaks) ? day.breaks : [];
  if (!breaks.length) return { valid: true, breaks: [] };
  if (!(day?.isWorking ?? day?.enabled)) return { valid: false, message: "Days off cannot have working breaks." };

  const opening = timeToMinutes(day.startTime);
  const closing = timeToMinutes(day.endTime);
  const parsed = breaks.map((period) => ({
    start: timeToMinutes(period?.startTime),
    end: timeToMinutes(period?.endTime),
  }));
  if (parsed.some((period) => !Number.isFinite(period.start) || !Number.isFinite(period.end)
    || period.start >= period.end || period.start < opening || period.end > closing)
    || parsed.some((period, index) => parsed.slice(0, index).some((other) => period.start < other.end && other.start < period.end))) {
    return { valid: false, message: "The selected staff member has an invalid break schedule." };
  }
  return { valid: true, breaks: parsed };
};

const getEffectiveStaffBreaks = (day) => {
  const configured = validateBreakSchedule(day);
  if (!configured.valid) return configured;
  if (!(day?.isWorking ?? day?.enabled)) return { valid: true, breaks: [] };

  const intervals = [
    ...configured.breaks,
    { start: timeToMinutes(MANDATORY_LUNCH_BREAK.startTime), end: timeToMinutes(MANDATORY_LUNCH_BREAK.endTime) },
  ].sort((left, right) => left.start - right.start);
  const merged = [];
  intervals.forEach((interval) => {
    const previous = merged[merged.length - 1];
    if (previous && interval.start <= previous.end) previous.end = Math.max(previous.end, interval.end);
    else merged.push({ ...interval });
  });
  return { valid: true, breaks: merged };
};

const validateStaffSchedule = (staff, date, startTime, duration) => {
  const day = staff.schedule?.[getWeekday(date)];
  if (!(day?.isWorking ?? day?.enabled)) return { valid: false, message: "The selected staff member is not scheduled to work on this day." };
  const start = timeToMinutes(startTime);
  const opening = timeToMinutes(day.startTime);
  const closing = timeToMinutes(day.endTime);
  if (!Number.isFinite(start) || !Number.isFinite(opening) || !Number.isFinite(closing)
    || closing <= opening || !Number.isFinite(duration) || duration <= 0
    || start < opening || start + duration > closing) {
    return { valid: false, message: "The appointment is outside the selected staff member's working hours." };
  }
  const breakSchedule = getEffectiveStaffBreaks(day);
  if (!breakSchedule.valid) return breakSchedule;
  const end = start + duration;
  if (breakSchedule.breaks?.some((period) => start < period.end && period.start < end)) {
    return { valid: false, message: "The appointment overlaps a staff break." };
  }
  return { valid: true };
};

const hasTimeConflict = (appointments, startTime, duration) => {
  const requestedStart = timeToMinutes(startTime);
  if (!Number.isFinite(requestedStart) || !Number.isFinite(duration) || duration <= 0) return true;
  const requestedEnd = requestedStart + duration;
  return appointments.some((appointment) => {
    const existingStart = timeToMinutes(appointment.startTime);
    const existingDuration = Number(appointment.duration);
    if (!Number.isFinite(existingStart) || !Number.isFinite(existingDuration) || existingDuration <= 0) return true;
    const existingEnd = existingStart + existingDuration;
    return requestedStart < existingEnd && existingStart < requestedEnd;
  });
};

const getStaffOpening = (salon, staff, weekday) => {
  const salonHours = salon.workingHours?.[weekday];
  if (typeof salonHours !== "string") return NaN;
  return Math.max(timeToMinutes(salonHours.split("-")[0]), timeToMinutes(staff.schedule?.[weekday]?.startTime));
};

const isOfferedStart = (salon, staff, date, startTime) => {
  const start = timeToMinutes(startTime);
  const opening = getStaffOpening(salon, staff, getWeekday(date));
  return start >= opening && (start - opening) % SLOT_INTERVAL_MINUTES === 0;
};

const getAvailableSlots = ({ salon, staff, date, duration, appointments = [], intervalMinutes = SLOT_INTERVAL_MINUTES, now = new Date() }) => {
  const weekday = getWeekday(date);
  const salonHours = salon.workingHours?.[weekday];
  const staffDay = staff.schedule?.[weekday];
  if (typeof salonHours !== "string" || !(staffDay?.isWorking ?? staffDay?.enabled)
    || !Number.isInteger(duration) || duration < 1
    || !Number.isInteger(intervalMinutes) || intervalMinutes < 1) return [];

  const salonCloseText = salonHours.split("-")[1];
  const opening = getStaffOpening(salon, staff, weekday);
  const closing = Math.min(timeToMinutes(salonCloseText), timeToMinutes(staffDay.endTime));
  if (!Number.isFinite(opening) || !Number.isFinite(closing) || closing <= opening) return [];

  const breakSchedule = getEffectiveStaffBreaks(staffDay);
  if (!breakSchedule.valid) return [];
  const breaks = breakSchedule.breaks;
  const isToday = formatDateInNepal(date) === formatDateInNepal(now);
  const currentMinutes = isToday ? getTimeInNepalMinutes(now) : -1;
  const slots = [];
  for (let start = opening; start + duration <= closing; start += intervalMinutes) {
    if (isToday && start <= currentMinutes) continue;
    const end = start + duration;
    const overlapsBreak = breaks.some((breakPeriod) => start < breakPeriod.end && breakPeriod.start < end);
    const startTime = `${String(Math.floor(start / 60)).padStart(2, "0")}:${String(start % 60).padStart(2, "0")}`;
    if (!overlapsBreak && !hasTimeConflict(appointments, startTime, duration)) slots.push(startTime);
  }
  return slots;
};

const getNepalDateRange = (date) => {
  const dateKey = formatDateInNepal(date);
  const start = new Date(`${dateKey}T00:00:00.000Z`);
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
};

module.exports = {
  SLOT_INTERVAL_MINUTES,
  NEPAL_UTC_OFFSET_MS,
  parseCalendarDay,
  getAppointmentStart,
  isOfferedStart,
  timeToMinutes,
  getWeekday,
  formatDateInNepal,
  getTimeInNepalMinutes,
  validateSalonSchedule,
  validateStaffSchedule,
  validateBreakSchedule,
  getEffectiveStaffBreaks,
  MANDATORY_LUNCH_BREAK,
  hasTimeConflict,
  getAvailableSlots,
  getNepalDateRange,
};
