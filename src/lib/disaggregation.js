// Disaggregation helpers: which breakdowns an indicator uses, checking and cleaning entered numbers, and roll-ups.
// An indicator's config is a list of dimensions: [{ key, label, options: [..] }]. A value's breakdown is
// { [dimensionKey]: { [option]: number } }, and every dimension must add up to the value (the database checks this too).
// A dimension can also be a GRID made from two others (sex by age group): { key, label, cross: [keyA, keyB], options: ["Female | 18-24", ...] }.
// Its numbers are stored like any other dimension, one number per cell, so the database check and every roll-up work unchanged.

export const PRESETS = [
  { key: "sex", label: "Sex", options: ["Female", "Male", "Other"] },
  { key: "age", label: "Age group", options: ["0-17", "18-24", "25-34", "35-49", "50+"] },
  { key: "disability", label: "Disability", options: ["With disability", "Without disability"] },
  { key: "location", label: "Location", options: [] }, // each project lists its own sub-counties, wards or sites
];

export const slug = (s) => String(s).toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
export const splitOptions = (text) => [...new Set(String(text || "").split(",").map((x) => x.trim()).filter(Boolean))];
export const dimSum = (group) => Object.values(group || {}).reduce((s, x) => s + (Number(x) || 0), 0);

// Keep only numbers that were typed; drop empty groups and empty dimensions.
export function cleanBreakdown(config, breakdown) {
  const out = {};
  for (const d of config) {
    const g = {};
    for (const o of d.options) {
      const raw = breakdown?.[d.key]?.[o];
      if (raw !== "" && raw != null && !Number.isNaN(Number(raw))) g[o] = Number(raw);
    }
    if (Object.keys(g).length) out[d.key] = g;
  }
  return Object.keys(out).length ? out : null;
}

// Plain-sentence problems, or an empty list when the breakdown is fine (or empty).
export function breakdownProblems(config, breakdown, value) {
  const b = cleanBreakdown(config, breakdown);
  if (!b) return [];
  const problems = [];
  for (const d of config) {
    const g = b[d.key];
    if (!g) continue;
    if (Object.values(g).some((x) => x < 0)) problems.push(`${d.label}: numbers cannot be negative.`);
    const total = dimSum(g);
    if (total !== Number(value)) problems.push(`${d.label} adds up to ${total}, but the value is ${Number(value)}.`);
  }
  return problems;
}

// Roll approved values up into one breakdown per dimension, following the indicator's "counts as" rule.
// Running total adds every value's breakdown; latest uses the latest value; average has no meaningful roll-up.
export function rollup(ind, values) {
  const vs = values.filter((v) => v.indicator_id === ind.id && v.status === "approved");
  const withB = vs.filter((v) => v.breakdown);
  const config = ind.disagg_config || [];
  if (ind.aggregation === "average") return { supported: false, dims: {}, counted: 0, total: vs.length };
  const used = ind.aggregation === "latest"
    ? [...withB].sort((a, b) => String(a.period).localeCompare(String(b.period))).slice(-1)
    : withB;
  const dims = {};
  for (const d of config) {
    const g = {};
    for (const v of used) for (const [o, n] of Object.entries(v.breakdown?.[d.key] || {})) g[o] = (g[o] || 0) + Number(n);
    if (Object.keys(g).length) dims[d.key] = g;
  }
  return { supported: true, dims, counted: withB.length, total: vs.length };
}

export const describeBreakdown = (config, breakdown) =>
  config.filter((d) => breakdown?.[d.key]).map((d) => ({ label: d.label, parts: Object.entries(breakdown[d.key]) }));

// ---- Grids (cross-tabs such as sex by age group) ----------------------------------------------------------------------
export const SEP = " | ";
export const isCross = (d) => Array.isArray(d?.cross) && d.cross.length === 2;
export const crossKey = (a, b) => `${a.key}_x_${b.key}`;
export const crossLabel = (a, b) => `${a.label} by ${b.label.toLowerCase()}`;
export const crossOptions = (a, b) => a.options.flatMap((x) => b.options.map((y) => `${x}${SEP}${y}`));

// The two lists a grid is made from, or null when one of them is gone.
export function gridOf(config, d) {
  if (!isCross(d)) return null;
  const a = config.find((x) => x.key === d.cross[0] && !isCross(x));
  const b = config.find((x) => x.key === d.cross[1] && !isCross(x));
  return a && b ? { a, b } : null;
}

// Keep each grid's cells in step with the lists it is made from; drop a grid whose list was removed.
export function syncCross(config) {
  return config.flatMap((d) => {
    if (!isCross(d)) return [d];
    const src = gridOf(config, d);
    return src ? [{ ...d, label: crossLabel(src.a, src.b), options: crossOptions(src.a, src.b) }] : [];
  });
}

const typed = (x) => x !== "" && x != null && !Number.isNaN(Number(x));
export const touched = (group) => Object.values(group || {}).some(typed);

