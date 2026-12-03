// Reading and writing framework spreadsheets, and comparing two versions of a framework.
// Files are read in the browser; only the result is sent to the database.
let XLSX; // loaded on demand so the spreadsheet library is not part of the main download
const loadXlsx = async () => (XLSX ||= await import("xlsx"));

export const LEVELS = ["impact", "outcome", "output", "activity", "input"];
export const LEVEL_LABEL = { impact: "Impact", outcome: "Outcome", output: "Output", activity: "Activity", input: "Input" };

const flat = (v) => (v == null ? "" : String(v).replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim());
const txt = (v) => (v == null ? "" : String(v).replace(/\u00a0/g, " ").replace(/[ \t]+\n/g, "\n").trim());
const numOrNull = (v) => {
  if (v == null || v === "") return null;
  const n = Number(String(v).replace(/,/g, "").replace(/%$/, ""));
  return isFinite(n) ? n : null;
};

const LEVEL_WORDS = [
  [/^(goal|impact|overall objective|overall goal|vision)\b/i, "impact"],
  [/^(outcome|purpose|specific objective|intermediate outcome)s?\b/i, "outcome"],
  [/^(output|result|deliverable)s?\b/i, "output"],
  [/^(activity|activities|action)s?\b/i, "activity"],
  [/^(input|resource)s?\b/i, "input"],
];
const toLevel = (s) => LEVEL_WORDS.find(([re]) => re.test(flat(s)))?.[1] || "";

