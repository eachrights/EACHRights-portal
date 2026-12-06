import { periodEnd } from "./gcal";

// Reporting periods of a project, counted from its start date (period 1, 2, 3 ...), the same way milestones are dated.
// Dates are plain "YYYY-MM-DD" strings, handled in UTC so time zones never shift them.
export const FREQ_MONTHS = { monthly: 1, quarterly: 3, biannual: 6, annual: 12 };

const toDay = (s) => new Date(`${String(s).slice(0, 10)}T00:00:00Z`);
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => iso(new Date(toDay(s).getTime() + n * 864e5));

export const fmtDay = (s) => (s ? toDay(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "");

// The donor's period length wins, then the project's own reporting frequency, then six months.
export function periodMonthsFor(project, donors = []) {
  const donor = donors.find((d) => d.id === project?.donor_id);
  return donor?.period_months || FREQ_MONTHS[project?.reporting_frequency] || 6;
}

// [{ n, start, end, label, text }] from the project's start date until its end date (or until today when no end date is set).
export function listPeriods(project, months) {
  if (!project?.start_date) return [];
  const today = iso(new Date());
  const last = project.end_date ? String(project.end_date).slice(0, 10) : null;
  const out = [];
  for (let n = 1; n <= 120; n++) {
    const rawEnd = periodEnd(project.start_date, n, months);
    const start = n === 1 ? String(project.start_date).slice(0, 10) : addDays(periodEnd(project.start_date, n - 1, months), 1);
    const end = last && rawEnd > last ? last : rawEnd;
    if (end >= start) out.push({ n, start, end, label: `Period ${n}`, text: `Period ${n}: ${fmtDay(start)} to ${fmtDay(end)}` });
    if (last ? rawEnd >= last : rawEnd >= today) break;
  }
  return out;
}

export const inPeriod = (day, p) => !!day && String(day).slice(0, 10) >= p.start && String(day).slice(0, 10) <= p.end;
