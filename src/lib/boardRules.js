import { periodEnd } from "./gcal";

// The board's status rule and the "budget spent against time elapsed" position, in one place so the dashboard,
// the project pages and the Secretariat update always agree. Pure functions: no database calls.
//
// Board rule (Secretariat update, status key): On track = 70% or more of milestones achieved, At risk = 50-69%,
// Delayed = below 50%. "Milestones" means the required milestones of a project that have fallen due: their reporting
// period has ended, or they have already been marked achieved / not achieved. A milestone still pending after its
// period ended counts as not achieved (it is overdue). Optional milestones are not counted.

export const BOARD_RULE = { onTrack: 70, atRisk: 50 };
export const BOARD_RULE_TEXT = `On track: ${BOARD_RULE.onTrack}% or more of milestones achieved. At risk: ${BOARD_RULE.atRisk}-${BOARD_RULE.onTrack - 1}%. Delayed: below ${BOARD_RULE.atRisk}%.`;
export const BOARD_STATUS = {
  on_track: { label: "On track", tag: "approved", color: "#17794a" },
  at_risk: { label: "At risk", tag: "pending", color: "#c58a00" },
  delayed: { label: "Delayed", tag: "rejected", color: "#a3322a" },
  none: { label: "No milestones due yet", tag: "", color: "#9aa7b8" },
};
export const boardStatusOf = (pct) => (pct == null ? "none" : pct >= BOARD_RULE.onTrack ? "on_track" : pct >= BOARD_RULE.atRisk ? "at_risk" : "delayed");

export const MS_RESULT = { pending: "Pending", achieved: "Achieved", not_achieved: "Not achieved" };

const FREQ_MONTHS = { monthly: 1, quarterly: 3, biannual: 6, annual: 12 };
// Length of a reporting period in months: the donor's, else the project's own frequency, else six.
export const periodMonthsOf = (project, donors = []) => donors.find((d) => d.id === project?.donor_id)?.period_months || FREQ_MONTHS[project?.reporting_frequency] || 6;

export const isoDay = (d = new Date()) => (typeof d === "string" ? d.slice(0, 10) : d.toISOString().slice(0, 10));

// { due, achieved, notAchieved, overdue, upcoming, pct, status } for one project's milestones, as at a day.
export function milestoneProgress(milestones, project, months = 6, asOf = isoDay()) {
  const day = isoDay(asOf);
  const mine = (milestones || []).filter((m) => (m.slot || "required") === "required");
  let achieved = 0, notAchieved = 0, overdue = 0, upcoming = 0;
  for (const m of mine) {
    const state = m.status || "pending";
    const end = project?.start_date ? periodEnd(project.start_date, Number(m.period), months) : null;
    const ended = !!end && end <= day;
    if (state === "achieved") achieved++;
    else if (state === "not_achieved") notAchieved++;
    else if (ended) overdue++;
    else upcoming++;
  }
  const due = achieved + notAchieved + overdue;
  const pct = due > 0 ? Math.round((achieved / due) * 100) : null;
  return { due, achieved, notAchieved, overdue, upcoming, pct, status: boardStatusOf(pct) };
}

// Programme-level view: pool the milestones of several projects (each against its own dates), then apply the same rule.
export function pooledProgress(parts) {
  const sum = (k) => parts.reduce((s, p) => s + p[k], 0);
  const due = sum("due"), achieved = sum("achieved");
  const pct = due > 0 ? Math.round((achieved / due) * 100) : null;
  return { due, achieved, notAchieved: sum("notAchieved"), overdue: sum("overdue"), upcoming: sum("upcoming"), pct, status: boardStatusOf(pct) };
}

// ---- spending against time --------------------------------------------------------------------------------------------
const DAY = 864e5;
const t = (s) => Date.parse(`${String(s).slice(0, 10)}T00:00:00Z`);

// How much of the project's time has passed as at a day: { pct, months, totalMonths }, or null when dates are missing.
export function timeElapsed(start, end, asOf = isoDay()) {
  if (!start || !end) return null;
  const a = t(start), b = t(end) + DAY, now = Math.min(Math.max(t(asOf) + DAY, a), b);
  if (b <= a) return null;
  const pct = Math.round(((now - a) / (b - a)) * 100);
  const mo = (ms) => ms / DAY / 30.4375;
  return { pct, months: Math.min(Math.round(mo(now - a)), Math.round(mo(b - a))), totalMonths: Math.round(mo(b - a)) };
}