// Column headings we recognise (donors word them differently). First match wins.
const COLS = {
  level: /^(level|type|result level|hierarchy)$/i,
  code: /^(ref(erence)?|item code|result code|no\.?|#|code)$/i,
  statement: /^(statement|narrative( summary)?|result|description|objective|summary|title)$/i,
  parent: /^(parent( code| ref)?|belongs to|under)$/i,
  indCode: /^(indicator (code|ref(erence)?|id)|ind\.? code)$/i,
  indicator: /^(indicators?|indicator (name|text|definition)|objectively verifiable indicators?|ovi)$/i,
  unit: /^(unit( of measure)?|uom)$/i,
  baseline: /^baseline$/i,
  target: /^(target|end(-| )?line|final target)$/i,
  mov: /^(means of verification|mov|source of verification|sources? of verification|verification)$/i,
  assumptions: /^(assumptions?( and risks)?|risks and assumptions|key assumptions?)$/i,
};

function findHeader(rows) {
  for (let r = 0; r < Math.min(rows.length, 40); r++) {
    const map = {};
    (rows[r] || []).forEach((cell, c) => {
      const h = flat(cell);
      if (!h) return;
      for (const [key, re] of Object.entries(COLS)) if (map[key] === undefined && re.test(h)) { map[key] = c; break; }
    });
    // a usable header names the level, a statement, and at least one of the logframe columns
    if (map.level !== undefined && map.statement !== undefined && (map.mov !== undefined || map.assumptions !== undefined || map.indicator !== undefined)) return { row: r, map };
  }
  return null;
}

// Reads a donor logframe / results framework laid out one item per row.
// `library` is the donor's indicator list ({code, is_core}); `donor` holds its rules.
export async function readFrameworkWorkbook(file, { donor = null, library = [] } = {}) {
  await loadXlsx();
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  let found = null, sheetName = "";
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: null, blankrows: true, raw: true });
    const h = findHeader(rows);
    if (h) { found = { rows, ...h }; sheetName = name.trim(); break; }
  }
  const checks = [];
  const add = (level, text) => checks.push({ level, text });
  if (!found) return { nodes: [], checks: [{ level: "warn", text: "No sheet has the columns we look for. A framework sheet needs at least Level and Statement columns, plus Indicator, Means of verification or Assumptions. Download the blank template to see the layout." }], sheet: "" };

  const { rows, row: head, map } = found;
  const cell = (r, key) => (map[key] === undefined ? "" : r[map[key]]);
  const nodes = [];
  const lastAt = {};            // most recent node for each level, to work out parents
  const byCode = new Map();
  let current = null, blanks = 0;

  for (let i = head + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const level = toLevel(cell(r, "level"));
    const statement = txt(cell(r, "statement"));
    const indicatorText = txt(cell(r, "indicator"));
    const indCode = flat(cell(r, "indCode"));
    if (!level && !statement && !indicatorText && !indCode) { if (nodes.length && ++blanks >= 5) break; continue; }
    blanks = 0;

    if (level) {
      const depth = LEVELS.indexOf(level);
      let parentKey = null;
      const parentCode = flat(cell(r, "parent"));
      if (parentCode && byCode.has(parentCode)) parentKey = byCode.get(parentCode).key;
      else if (depth > 0) parentKey = lastAt[LEVELS[depth - 1]]?.key ?? null;
      const node = {
        key: String(nodes.length + 1), parent: parentKey, level,
        code: flat(cell(r, "code")), title: statement || "(no statement)",
        assumptions: txt(cell(r, "assumptions")), means_of_verification: txt(cell(r, "mov")), indicators: [], row: i + 1,
      };
      if (!node.code) node.code = level === "impact" ? "IM" + (nodes.filter((x) => x.level === "impact").length + 1) : level === "outcome" ? "OC" + (nodes.filter((x) => x.level === "outcome").length + 1) : "";
      nodes.push(node); current = node; lastAt[level] = node;
      LEVELS.slice(depth + 1).forEach((l) => delete lastAt[l]);
      if (node.code) { if (byCode.has(node.code)) add("warn", `Row ${i + 1}: the code ${node.code} is used more than once.`); byCode.set(node.code, node); }
      if (depth > 0 && !parentKey) add("warn", `Row ${i + 1}: the ${level} "${node.title.slice(0, 40)}" has no ${LEVELS[depth - 1]} above it, so it will sit at the top.`);
    }
    if (current && (indicatorText || indCode)) {
      current.indicators.push({
        code: indCode, name: indicatorText || indCode, unit: flat(cell(r, "unit")),
        baseline: numOrNull(cell(r, "baseline")), target: numOrNull(cell(r, "target")),
        means_of_verification: level ? "" : txt(cell(r, "mov")),
      });
    }
  }
  // nodes with no parent but deeper than impact: attach to nothing, but the database needs impact-only roots
  nodes.forEach((n) => { if (n.level !== "impact" && !n.parent) { n.level = "impact"; n.code ||= "IM?"; } });

  const count = (l) => nodes.filter((n) => n.level === l).length;
  const indTotal = nodes.reduce((s, n) => s + n.indicators.length, 0);
  if (!nodes.length) add("warn", "The sheet has the right columns but no framework rows underneath them.");
  else add("ok", `Read "${sheetName}": ${count("impact")} impact, ${count("outcome")} outcomes, ${count("output")} outputs, ${count("activity")} activities and ${indTotal} indicators.`);

  const noMov = nodes.filter((n) => n.level !== "activity" && !n.means_of_verification && !n.indicators.some((x) => x.means_of_verification)).length;
  const noAss = nodes.filter((n) => n.level !== "impact" && !n.assumptions).length;
  if (noMov) add("warn", `${noMov} item(s) have no means of verification. You can add them after importing.`);
  if (noAss) add("warn", `${noAss} item(s) have no assumptions. You can add them after importing.`);
  const unlinked = nodes.filter((n) => (n.level === "outcome" || n.level === "output") && !n.indicators.length).length;
  if (unlinked) add("warn", `${unlinked} outcome/output item(s) have no indicator.`);

  if (donor) {
    const lib = new Map(library.map((x) => [x.code, x]));
    const inds = nodes.flatMap((n) => n.indicators);
    const unknown = inds.filter((x) => x.code && !lib.has(x.code) && !(donor.own_code_prefix && x.code.startsWith(donor.own_code_prefix)));
    const free = inds.filter((x) => !x.code);
    if (unknown.length) add("warn", `Indicator codes not in ${donor.name}'s library: ${[...new Set(unknown.map((x) => x.code))].join(", ")}.`);
    if (donor.library_only && free.length) add("warn", `${free.length} indicator(s) have no code. ${donor.name} only accepts indicators from its library.`);
    const core = inds.filter((x) => lib.get(x.code)?.is_core).length;
    if (donor.min_core && core < donor.min_core) add("warn", `${donor.name} asks for at least ${donor.min_core} core indicators; the file has ${core}.`);
    if (donor.min_indicators && inds.length < donor.min_indicators) add("warn", `${donor.name} asks for at least ${donor.min_indicators} indicators; the file has ${inds.length}.`);
    if (donor.max_indicators && inds.length > donor.max_indicators) add("warn", `${donor.name} allows at most ${donor.max_indicators} indicators; the file has ${inds.length}.`);
  }
  return { nodes, checks, sheet: sheetName };
}

