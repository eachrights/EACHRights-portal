// Staff appraisals: the quarterly reviews that add up to the annual one. Pure rules shared by the page and the tests.
// The database (schema_v43.sql) enforces who may do what; these functions only work out dates, scores and wording.

export const SCORE_LABELS = { 1: "Unsatisfactory", 2: "Needs improvement", 3: "Meets expectations", 4: "Exceeds expectations", 5: "Outstanding" };
export const RATINGS = [5, 4, 3, 2, 1].map((n) => SCORE_LABELS[n]);
export const QUARTERS = [1, 2, 3, 4];
export const ANNUAL = 5;

// The rating an average score falls in (same bands as the database).
export const labelFor = (score) => (score == null ? null : score >= 4.5 ? SCORE_LABELS[5] : score >= 3.5 ? SCORE_LABELS[4] : score >= 2.5 ? SCORE_LABELS[3] : score >= 1.5 ? SCORE_LABELS[2] : SCORE_LABELS[1]);

const r2 = (n) => Math.round(n * 100) / 100;
const iso = (d) => d.toISOString().slice(0, 10);
const addMonths = (isoDate, months) => { const d = new Date(`${isoDate}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + months); return iso(d); };
const addDays = (isoDate, days) => iso(new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * 864e5));

// Dates a quarter covers, counted from the cycle's start (so a July year works as well as a January one).
export function quarterSpan(cycle, q) {
  const start = addMonths(cycle.start_date, 3 * (q - 1));
  return { start, end: addDays(addMonths(cycle.start_date, 3 * q), -1) };
}
// The day a review is due: the end of its quarter (or of the cycle, for the annual) plus the cycle's review window.
export const dueDate = (cycle, q) => addDays(q === ANNUAL ? cycle.end_date : quarterSpan(cycle, q).end, cycle.review_days ?? 14);
// Which quarter is running on a day: 1-4, 0 before the cycle, 5 after it.
export function currentQuarter(cycle, today = iso(new Date())) {
  if (today < cycle.start_date) return 0;
  for (const q of QUARTERS) if (today <= quarterSpan(cycle, q).end) return q;
  return ANNUAL;
}

export const totalWeight = (objectives) => (objectives || []).reduce((s, o) => s + Number(o.weight || 0), 0);

// A quarter's overall score from the supervisor's scores: objectives weighted, competencies averaged, then split by the
// cycle's objectives weight. Mirrors appraisal_review_score() in the database.
export function reviewScore({ objectives, competencies, scores, objectivesWeight = 70 }) {
  const sup = (scores || []).filter((s) => s.side === "supervisor");
  const byObj = new Map(sup.filter((s) => s.objective_id).map((s) => [s.objective_id, Number(s.score)]));
  const scored = (objectives || []).filter((o) => byObj.has(o.id));
  const weight = scored.reduce((s, o) => s + Number(o.weight), 0);
  const obj = weight > 0 ? scored.reduce((s, o) => s + Number(o.weight) * byObj.get(o.id), 0) / weight : null;
  const compIds = new Set((competencies || []).map((c) => c.id));
  const cs = sup.filter((s) => s.competency_id && compIds.has(s.competency_id));
  const comp = cs.length ? cs.reduce((s, x) => s + Number(x.score), 0) / cs.length : null;
  if (obj == null && comp == null) return null;
  if (obj == null) return r2(comp);
  if (comp == null) return r2(obj);
  return r2((obj * objectivesWeight) / 100 + (comp * (100 - objectivesWeight)) / 100);
}
// The annual score so far: the average of the quarters that have been scored.
export function annualScore(quarterScores) {
  const done = (quarterScores || []).filter((s) => s != null);
  return done.length ? { score: r2(done.reduce((a, b) => a + b, 0) / done.length), quarters: done.length, label: labelFor(r2(done.reduce((a, b) => a + b, 0) / done.length)) } : { score: null, quarters: 0, label: null };
}

// What stage a review is at, and whose turn it is.
export const STATUS_LABEL = { open: "With staff member", submitted: "With supervisor", reviewed: "Awaiting acknowledgement", acknowledged: "Complete" };
export const STATUS_TAG = { open: "", submitted: "pending", reviewed: "pending", acknowledged: "approved" };
export const OBJECTIVES_LABEL = { draft: "Being drafted", submitted: "With supervisor", agreed: "Agreed" };

export function overdue(review, cycle, today = iso(new Date())) {
  return (review.status === "open" || review.status === "submitted") && today > dueDate(cycle, review.quarter);
}
export const reviewName = (q) => (q === ANNUAL ? "Annual" : `Q${q}`);

// The rating shown for an appraisal: the executive director's moderated one if there is one, else the calculated one.
export const finalRating = (a) => a?.moderated_label || a?.final_label || null;