// The 1-based reporting period a date falls in.
export function periodOf(project, months, date) {
  if (!project?.start_date) return 1;
  const day = isoDay(date);
  for (let n = 1; n <= 120; n++) if (day <= periodEnd(project.start_date, n, months)) return n;
  return 120;
}

// Planned budget up to a day: whole periods that have ended plus the running period in proportion to its days.
export function plannedToDate(amountsByPeriod, project, months = 6, asOf = isoDay()) {
  if (!project?.start_date) return null;
  const day = isoDay(asOf);
  let total = 0;
  amountsByPeriod.forEach((amount, i) => {
    const n = i + 1;
    const end = periodEnd(project.start_date, n, months);
    const prevEnd = n === 1 ? null : periodEnd(project.start_date, n - 1, months);
    const start = prevEnd ? new Date(t(prevEnd) + DAY).toISOString().slice(0, 10) : isoDay(project.start_date);
    if (end <= day) total += Number(amount || 0);
    else if (start <= day) {
      const span = (t(end) - t(start)) / DAY + 1, done = (t(day) - t(start)) / DAY + 1;
      total += Number(amount || 0) * (done / span);
    }
  });
  return Math.round(total * 100) / 100;
}

export const PACE_TOLERANCE = 10; // percentage points either side of "in line"
// planned: whole budget; spent: recorded spending up to the day.
export function spendPosition({ planned, spent, start, end, asOf = isoDay() }) {
  const pctSpent = planned > 0 ? Math.round((spent / planned) * 100) : null;
  const time = timeElapsed(start, end, asOf);
  const gap = pctSpent != null && time ? pctSpent - time.pct : null;
  const pace = gap == null ? null : gap > PACE_TOLERANCE ? "ahead" : gap < -PACE_TOLERANCE ? "behind" : "in_line";
  return { pctSpent, time, gap, pace };
}
export const PACE_TEXT = {
  ahead: "Spending is running ahead of time. Check the budget will last to the end of the project.",
  behind: "Spending is running behind time. Check whether activities are delayed or spending is not yet recorded.",
  in_line: "Spending is in line with time elapsed.",
};

// Total recorded spending, optionally limited to a range of dates.
export function spentBetween(actuals, { from, to } = {}) {
  return Math.round((actuals || []).filter((a) => (!from || a.spent_on >= from) && (!to || a.spent_on <= to)).reduce((s, a) => s + Number(a.amount || 0), 0) * 100) / 100;
}

// ---- programmes (focus areas) ---------------------------------------------------------------------------------------
// The board reads the Secretariat update by programme. A project's programme is set on the project; when it is blank,
// the project's theme is matched to the nearest programme so older projects still land somewhere sensible.
export const PROGRAMMES = [
  "Gender Justice", "Education Justice", "Health Justice", "Environmental and Climate Justice",
  "Economic Justice, Business and Human Rights", "UPR Kenya Coordination", "Institutional Growth and Sustainability",
];
export const OTHER_PROGRAMME = "Other projects";
const THEME_HINTS = [
  [/\bupr\b|universal periodic/i, "UPR Kenya Coordination"],
  [/health|srhr|reproductive/i, "Health Justice"],
  [/educat/i, "Education Justice"],
  [/gender|child|fgm|gbv|women/i, "Gender Justice"],
  [/climate|environment/i, "Environmental and Climate Justice"],
  [/economic|business|labour|labor/i, "Economic Justice, Business and Human Rights"],
  [/institution|organisation|organization|sustainab/i, "Institutional Growth and Sustainability"],
];
export function programmeOf(project) {
  const own = (project?.programme || "").trim();
  if (own) return own;
  const theme = project?.theme || "";
  const hit = THEME_HINTS.find(([re]) => re.test(theme));
  return hit ? hit[1] : OTHER_PROGRAMME;
}
// Programmes in the board's order first, then any custom ones, then "Other projects".
// `order` is the list kept under Projects > Programmes; the built-in list is used until that exists.
export const sortProgrammes = (names, order = PROGRAMMES) => [...new Set(names)].sort((a, b) => {
  const rank = (n) => (order.includes(n) ? order.indexOf(n) : n === OTHER_PROGRAMME ? 1000 : 500);
  return rank(a) - rank(b) || a.localeCompare(b);
});