// Turn the live tree into the same shape, so a project's framework can be saved as a template
export function structureFromTree(nodes, indicators) {
  const key = new Map(nodes.map((n, i) => [n.id, String(i + 1)]));
  const order = [];
  const walk = (parent) => nodes.filter((n) => (n.parent_id || null) === parent).sort((a, b) => String(a.code).localeCompare(String(b.code), undefined, { numeric: true }))
    .forEach((n) => { order.push(n); walk(n.id); });
  walk(null);
  return {
    nodes: order.map((n) => ({
      key: key.get(n.id), parent: n.parent_id ? key.get(n.parent_id) : null, level: n.level, code: n.code, title: n.title,
      assumptions: n.assumptions || "", means_of_verification: n.means_of_verification || "",
      indicators: indicators.filter((i) => i.framework_node_id === n.id).map((i) => ({
        code: i.code || "", name: i.name, unit: i.unit || "", target: null, baseline: null, means_of_verification: i.means_of_verification || "",
      })),
    })),
  };
}

const HEADERS = ["Level", "Code", "Statement", "Indicator code", "Indicator", "Unit", "Baseline", "Target", "Means of verification", "Assumptions"];

export async function downloadBlankTemplate() {
  await loadXlsx();
  const rows = [
    HEADERS,
    ["Goal", "G1", "Example: Improved health outcomes for adolescents", "", "", "", "", "", "", ""],
    ["Outcome", "OC1", "Example: Duty bearers fund adolescent health services", "PL2.1e", "Budget allocation increased", "KES", 0, 10, "County budget documents", "Budget cycle is not disrupted"],
    ["Output", "1.1", "Example: Budget analysis shared with county assembly", "", "Number of briefs shared", "briefs", 0, 4, "Distribution list, delivery receipts", "Assembly committee agrees to meet"],
    ["Activity", "1.1.1", "Example: Analyse the county health budget", "", "", "", "", "", "", ""],
    ["", "", "", "", "A second indicator for the same item goes on its own row, with Level left blank", "", "", "", "", ""],
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!cols"] = [10, 8, 46, 14, 40, 10, 9, 9, 36, 36].map((wch) => ({ wch }));
  const help = XLSX.utils.aoa_to_sheet([
    ["How to fill this in"],
    ["One framework item per row. Level is Goal, Outcome, Output or Activity. Each item sits under the nearest item above it one level up, or name its parent's code in a Parent column."],
    ["Indicator rows: put the indicator on the same row as its item, or on the following rows with Level left blank."],
    ["Use the donor's indicator code where the donor supplies a library. Leave the code empty for indicators of your own (not allowed by every donor)."],
    ["Delete the example rows before importing."],
  ]);
  help["!cols"] = [{ wch: 120 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Framework");
  XLSX.utils.book_append_sheet(wb, help, "Help");
  XLSX.writeFile(wb, "framework-template.xlsx");
}

// Download the framework as a classic logframe: narrative, indicators, means of verification, assumptions
export async function downloadLogframe({ project, nodes, indicators, versionLabel }) {
  await loadXlsx();
  const kids = (p) => nodes.filter((n) => (n.parent_id || null) === p).sort((a, b) => String(a.code).localeCompare(String(b.code), undefined, { numeric: true }));
  const rows = [[`${project.code}: ${project.name}`], [versionLabel || ""], [], HEADERS];
  const walk = (parent) => kids(parent).forEach((n) => {
    const inds = indicators.filter((i) => i.framework_node_id === n.id);
    const first = inds[0];
    rows.push([LEVEL_LABEL[n.level], n.code, n.title, first?.code || "", first?.name || "", first?.unit || "", first?.baseline ?? "", first?.target ?? "", n.means_of_verification || first?.means_of_verification || "", n.assumptions || ""]);
    inds.slice(1).forEach((i) => rows.push(["", "", "", i.code || "", i.name, i.unit || "", i.baseline ?? "", i.target ?? "", i.means_of_verification || "", ""]));
    walk(n.id);
  });
  walk(null);
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!cols"] = [10, 8, 46, 14, 40, 10, 9, 9, 36, 36].map((wch) => ({ wch }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Logframe");
  XLSX.writeFile(wb, `${project.code}-logframe.xlsx`);
}

export const SHEET_FIELDS = [
  ["definition", "Definition", "What exactly is counted or measured, including any key terms."],
  ["rationale", "Rationale", "Why this indicator, and what it tells us."],
  ["numerator", "Numerator", "For ratios and percentages: what is counted on top."],
  ["denominator", "Denominator", "For ratios and percentages: the total it is measured against."],
  ["calculation", "How it is calculated", "The counting rule or formula."],
  ["unit_of_measure", "Unit of measure", "For example people, organisations, percent."],
  ["data_source", "Data source", "Where the data comes from."],
  ["collection_method", "Collection method", "Survey, register, review of documents, interviews."],
  ["collected_by", "Collected by", "Role or person responsible."],
  ["reporting_frequency", "Reporting frequency", "How often it is reported."],
  ["disaggregation", "Disaggregation", "For example sex, age group, location."],
  ["baseline_note", "Baseline", "How and when the baseline was set."],
  ["target_note", "Target", "How the target was set."],
  ["quality_notes", "Data quality and limitations", "Known weaknesses and the checks that guard against them."],
  ["interpretation", "How to read the result", "Whether higher is better, and what counts as a meaningful change."],
];

export async function downloadReferenceSheets({ project, indicators, sheets }) {
  await loadXlsx();
  const wb = XLSX.utils.book_new();
  const head = ["Code", "Indicator", "Unit", "Baseline", "Target", ...SHEET_FIELDS.map(([, l]) => l), "Means of verification", "Assumptions"];
  const rows = [head, ...indicators.map((i) => {
    const s = sheets[i.id] || {};
    return [i.code || "", i.name, i.unit || "", i.baseline ?? "", i.target ?? "", ...SHEET_FIELDS.map(([k]) => s[k] || ""), i.means_of_verification || "", i.assumptions || ""];
  })];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!cols"] = head.map((h, k) => ({ wch: k < 5 ? (k === 1 ? 40 : 12) : 32 }));
  XLSX.utils.book_append_sheet(wb, ws, "Indicator reference sheets");
  XLSX.writeFile(wb, `${project.code}-indicator-reference-sheets.xlsx`);
}

// ---- Comparing two versions ---------------------------------------------------------------
const NODE_FIELDS = [["code", "Code"], ["title", "Statement"], ["assumptions", "Assumptions"], ["means_of_verification", "Means of verification"]];
const IND_FIELDS = [["code", "Code"], ["name", "Indicator"], ["unit", "Unit"], ["baseline", "Baseline"], ["target", "Target"], ["frequency", "Frequency"], ["aggregation", "Counts as"],
  ["data_source", "Data source"], ["disaggregation", "Disaggregation"], ["means_of_verification", "Means of verification"], ["assumptions", "Assumptions"], ["definition", "Definition"], ["calculation", "Calculation"], ["framework_node_id", "Linked item"]];
const same = (a, b) => (a ?? "") === (b ?? "") || (a != null && b != null && Number(a) === Number(b) && a !== "" && b !== "");

// Returns a list of { kind, type: added | removed | changed, label, fields: [{ label, from, to }] }
export function diffSnapshots(before, after) {
  const out = [];
  const nodeName = (snap, id) => { const n = (snap?.nodes || []).find((x) => x.id === id); return n ? `${n.code || ""} ${n.title}`.trim() : "not linked"; };
  const run = (kind, listA, listB, fields, label) => {
    const a = new Map((listA || []).map((x) => [x.id, x])), b = new Map((listB || []).map((x) => [x.id, x]));
    for (const [id, x] of b) if (!a.has(id)) out.push({ kind, type: "added", label: label(x), fields: [] });
    for (const [id, x] of a) if (!b.has(id)) out.push({ kind, type: "removed", label: label(x), fields: [] });
    for (const [id, y] of b) {
      const x = a.get(id); if (!x) continue;
      const changed = fields.filter(([k]) => !same(x[k], y[k])).map(([k, l]) => ({
        label: l,
        from: k === "framework_node_id" ? nodeName(before, x[k]) : x[k] ?? "",
        to: k === "framework_node_id" ? nodeName(after, y[k]) : y[k] ?? "",
      }));
      if (changed.length) out.push({ kind, type: "changed", label: label(y), fields: changed });
    }
  };
  run("item", before?.nodes, after?.nodes, NODE_FIELDS, (n) => `${LEVEL_LABEL[n.level] || "Item"} ${n.code || ""} ${n.title}`.replace(/\s+/g, " ").trim());
  run("indicator", before?.indicators, after?.indicators, IND_FIELDS, (i) => `Indicator ${i.code ? i.code + ": " : ""}${i.name}`);
  return out;
}

// ---- Indicator matrix: one row per indicator, a linked result, a baseline and a milestone per period ----
// Columns: Indicator code | Indicator definition | Type | Linked result | Baseline | P1 (6m) | P2 (12m) ...
const MATRIX = {
  code: /^indicator code$/i, definition: /^indicator( definition| name)?$/i, type: /^type$/i,
  linked: /^linked (result|outcome|item)/i, baseline: /^baseline/i,
};
const placeholder = (s) => !s || /^(n\/?a|please insert.*|-)$/i.test(s.trim());

export async function readIndicatorMatrix(file, { donor = null, library = [] } = {}) {
  await loadXlsx();
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: null, blankrows: true, raw: true });
    for (let r = 0; r < Math.min(rows.length, 40); r++) {
      const map = {}, periods = [];
      (rows[r] || []).forEach((c, i) => {
        const h = flat(c);
        for (const [k, re] of Object.entries(MATRIX)) if (map[k] === undefined && re.test(h)) map[k] = i;
        const m = h.match(/^p(?:eriod)?\s*(\d+)\b/i);
        if (m) periods.push({ period: Number(m[1]), col: i });
      });
      if (map.code === undefined || map.definition === undefined) continue;
      const items = [];
      let blanks = 0;
      for (let i = r + 1; i < rows.length; i++) {
        const row = rows[i] || [];
        const code = flat(row[map.code]);
        if (!code) { if (items.length && ++blanks >= 3) break; continue; }
        blanks = 0;
        items.push({
          code, definition: txt(row[map.definition]), type: map.type === undefined ? "" : flat(row[map.type]),
          linked: map.linked === undefined ? "" : flat(row[map.linked]), baseline: map.baseline === undefined ? "" : txt(row[map.baseline]),
          milestones: periods.map(({ period, col }) => ({ period, milestone: txt(row[col]) })).filter((x) => !placeholder(x.milestone)),
        });
      }
      const checks = [];
      const add = (level, text) => checks.push({ level, text });
      if (!items.length) return { items, checks: [{ level: "warn", text: "The header row was found but there are no indicator rows under it." }], sheet: name.trim(), periods: periods.length };
      add("ok", `Read "${name.trim()}": ${items.length} indicators, ${items.reduce((s, x) => s + x.milestones.length, 0)} milestones across ${periods.length} periods.`);
      const lib = new Map(library.map((x) => [x.code, x]));
      if (donor) {
        const unknown = items.filter((x) => !lib.has(x.code) && !(donor.own_code_prefix && x.code.startsWith(donor.own_code_prefix)));
        if (unknown.length) add("warn", `Codes not in ${donor.name}'s library: ${unknown.map((x) => x.code).join(", ")}.`);
        const core = items.filter((x) => lib.get(x.code)?.is_core).length;
        if (donor.min_core && core < donor.min_core) add("warn", `${donor.name} asks for at least ${donor.min_core} core indicators; the file has ${core}.`);
        if (donor.min_indicators && items.length < donor.min_indicators) add("warn", `${donor.name} asks for at least ${donor.min_indicators} indicators; the file has ${items.length}.`);
        if (donor.max_indicators && items.length > donor.max_indicators) add("warn", `${donor.name} allows at most ${donor.max_indicators} indicators; the file has ${items.length}.`);
        const mismatch = items.filter((x) => /^core/i.test(x.type) !== !!lib.get(x.code)?.is_core && lib.has(x.code));
        if (mismatch.length) add("warn", `Type differs from the library for: ${mismatch.map((x) => x.code).join(", ")}.`);
      }
      const dup = items.filter((x, i) => items.findIndex((y) => y.code === x.code) !== i);
      if (dup.length) add("warn", `Repeated indicator codes: ${[...new Set(dup.map((x) => x.code))].join(", ")}. Only the last of each is kept.`);
      const noLink = items.filter((x) => !x.linked);
      if (noLink.length) add("warn", `${noLink.length} indicator(s) have no linked result, so they will be left unlinked.`);
      const noMs = items.filter((x) => !x.milestones.length);
      if (noMs.length) add("warn", `No milestones for: ${noMs.map((x) => x.code).join(", ")}.`);
      return { items, checks, sheet: name.trim(), periods: periods.length };
    }
  }
  return { items: [], checks: [{ level: "warn", text: "No sheet has an Indicator code and Indicator definition column. Check the header row." }], sheet: "", periods: 0 };
}

