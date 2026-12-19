const IST_TIME_ZONE = "Asia/Kolkata";
const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseDateOnly(value) {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : new Date(value.getTime());
  }

  if (typeof value === "string") {
    const text = value.trim();
    const match = DATE_ONLY_PATTERN.exec(text);
    if (match) {
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      const parsed = new Date(Date.UTC(year, month - 1, day));
      if (
        parsed.getUTCFullYear() !== year ||
        parsed.getUTCMonth() !== month - 1 ||
        parsed.getUTCDate() !== day
      ) return null;
      return parsed;
    }
  }

  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function getISTDateString(value = new Date()) {
  const parsed = parseDateOnly(value);
  if (!parsed) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: IST_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(parsed);
  const fields = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${fields.year}-${fields.month}-${fields.day}`;
}

function getISTTodayDateString(now = new Date()) {
  return getISTDateString(now);
}

function getCalendarDayDifference(fromDate, toDate) {
  if (!DATE_ONLY_PATTERN.test(String(fromDate)) || !DATE_ONLY_PATTERN.test(String(toDate))) {
    return null;
  }
  const from = parseDateOnly(fromDate);
  const to = parseDateOnly(toDate);
  if (!from || !to) return null;
  return Math.round((to.getTime() - from.getTime()) / 86400000);
}

function deriveServiceStatus(endDate, currentStatus, requestedStatus, today = getISTTodayDateString()) {
  // A deliberate cancellation remains in force unless a caller explicitly
  // changes the status through a separate, future reactivation workflow.
  if (requestedStatus === "cancelled" || (!requestedStatus && currentStatus === "cancelled")) {
    return "cancelled";
  }
  const endDay = getISTDateString(endDate);
  if (!endDay || !today) return currentStatus || "active";
  // The service remains valid for the whole end date in IST.
  return endDay < today ? "expired" : "active";
}

module.exports = {
  IST_TIME_ZONE,
  parseDateOnly,
  getISTDateString,
  getISTTodayDateString,
  getCalendarDayDifference,
  deriveServiceStatus,
};
