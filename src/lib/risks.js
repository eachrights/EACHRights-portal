import { supabase } from "../supabaseClient";
import { explain } from "./crud";

// Risk register and learning log (schema_v35.sql). Keep these lists in step with the checks in that file.
export const CATEGORIES = ["Programme delivery", "Security and access", "Financial and fraud", "Safeguarding and protection", "Legal and compliance", "Reputation and donor relations", "Partners and staffing", "Context and political", "Data and M&E", "Health and environment", "Other"];
export const STATUS = { open: "Open", monitoring: "Monitoring", occurred: "Has happened", closed: "Closed" };
export const LIKELIHOOD = { 1: "Rare", 2: "Unlikely", 3: "Possible", 4: "Likely", 5: "Almost certain" };
export const IMPACT = { 1: "Minor", 2: "Moderate", 3: "Serious", 4: "Major", 5: "Severe" };
export const SCALE_HELP = {
  likelihood: ["Rare: would take an unusual combination of events", "Unlikely: could happen, but we would be surprised", "Possible: might well happen during the project", "Likely: we expect it to happen at least once", "Almost certain: it is happening or about to"],
  impact: ["Minor: absorbed in normal work", "Moderate: some delay or extra cost, results unaffected", "Serious: a result or an activity is at risk", "Major: a target will probably be missed, or the donor will be concerned", "Severe: the project, people's safety or our reputation is threatened"],
};

// Rating = likelihood x impact (1 to 25). Bands: 1-4 low, 5-9 medium, 10-15 high, 16-25 critical (same as risk_band() in the database).
export const BAND_LABEL = { low: "Low", medium: "Medium", high: "High", critical: "Critical" };
export const bandOf = (score) => (score >= 16 ? "critical" : score >= 10 ? "high" : score >= 5 ? "medium" : "low");
export const scoreOf = (r) => Number(r.likelihood) * Number(r.impact);
export const ratingText = (score) => `${BAND_LABEL[bandOf(score)]} (${score})`;

export const THEMES = ["Targeting and inclusion", "Programme design", "Delivery and partnerships", "Community engagement and accountability", "Data, monitoring and learning", "Safeguarding and protection", "Operating context", "Budget and procurement", "Capacity and staffing", "Other"];
export const KIND = { lesson: "Lesson", decision: "Decision" };
export const LEARNING_STATUS = { recorded: "Recorded", applied: "Applied", proposed: "Proposed", agreed: "Agreed", implemented: "Implemented", reviewed: "Reviewed" };
export const STATUS_BY_KIND = { lesson: ["recorded", "applied"], decision: ["proposed", "agreed", "implemented", "reviewed"] };
export const OUTCOME = { worked: "It worked", partly: "Partly worked", did_not_work: "It did not work", too_early: "Too early to say" };

export const today = () => new Date().toISOString().slice(0, 10);
export const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");
export const isClosed = (r) => r.status === "closed";

// Is the next review late, or coming up in the next week?
export function reviewState(r) {
  if (isClosed(r) || !r.review_due) return { late: false, soon: false };
  const t = today();
  return { late: r.review_due < t, soon: r.review_due >= t && r.review_due <= addDays(t, 7) };
}

// Compared with when it was first logged: up, down or the same.
export function trendOf(r) {
  if (r.initial_score == null) return "same";
  const now = scoreOf(r);
  return now > r.initial_score ? "up" : now < r.initial_score ? "down" : "same";
}
export const TREND_TEXT = { up: "Rising", down: "Falling", same: "Unchanged" };

// A decision or lesson whose follow-up date has come and gone without being closed off.
export function followUpLate(e) {
  if (!e.follow_up_due || e.follow_up_due >= today()) return false;
  return e.kind === "decision" ? ["agreed", "implemented"].includes(e.status) : e.status === "recorded";
}

// The database returns at most 1000 rows per request, so read in pages.
export async function readAll(make) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make().range(from, from + 999);
    if (error) return { data: out, error };
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return { data: out, error: null };
}

