const kathmanduDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kathmandu", year: "numeric", month: "2-digit", day: "2-digit",
});

export function titleCaseCustomerName(value) {
  return String(value || "Customer").trim().toLocaleLowerCase().replace(/(^|[\s'-])([\p{L}])/gu,
    (_, separator, letter) => `${separator}${letter.toLocaleUpperCase()}`) || "Customer";
}

export function customerInitials(value) {
  return titleCaseCustomerName(value).split(/\s+/).filter(Boolean).slice(0, 2)
    .map((part) => part[0]?.toLocaleUpperCase()).join("") || "C";
}

export function formatSalonWorkingHours(workingHours, selectedDay = "") {
  if (!workingHours || typeof workingHours !== "object" || Array.isArray(workingHours)) return "";
  const weekdays = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
  const validRange = (value) => typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d-(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
  const dayName = (day) => day[0].toUpperCase() + day.slice(1);

  if (selectedDay) {
    const day = selectedDay.toLowerCase();
    if (!weekdays.includes(day)) return "";
    const hours = workingHours[day];
    return validRange(hours) ? `${dayName(day)} ${hours.replace("-", "–")}` : `${dayName(day)} closed`;
  }

  return weekdays
    .filter((day) => validRange(workingHours[day]))
    .map((day) => `${day.slice(0, 3)[0].toUpperCase()}${day.slice(0, 3).slice(1)} ${workingHours[day].replace("-", "–")}`)
    .join(" · ");
}

export function appointmentStartTimestamp(appointment) {
  const date = appointment?.appointmentDate;
  if (!date || !appointment?.startTime) return Number.POSITIVE_INFINITY;
  const parsedDate = new Date(date);
  if (Number.isNaN(parsedDate.getTime())) return Number.POSITIVE_INFINITY;
  const day = kathmanduDate.format(parsedDate);
  const match = /^(\d{2}):(\d{2})$/.exec(appointment.startTime);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return Number.POSITIVE_INFINITY;
  return Date.parse(`${day}T${match[1]}:${match[2]}:00+05:45`);
}

export function upcomingAppointments(appointments, now = Date.now()) {
  return (Array.isArray(appointments) ? appointments : [])
    .filter((appointment) => ["pending", "confirmed"].includes(String(appointment.status).toLowerCase())
      && appointmentStartTimestamp(appointment) >= now)
    .sort((left, right) => appointmentStartTimestamp(left) - appointmentStartTimestamp(right));
}

export function filterCustomerAppointments(appointments, filter, now = Date.now()) {
  const rows = Array.isArray(appointments) ? appointments : [];
  if (filter === "all") return rows;
  if (filter === "upcoming") {
    const upcomingIds = new Set(upcomingAppointments(rows, now).map(({ _id }) => _id));
    return rows.filter(({ _id }) => upcomingIds.has(_id));
  }
  if (filter === "past") {
    const upcomingIds = new Set(upcomingAppointments(rows, now).map(({ _id }) => _id));
    return rows.filter(({ _id }) => !upcomingIds.has(_id));
  }
  return rows;
}

export function relativeNotificationTime(value, now = Date.now()) {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return "Recently";
  const seconds = Math.round((timestamp - now) / 1000);
  const absolute = Math.abs(seconds);
  const [amount, unit] = absolute < 60 ? [absolute, "second"]
    : absolute < 3600 ? [Math.round(absolute / 60), "minute"]
      : absolute < 86400 ? [Math.round(absolute / 3600), "hour"]
        : [Math.round(absolute / 86400), "day"];
  if (amount === 0) return "Just now";
  const label = `${amount} ${unit}${amount === 1 ? "" : "s"}`;
  return seconds < 0 ? `${label} ago` : `In ${label}`;
}

export const bookingToday = (now = new Date()) => kathmanduDate.format(now);

export function bookingTimeError({ appointmentDate, startTime }, duration = 1, now = new Date()) {
  if (appointmentDate && (appointmentDate < bookingToday(now) ||
    (startTime && Date.parse(`${appointmentDate}T${startTime}:00+05:45`) <= now.getTime()))) {
    return "Please choose a future date and time.";
  }
  if (!startTime) return "";
  const [hours, minutes] = startTime.split(":").map(Number);
  const start = hours * 60 + minutes;
  const end = start + Number(duration);
  if (start < 840 && end > 780) return "Salon is on break from 1:00 PM to 2:00 PM. Please pick another time.";
  if (start < 540 || end > 1020) return "Please choose a time that fits your full visit between 9:00 AM and 5:00 PM.";
  return "";
}

export function staffConflict(response) {
  if (response?.status !== 409 || response.data?.code !== "STAFF_UNAVAILABLE") return null;
  const { message, alternatives } = response.data;
  return { message, alternatives: Array.isArray(alternatives) ? alternatives : [] };
}

export function quickVisitTimes(appointmentDate, duration, now = new Date()) {
  return ["09:00", "10:00", "11:00", "12:00", "14:00", "15:00", "16:00"]
    .filter(startTime => !bookingTimeError({ appointmentDate, startTime }, duration, now));
}

export function suggestionReply(token, choice) {
  return choice ? { action: "request", token, date: choice.date, startTime: choice.startTime }
    : { action: "accept", token };
}

export function formatStaffCount(count) {
  return Number.isSafeInteger(count) && count >= 0 ? String(count) : "—";
}

export function salonTeamRows(team, staffOptions) {
  if (!Array.isArray(team?.activeStaff) || !Array.isArray(team?.inactiveStaff)) return null;
  const eligible = staffOptions && new Set(staffOptions.map(person => person._id));
  const row = (members, active) => members.map(({ id, name }) => ({
    id, name: titleCaseCustomerName(name), selectable: active && (!eligible || eligible.has(id)),
  }));
  return [
    { label: "Active", empty: "None right now", members: row(team.activeStaff, true) },
    { label: "Not active", empty: "None", members: row(team.inactiveStaff, false) },
  ];
}

export function catalogueSalons(services) {
  const salons = new Map();
  for (const service of services) {
    const id = service.salon?._id;
    if (!id || !service._id) continue;
    if (!salons.has(id)) salons.set(id, {
      id,
      name: service.salon.salonName,
      city: service.salon.address?.city || service.salon.city || "",
      serviceIds: [],
    });
    salons.get(id).serviceIds.push(service._id);
  }
  return [...salons.values()];
}

export function teamBookingChoice(salon, staffId, services, staffByService) {
  const local = services.filter(service => service.salon?._id === salon.id);
  const matches = local.filter(service => staffByService?.[service._id]?.some(person => person._id === staffId));
  const match = matches.find(service => salon.serviceIds.includes(service._id)) || matches[0];
  return { service: match?._id || local[0]?._id || "", staffId: match ? staffId : "" };
}
