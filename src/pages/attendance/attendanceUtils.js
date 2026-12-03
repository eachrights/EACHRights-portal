// Dates and times for the attendance pages. Everything is worked out in the office time zone from attendance_settings.
export const DAY_MS = 86400000;

export const dayKey = (iso, tz) => new Date(iso).toLocaleDateString("en-CA", { timeZone: tz });
export const timeOf = (iso, tz) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz });
const noon = (key) => new Date(`${key}T12:00:00Z`);
export const addDays = (key, n) => new Date(+noon(key) + n * DAY_MS).toISOString().slice(0, 10);
export const isoWeekday = (key) => noon(key).getUTCDay() || 7; // 1 = Monday ... 7 = Sunday
export const dayLabel = (key) => noon(key).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
export const fullDate = (key) => noon(key).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const monthEnd = (ym) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };

// 7.5 hours -> "7h 30m"
export const hoursText = (h) => { if (!h || h <= 0) return "-"; const m = Math.round(h * 60); return `${Math.floor(m / 60)}h ${m % 60}m`; };
// "08:30:00" -> minutes after midnight
export const toMinutes = (s) => { const [h, m] = String(s || "").split(":").map(Number); return h * 60 + m; };
// minutes after midnight, in the office time zone
export const minutesOf = (iso, tz) => {
  const [h, m] = new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz }).split(":").map(Number);
  return h * 60 + m;
};

export const RANGES = [["week", "This week"], ["month", "This month"], ["lastmonth", "Last month"], ["30d", "Last 30 days"]];
export function rangeDays(range, today) {
  if (range === "month") return { from: `${today.slice(0, 7)}-01`, to: today };
  if (range === "lastmonth") { const last = addDays(`${today.slice(0, 7)}-01`, -1); return { from: `${last.slice(0, 7)}-01`, to: last }; }
  if (range === "30d") return { from: addDays(today, -29), to: today };
  return { from: addDays(today, -(isoWeekday(today) - 1)), to: today }; // week starts Monday
}

// One row per day from `from` to `to`: present, absent, weekend, leave or upcoming, with that day's hours and lateness.
export function buildDays({ rows, leave, cfg, from, to, today, now }) {
  const tz = cfg.timezone;
  const start = toMinutes(cfg.work_start) + cfg.grace_minutes;
  const byDay = new Map();
  rows.forEach((r) => { const k = dayKey(r.clock_in, tz); byDay.set(k, [...(byDay.get(k) || []), r]); });
  const onLeave = (k) => leave.some((l) => l.start_date <= k && k <= l.end_date);
  const days = [];
  for (let k = from; k <= to; k = addDays(k, 1)) {
    const recs = (byDay.get(k) || []).sort((a, b) => a.clock_in.localeCompare(b.clock_in));
    const workingDay = cfg.working_days.includes(isoWeekday(k));
    let state = "absent";
    if (recs.length) state = "present";
    else if (!workingDay) state = "weekend";
    else if (onLeave(k)) state = "leave";
    else if (k >= today) state = "upcoming";
    const hours = recs.reduce((h, r) => h + ((r.clock_out ? new Date(r.clock_out) : now) - new Date(r.clock_in)) / 36e5, 0);
    days.push({
      date: k, state, hours, recs,
      in: recs[0]?.clock_in || null,
      out: recs.some((r) => !r.clock_out) ? null : recs[recs.length - 1]?.clock_out || null,
      open: recs.some((r) => !r.clock_out),
      late: !!recs.length && workingDay && minutesOf(recs[0].clock_in, tz) > start,
    });
  }
  return days;
}

export const METRICS = {
  present: { label: "Days present", test: (d) => d.state === "present" },
  late: { label: "Late arrivals", test: (d) => d.late },
  absent: { label: "Days absent", test: (d) => d.state === "absent" },
};
export const filterDays = (days, key) => (key && METRICS[key] ? days.filter(METRICS[key].test) : days);

// "2026-12-01" + "08:55" in the office time zone -> an ISO timestamp (works whatever the browser's own zone is)
export function zonedToIso(date, time, tz) {
  const [y, mo, d] = date.split("-").map(Number); const [h, mi] = time.split(":").map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
    .formatToParts(new Date(guess)).map((x) => [x.type, Number(x.value)]));
  const offset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(guess / 1000) * 1000;
  return new Date(guess - offset).toISOString();
}
export const timeInput = (iso, tz) => (iso ? timeOf(iso, tz) : ""); // "08:55" for <input type="time">
export const SOURCE = { qr: "QR code", scanner: "Scanner", manual: "Entered by a manager" };
