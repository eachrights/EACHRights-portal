import { supabase } from "../supabaseClient";
import { currentValue } from "./indicators";
import { rollup } from "./disaggregation";

// Status bands used by every chart and slide, so the colours and wording always agree.
export const BANDS = [
  { key: "on_track", label: "On track (75%+)", color: "#17794a" },
  { key: "at_risk", label: "At risk (40–74%)", color: "#c58a00" },
  { key: "behind", label: "Behind (under 40%)", color: "#a3322a" },
  { key: "no_data", label: "No approved data", color: "#9aa7b8" },
];
export const bandOf = (pct) => (pct == null ? "no_data" : pct >= 75 ? "on_track" : pct >= 40 ? "at_risk" : "behind");
export const bandColor = (key) => BANDS.find((b) => b.key === key).color;

const pctOf = (ind, cur) => (ind.target && cur != null ? Math.round((cur / ind.target) * 100) : null);
const monthKey = (d) => String(d).slice(0, 7);

// Loads everything the dashboard, the slideshow and the PowerPoint export need, once.
// Cost tables are only requested for roles that may see costs (the database enforces this too).
export async function loadDashboardData(canSeeCosts) {
  const costs = canSeeCosts
    ? [
        supabase.from("budget_lines").select("project_id, section, amounts"),
        supabase.from("travel_requests").select("project_id, est_cost").eq("status", "approved"),
        supabase.from("expense_claims").select("project_id, amount").eq("status", "approved"),
      ]
    : [{ data: [] }, { data: [] }, { data: [] }];
  const [p, i, v, pending, w, m, b, t, e] = await Promise.all([
    supabase.from("projects").select("*").order("code"),
    supabase.from("indicators").select("*"),
    supabase.from("indicator_values").select("*").eq("status", "approved").order("period"),
    supabase.from("indicator_values").select("id, indicator_id").eq("status", "submitted"),
    supabase.from("workplan_items").select("id, project_id, section"),
    supabase.from("milestones").select("id, project_id"),
    ...costs,
  ]);
  const values = v.data || [];
  const sumBy = (rows, id, f) => (rows || []).filter((r) => r.project_id === id).reduce((s, r) => s + f(r), 0);

  const projects = (p.data || []).map((proj) => {
    const indicators = (i.data || []).filter((x) => x.project_id === proj.id).map((x) => {
      const current = currentValue(x, values);
      const pct = pctOf(x, current);
      const points = values.filter((r) => r.indicator_id === x.id).map((r) => ({ period: r.period, value: Number(r.value) }));
      // approved breakdowns rolled up by group, only for indicators that are reported by sex, age, location and so on
      const disagg = (x.disagg_config || []).length ? rollup(x, values) : null;
      return { ...x, current, pct, band: bandOf(pct), points, disagg };
    });
    // every indicator counts; one with no target or no approved data yet counts as 0%
    const scored = indicators.filter((x) => x.pct != null);
    const bud = (b.data || []).filter((r) => r.project_id === proj.id);
    const periods = Math.max(0, ...bud.map((r) => r.amounts.length));
    return {
      ...proj,
      indicators,
      achievement: scored.length ? Math.round(indicators.reduce((s, x) => s + (x.pct != null ? Math.min(100, x.pct) : 0), 0) / indicators.length) : null,
      bands: Object.fromEntries(BANDS.map((x) => [x.key, indicators.filter((y) => y.band === x.key).length])),
      workplanCount: (w.data || []).filter((r) => r.project_id === proj.id).length,
      milestoneCount: (m.data || []).filter((r) => r.project_id === proj.id).length,
      lastReported: points_last(indicators),
      planned: bud.reduce((s, r) => s + r.amounts.reduce((a, n) => a + Number(n), 0), 0),
      budgetByPeriod: Array.from({ length: periods }, (_, k) => bud.reduce((s, r) => s + Number(r.amounts[k] || 0), 0)),
      budgetBySection: bud.reduce((o, r) => ({ ...o, [r.section]: (o[r.section] || 0) + r.amounts.reduce((a, n) => a + Number(n), 0) }), {}),
      travel: sumBy(t.data, proj.id, (r) => Number(r.est_cost || 0)),
      expenses: sumBy(e.data, proj.id, (r) => Number(r.amount || 0)),
    };
  });

  // Approved values per month across all indicators: how much verified data is arriving over time.
  const byMonth = {};
  values.forEach((r) => { const k = monthKey(r.period); byMonth[k] = (byMonth[k] || 0) + 1; });
  const submissionsByMonth = Object.entries(byMonth).sort(([a], [b2]) => a.localeCompare(b2)).map(([period, count]) => ({ period, count }));

  return { projects, pendingApprovals: (pending.data || []).length, submissionsByMonth, canSeeCosts, generated: new Date() };
}

function points_last(indicators) {
  const all = indicators.flatMap((x) => x.points.map((p) => String(p.period)));
  return all.length ? all.sort().at(-1) : null;
}

// Totals for a set of projects (all of them, or one).
export function summarise(projects) {
  const inds = projects.flatMap((p) => p.indicators);
  const scored = projects.filter((p) => p.achievement != null);
  return {
    projects: projects.length,
    indicators: inds.length,
    achievement: scored.length ? Math.round(scored.reduce((s, p) => s + p.achievement, 0) / scored.length) : null,
    bands: Object.fromEntries(BANDS.map((x) => [x.key, inds.filter((y) => y.band === x.key).length])),
    planned: projects.reduce((s, p) => s + p.planned, 0),
    spent: projects.reduce((s, p) => s + p.travel + p.expenses, 0),
  };
}
