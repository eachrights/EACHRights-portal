import { supabase } from "../supabaseClient";
import { currentValue } from "./indicators";

// Programme indicators (schema_v49): one indicator for a programme, fed by project indicators that measure the same thing
// in the same unit. The programme figure is worked out from each project indicator's current value (the same
// "current value" every other page uses), so it always agrees with the project pages.
export const ROLLUPS = { sum: "Add up the projects", average: "Average of the projects" };

const norm = (u) => String(u || "").trim().toLowerCase();
export const sameUnit = (a, b) => norm(a) === norm(b);
const r2 = (n) => Math.round(n * 100) / 100;
const hasTarget = (i) => i.target != null && i.target !== "" && Number(i.target) > 0;

// pi: a programme indicator. linked: the project indicators feeding it. cur: { indicatorId: current value or null }.
export function rollup(pi, linked, cur) {
  const vals = linked.filter((i) => cur[i.id] != null).map((i) => Number(cur[i.id]));
  const total = vals.reduce((s, x) => s + x, 0);
  const value = vals.length ? r2(pi.rollup === "average" ? total / vals.length : total) : null;
  // The programme's own target if it has one; otherwise built from the project targets, but only when every linked indicator has one.
  let target = pi.target != null && pi.target !== "" ? Number(pi.target) : null;
  let derived = false;
  if (target == null && linked.length > 0 && linked.every(hasTarget)) {
    const t = linked.reduce((s, i) => s + Number(i.target), 0);
    target = r2(pi.rollup === "average" ? t / linked.length : t);
    derived = true;
  }
  const pct = value != null && target ? Math.round((value / target) * 100) : null;
  return { value, target, derived, pct, linked: linked.length, reporting: vals.length };
}

// Linking goes through database functions so a programme lead, who cannot edit project frameworks, can still link their own
// programme's results (schema_v51). Where those functions do not exist yet, the plain update is used, as before.
async function viaFunction(name, args, fallback) {
  const r = await supabase.rpc(name, args);
  if (r.error && (r.error.code === "PGRST202" || /could not find the function/i.test(r.error.message || ""))) return fallback();
  return r;
}
export const linkOutcome = (nodeId, outcomeId) => viaFunction("set_outcome_programme_link", { p_node: nodeId, p_outcome: outcomeId || null },
  () => supabase.from("framework_nodes").update({ programme_outcome_id: outcomeId || null }).eq("id", nodeId));
export const linkIndicator = (indId, piId) => viaFunction("set_indicator_programme_link", { p_ind: indId, p_pi: piId || null },
  () => supabase.from("indicators").update({ programme_indicator_id: piId || null }).eq("id", indId));

const chunk = (list, n) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };

// Approved values for some indicators, read in pages (the database returns at most 1000 rows per request).
async function approvedValues(indicatorIds) {
  const out = [];
  for (const ids of chunk(indicatorIds, 100)) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from("indicator_values").select("indicator_id, period, value, status")
        .eq("status", "approved").in("indicator_id", ids).order("id").range(from, from + 999);
      if (error) throw new Error(error.message);
      out.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
  }
  return out;
}

// Everything the programme page needs: the programme indicators, the project indicators of the given projects, and each
// linked indicator's current value. Returns null when schema_v49 has not been run.
export async function loadProgrammeIndicators(programmeId, projectIds) {
  const pi = await supabase.from("programme_indicators").select("*").eq("programme_id", programmeId).order("sort_order").order("code");
  if (pi.error) return null;
  let inds = [];
  if (projectIds.length) {
    const r = await supabase.from("indicators").select("id, project_id, code, name, unit, target, aggregation, programme_indicator_id").in("project_id", projectIds).order("code");
    if (r.error) return null;
    inds = r.data || [];
  }
  const linkedIds = inds.filter((i) => i.programme_indicator_id).map((i) => i.id);
  const values = linkedIds.length ? await approvedValues(linkedIds) : [];
  const cur = {};
  inds.forEach((i) => { cur[i.id] = currentValue(i, values); });
  return { programmeIndicators: pi.data || [], indicators: inds, cur };
}
