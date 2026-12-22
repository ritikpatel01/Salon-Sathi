const { formatDateInNepal, parseCalendarDay, NEPAL_UTC_OFFSET_MS } = require("./appointmentScheduling");

const REPORT_TIMEZONE = "Asia/Kathmandu";
const DEFAULT_REPORT_DAYS = 30;
const MAX_REPORT_DAYS = 90;
const DAY_MS = 86_400_000;

function reportDateRange({ from, to } = {}, now = new Date()) {
  const lastDay = parseCalendarDay(to ?? formatDateInNepal(now));
  const firstDay = from === undefined && lastDay
    ? new Date(lastDay.getTime() - (DEFAULT_REPORT_DAYS - 1) * DAY_MS)
    : parseCalendarDay(from);

  if (!firstDay || !lastDay || firstDay > lastDay) return null;
  const days = (lastDay - firstDay) / DAY_MS + 1;
  if (days > MAX_REPORT_DAYS) return null;

  return {
    from: formatDateInNepal(firstDay),
    to: formatDateInNepal(lastDay),
    timezone: REPORT_TIMEZONE,
    start: new Date(firstDay.getTime() - NEPAL_UTC_OFFSET_MS),
    end: new Date(lastDay.getTime() + DAY_MS - NEPAL_UTC_OFFSET_MS),
    days,
  };
}

function reportDays(range) {
  return Array.from({ length: range.days }, (_, index) =>
    formatDateInNepal(new Date(range.start.getTime() + index * DAY_MS)),
  );
}

module.exports = { DEFAULT_REPORT_DAYS, MAX_REPORT_DAYS, REPORT_TIMEZONE, reportDateRange, reportDays };
