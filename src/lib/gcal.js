// "Add to Google Calendar" links. No Google setup or sign-in on our side: the link opens Google Calendar's
// own "new event" screen with the fields filled in, and the person presses Save there. One event per click.
// All events are all-day. Dates are plain "YYYY-MM-DD" strings and are handled in UTC so time zones never shift them.

const toDay = (s) => new Date(s + "T00:00:00Z");
const fmt = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const addDays = (d, n) => new Date(d.getTime() + n * 864e5);

// Google treats the end of an all-day event as exclusive, so a trip ending on the 5th ends on the 6th.
export function gcalUrl({ title, start, end, details, location }) {
  if (!start) return null;
  const last = toDay(end || start);
  const p = new URLSearchParams({ action: "TEMPLATE", text: title, dates: `${fmt(toDay(start))}/${fmt(addDays(last, 1))}` });
  if (details) p.set("details", details);
  if (location) p.set("location", location);
  return "https://calendar.google.com/calendar/render?" + p.toString();
}

// The last day of reporting period N, counting from the project's start date. Period 1 of a 6-month donor
// format starting 2026-01-01 ends 2026-06-30. Returns null if the project has no start date.
export function periodEnd(projectStart, period, months = 6) {
  if (!projectStart || !period) return null;
  const s = toDay(projectStart);
  const t = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + period * months, 1));
  const lastOfMonth = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(s.getUTCDate(), lastOfMonth));
  return addDays(t, -1).toISOString().slice(0, 10);
}