export async function reviewRisk(id, { likelihood, impact, nextReview, note }) {
  const { error } = await supabase.rpc("review_risk", { p_risk: id, p_likelihood: Number(likelihood), p_impact: Number(impact), p_next_review: nextReview, p_note: note || null });
  return explain(error);
}

// ---- Pieces shared by the reports (Reports page, project narrative, donor progress report) -----------------------------
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const day = (d) => (d ? String(d).slice(0, 10) : "");

// A project's risks, lessons and decisions for a report. Steps that fail (for example schema_v35 not run yet) return nothing rather than stopping the report.
export async function loadRiskLearning(projectId, { from, to } = {}) {
  const [r, l, p] = await Promise.all([
    readAll(() => supabase.from("risks").select("*").eq("project_id", projectId).order("id")),
    readAll(() => {
      let q = supabase.from("learning_log").select("*").eq("project_id", projectId).eq("for_reports", true).order("id");
      if (from) q = q.gte("entry_date", from);
      if (to) q = q.lte("entry_date", to);
      return q;
    }),
    supabase.from("profiles").select("id, full_name"),
  ]);
  const names = Object.fromEntries((p.data || []).map((x) => [x.id, x.full_name]));
  return { risks: r.error ? [] : r.data, learning: l.error ? [] : l.data, names };
}

export const RISK_COLUMNS = [{ h: "Ref" }, { h: "Risk" }, { h: "Rating", kind: "status" }, { h: "Owner" }, { h: "Status" }, { h: "Mitigation" }];
export const LESSON_COLUMNS = [{ h: "Date" }, { h: "Lesson" }, { h: "What we will do differently" }];
export const DECISION_COLUMNS = [{ h: "Date" }, { h: "Decision" }, { h: "Why" }, { h: "Status" }, { h: "Outcome" }];

const byScore = (a, b) => scoreOf(b) - scoreOf(a) || String(a.ref_no).localeCompare(String(b.ref_no));
export const riskRows = (risks, names) => [...risks].sort(byScore).map((r) => [r.ref_no, r.title, BAND_LABEL[bandOf(scoreOf(r))], names[r.owner_id] || "", STATUS[r.status], r.mitigation || ""]);
export const lessonRows = (entries) => entries.filter((e) => e.kind === "lesson").sort((a, b) => String(a.entry_date).localeCompare(String(b.entry_date)))
  .map((e) => [day(e.entry_date), `${e.title}. ${e.lesson || ""}`.trim(), e.recommendation || ""]);
export const decisionRows = (entries) => entries.filter((e) => e.kind === "decision").sort((a, b) => String(a.entry_date).localeCompare(String(b.entry_date)))
  .map((e) => [day(e.entry_date), `${e.title}. ${e.decision || ""}`.trim(), e.rationale || "", LEARNING_STATUS[e.status], e.status === "reviewed" ? `${OUTCOME[e.outcome_result] || ""}${e.outcome ? `: ${e.outcome}` : ""}` : ""]);

// One or two sentences on the state of the register, for the written reports. Empty when there are no live risks.
export function riskSentence(risks) {
  const live = risks.filter((r) => !isClosed(r));
  if (!live.length) return "";
  const n = (b) => live.filter((r) => bandOf(scoreOf(r)) === b).length;
  const parts = ["critical", "high", "medium", "low"].filter((b) => n(b)).map((b) => `${n(b)} ${b}`);
  const late = live.filter((r) => reviewState(r).late).length;
  const happened = live.filter((r) => r.status === "occurred").length;
  return `${plural(live.length, "risk is", "risks are")} open in the project risk register (${parts.join(", ")}), each with a named owner.`
    + `${happened ? ` ${plural(happened, "has", "have")} happened.` : ""}${late ? ` ${plural(late, "review is", "reviews are")} overdue.` : " All reviews are up to date."}`;
}
export function learningSentence(entries) {
  const l = entries.filter((e) => e.kind === "lesson").length;
  const d = entries.filter((e) => e.kind === "decision").length;
  if (!l && !d) return "";
  return `The learning log holds ${plural(l, "lesson", "lessons")} and ${plural(d, "adaptive-management decision", "adaptive-management decisions")} for this report (tables below).`;
}