// "Outcome 1" -> the matching framework node. Tries the code (OC1, 1), then the nth item of that level.
export function resolveLinkedResult(text, nodes) {
  const m = flat(text).match(/^(goal|impact|outcome|output|activity|input)\s*([\d.]*)/i);
  if (!m) return null;
  const level = toLevel(m[1]);
  const num = m[2].replace(/\.$/, "");
  const ofLevel = nodes.filter((n) => n.level === level).sort((a, b) => String(a.code).localeCompare(String(b.code), undefined, { numeric: true }));
  if (!num) return ofLevel[0] || null;
  const norm = (c) => String(c || "").replace(/^(oc|op|o|g|a)\s*/i, "").trim();
  return ofLevel.find((n) => norm(n.code) === num) || (!num.includes(".") ? ofLevel[Number(num) - 1] : null) || null;
}

// For a project with no framework: placeholder impact, outcomes and outputs so every linked result has somewhere to go.
export function stubStructure(items) {
  const wanted = [...new Set(items.map((x) => flat(x.linked)).filter(Boolean))];
  const nodes = [{ key: "g", parent: null, level: "impact", code: "IM1", title: "Impact (statement to be completed)", indicators: [] }];
  const outcomes = new Map();
  const outcome = (n) => { if (!outcomes.has(n)) { outcomes.set(n, String(nodes.length + 1)); nodes.push({ key: outcomes.get(n), parent: "g", level: "outcome", code: "OC" + n, title: `Outcome ${n} (statement to be completed)`, indicators: [] }); } return outcomes.get(n); };
  wanted.forEach((w) => {
    const m = w.match(/^(outcome|output)\s*([\d.]*)/i);
    if (!m) return;
    if (/outcome/i.test(m[1])) outcome(m[2] || "1");
    else { const o = outcome((m[2] || "1").split(".")[0]); nodes.push({ key: String(nodes.length + 1), parent: o, level: "output", code: m[2] || "1", title: `Output ${m[2]} (statement to be completed)`, indicators: [] }); }
  });
  return { nodes };
}