// When a grid is filled in, the plain lists it is made from follow from it, so nobody types the same numbers twice.
export function withMarginals(config, breakdown) {
  const out = { ...(breakdown || {}) };
  for (const d of config.filter(isCross)) {
    const g = breakdown?.[d.key];
    if (!touched(g)) continue;
    d.cross.forEach((k, idx) => {
      const m = {};
      for (const [cell, n] of Object.entries(g)) {
        if (!typed(n)) continue;
        const part = cell.split(SEP)[idx];
        m[part] = (m[part] || 0) + Number(n);
      }
      out[k] = m;
    });
  }
  return out;
}

// The groups of one dimension that have a number: the listed groups first, then any extra such as "Not stated".
export const groupKeys = (d, g) => [...d.options.filter((o) => g?.[o] != null), ...Object.keys(g || {}).filter((k) => !d.options.includes(k))];

// A grid as rows and columns with totals. Returns null when the grid cannot be drawn.
export function gridTable(config, d, g) {
  const src = gridOf(config, d);
  if (!src || !g) return null;
  const rows = [...src.a.options], cols = [...src.b.options];
  for (const k of Object.keys(g)) {
    const [r, c] = k.split(SEP);
    if (!rows.includes(r)) rows.push(r);
    if (c != null && !cols.includes(c)) cols.push(c);
  }
  const cell = (r, c) => Number(g[`${r}${SEP}${c}`] || 0);
  const body = rows.map((r) => { const cells = cols.map((c) => cell(r, c)); return { label: r, cells, total: cells.reduce((s, x) => s + x, 0) }; });
  const colTotals = cols.map((c) => rows.reduce((s, r) => s + cell(r, c), 0));
  return { corner: `${src.a.label} / ${src.b.label}`, cols, rows: body, colTotals, total: colTotals.reduce((s, x) => s + x, 0) };
}

// ---- Breakdown from a form submission (the same rules as submission_breakdown() in schema_v37.sql) ---------------------
// form.breakdown_map: { [dimensionKey]: { field } | { fields: [a, b] } | { numbers: { [group]: questionId } } }
//   field / fields: the value question is a repeating group and each entry is one person; the named questions inside it say which group.
//   numbers: the value question is a number and one number question per group gives that group's count.
export const NOT_STATED = "Not stated";
export const NOT_LISTED = "Not in list";
const matchOption = (txt, options) => {
  const t = String(txt ?? "").trim().toLowerCase();
  if (!t) return NOT_STATED;
  return options.find((o) => String(o).trim().toLowerCase() === t) ?? NOT_LISTED;
};

export function breakdownFromAnswers(form, ind, answers) {
  const map = form?.breakdown_map || {};
  const config = ind?.disagg_config || [];
  const fid = form?.value_field_id;
  const skipped = [];
  if (!fid || !config.length || !Object.keys(map).length) return { breakdown: null, skipped };
  const raw = answers?.[fid];
  const value = Array.isArray(raw) ? raw.length : raw === "" || raw == null ? NaN : Number(raw);
  if (Number.isNaN(value)) return { breakdown: null, skipped };
  const rows = Array.isArray(raw) ? raw : null;
  const out = {};
  for (const d of config) {
    const m = map[d.key];
    if (!m || typeof m !== "object") continue;
    const g = {};
    let usable = true;
    if (m.numbers) {
      let total = 0;
      for (const o of d.options) {
        const q = m.numbers[o];
        if (!q) continue;
        const v = answers?.[q];
        if (v === "" || v == null) continue;
        const n = Number(v);
        if (Number.isNaN(n) || n < 0) { usable = false; break; }
        if (n > 0) { g[o] = n; total += n; }
      }
      if (total > value) usable = false;
      if (usable && value - total > 0) g[NOT_STATED] = value - total;
    } else if (m.field && rows) {
      for (const r of rows) { const l = matchOption(r?.[m.field], d.options); g[l] = (g[l] || 0) + 1; }
    } else if (m.fields && rows) {
      const src = gridOf(config, d);
      if (!src) continue;
      for (const r of rows) { const l = `${matchOption(r?.[m.fields[0]], src.a.options)}${SEP}${matchOption(r?.[m.fields[1]], src.b.options)}`; g[l] = (g[l] || 0) + 1; }
    } else continue;
    if (!usable) { skipped.push(d.label); continue; }
    if (Object.keys(g).length && dimSum(g) === value) out[d.key] = g;
    else if (Object.keys(g).length) skipped.push(d.label);
  }
  // A filled grid also gives the plain lists it is made from.
  for (const d of config.filter(isCross)) {
    if (!out[d.key]) continue;
    d.cross.forEach((k, idx) => {
      if (out[k]) return;
      const mg = {};
      for (const [cell, n] of Object.entries(out[d.key])) { const part = cell.split(SEP)[idx]; mg[part] = (mg[part] || 0) + n; }
      out[k] = mg;
    });
  }
  return { breakdown: Object.keys(out).length ? out : null, skipped };
}
