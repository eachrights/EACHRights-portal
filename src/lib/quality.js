import { supabase } from "../supabaseClient";

// Data quality checks shown to the person entering data and to the reviewer.
// A flag is { level: "error" | "warn" | "info", code, text }.
//   error  the database will refuse it (outside the allowed range), so approval is blocked
//   warn   unusual or possibly duplicated: the reviewer decides, after a confirmation
//   info   worth knowing
const num = (n) => Number(n).toLocaleString("en-GB", { maximumFractionDigits: 2 });
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// The lowest and highest value allowed for an indicator. An indicator measured in % is held to 0-100 unless limits are set.
export function allowedRange(ind) {
  let lo = ind?.min_value ?? null, hi = ind?.max_value ?? null;
  if (String(ind?.unit || "").trim() === "%") { lo = lo ?? 0; hi = hi ?? 100; }
  return { lo: lo == null ? null : Number(lo), hi: hi == null ? null : Number(hi) };
}

export function rangeProblem(ind, value) {
  if (value === "" || value == null || Number.isNaN(Number(value))) return "";
  const { lo, hi } = allowedRange(ind);
  const v = Number(value);
  const name = `${ind?.code ? ind.code + " " : ""}${ind?.name || "this indicator"}`;
  if (lo != null && v < lo) return `${num(v)} is below the lowest allowed for ${name} (minimum ${num(lo)}).`;
  if (hi != null && v > hi) return `${num(v)} is above the highest allowed for ${name} (maximum ${num(hi)}).`;
  return "";
}

// history: the indicator's approved values (any period), not including the one being checked.
export function valueFlags(ind, row, history = []) {
  const flags = [];
  if (!ind || row.value === "" || row.value == null) return flags;
  const v = Number(row.value);
  const bad = rangeProblem(ind, v);
  if (bad) flags.push({ level: "error", code: "range", text: bad });

  const prior = history.filter((h) => h.id !== row.id && h.indicator_id === ind.id).map((h) => Number(h.value)).filter((x) => Number.isFinite(x));
  if (prior.length >= 3) {
    const m = median(prior);
    if (m > 0 && v >= m * 3) flags.push({ level: "warn", code: "high", text: `${num(v)} is ${num(v / m)} times the usual value for this indicator (typically ${num(m)}). Check for an extra zero or a total entered as a single period.` });
    else if (m > 0 && v <= m / 3 && v >= 0) flags.push({ level: "warn", code: "low", text: `${num(v)} is much lower than usual for this indicator (typically ${num(m)}).` });
  }
  const target = Number(ind.target);
  if (target > 0) {
    if (ind.aggregation === "sum" || !ind.aggregation) {
      if (v > target) flags.push({ level: "warn", code: "over-target", text: `This single value is already above the whole-project target (${num(target)}).` });
      else {
        const before = history.filter((h) => h.id !== row.id && h.indicator_id === ind.id).reduce((s, h) => s + Number(h.value || 0), 0);
        if (before + v > target * 1.25) flags.push({ level: "warn", code: "over-target", text: `With this value the running total would be ${num(before + v)}, ${Math.round(((before + v) / target) * 100)}% of the target (${num(target)}).` });
      }
    } else if (v > target * 1.5) {
      flags.push({ level: "warn", code: "over-target", text: `${num(v)} is more than one and a half times the target (${num(target)}).` });
    }
  }
  return flags;
}

// Possible duplicates for rows waiting for review: { rowId: [{ duplicate_of, duplicate_status, duplicate_at }] }.
// If the database step has not been run, nothing is reported.
async function duplicates(fn, ids) {
  if (!ids.length) return {};
  const { data, error } = await supabase.rpc(fn, { p_ids: ids });
  if (error) return {};
  const out = {};
  (data || []).forEach((d) => { (out[d.id] ||= []).push(d); });
  return out;
}
export const findValueDuplicates = (ids) => duplicates("duplicate_values", ids);
export const findSubmissionDuplicates = (ids) => duplicates("duplicate_submissions", ids);

// Before saving a value typed in by hand: is there already one with the same indicator, period and number?
export async function entryDuplicate({ indicator_id, period, value, excludeId }) {
  let q = supabase.from("indicator_values").select("id, status").eq("indicator_id", indicator_id).eq("period", period).eq("value", value)
    .is("source_submission_id", null).in("status", ["submitted", "approved"]).limit(1);
  if (excludeId) q = q.neq("id", excludeId);
  const { data } = await q;
  return data?.[0] || null;
}

export const dupText = (list = []) => list.length
  ? `Looks the same as ${list.length === 1 ? "another" : `${list.length} other`} ${list.length === 1 ? "entry" : "entries"} (${[...new Set(list.map((d) => (d.duplicate_status === "approved" ? "already approved" : "also waiting")))].join(", ")}).`
  : "";
