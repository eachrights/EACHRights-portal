// Reads a donor planning workbook (AmplifyChange "Project Planning Worksheet" layout) in the browser.
// Nothing is uploaded: the file is parsed here and only the result is sent to the database.
let XLSX; // loaded on demand so the spreadsheet library is not part of the main download

export const SECTION_LABELS = {
  activity: "Project activities",
  me: "Monitoring and evaluation",
  os: "Organisational strengthening",
};
export const BUDGET_SECTIONS = {
  project_activities: "Project activities",
  staff_costs: "Staff costs",
  monitoring: "Monitoring and evaluation",
  org_strengthening: "Organisational strengthening",
  indirect: "Indirect costs",
};

const txt = (v) => (v == null ? "" : String(v).replace(/\u00a0/g, " ").replace(/\s+\n/g, "\n").trim());
const flat = (v) => txt(v).replace(/\s+/g, " ");
const num = (v) => (typeof v === "number" && isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && isFinite(Number(v.replace(/,/g, ""))) ? Number(v.replace(/,/g, "")) : 0);
const placeholder = (s) => !s || /^please insert/i.test(s) || /^n\/?a$/i.test(s.trim());

function grid(ws) {
  return XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, blankrows: true, raw: true });
}
function sheetBy(wb, test) {
  const name = wb.SheetNames.find((n) => test(n.trim()));
  return name ? grid(wb.Sheets[name]) : null;
}

function parseGrant(rows) {
  const out = { reference: "", title: "", organisation: "" };
  if (!rows) return out;
  for (const r of rows) {
    const label = flat(r[1]).toLowerCase();
    if (label === "grant reference") out.reference = flat(r[2]).replace(/^ref:\s*/i, "");
    if (label === "project title") out.title = flat(r[2]);
    if (label === "organisation name") out.organisation = flat(r[2]);
  }
  return out;
}

function parseWorkplan(rows) {
  if (!rows) return { items: [], periods: 0 };
  const head = rows.findIndex((r) => /^period\s*1\b/i.test(flat(r[5])));
  if (head < 0) return { items: [], periods: 0 };
  const periodCols = [];
  rows[head].forEach((v, i) => { if (/^period\s*\d+/i.test(flat(v))) periodCols.push(i); });
  const riskCol = rows[head].findIndex((v) => /risks/i.test(flat(v)));
  const mitCol = rows[head].findIndex((v) => /mitigation/i.test(flat(v)));

  const items = [];
  let section = "activity", activity = "", blanks = 0;
  for (let i = head + 1; i < rows.length; i++) {
    const r = rows[i];
    const b = txt(r[1]), c = txt(r[2]);
    if (b) {
      if (/^\s*3\)/.test(b)) { section = "me"; activity = SECTION_LABELS.me; }
      else if (/^\s*4\)/.test(b)) { section = "os"; activity = SECTION_LABELS.os; }
      else if (/^\s*1\)/.test(b)) { section = "activity"; }
      else activity = flat(b);
    }
    if (!c) {
      if (items.length && ++blanks >= 3) break;
      continue;
    }
    blanks = 0;
    const m = c.match(/^\s*((?:ME|OS)\s*\d+|\d+(?:\.\d+)*)\s*[:.]\s*([\s\S]*)$/i);
    const periods = [], reallocated = [];
    periodCols.forEach((col, k) => {
      const v = flat(r[col]);
      if (/^x$/i.test(v)) periods.push(k + 1);
      else if (/reallocat/i.test(v)) reallocated.push(k + 1);
    });
    items.push({
      section, activity, ref: m ? m[1].replace(/\s+/g, " ") : "", description: flat(m ? m[2] : c),
      person: flat(r[3]), organisation: flat(r[4]), periods, reallocated,
      risk: riskCol >= 0 ? txt(r[riskCol]) : "", mitigation: mitCol >= 0 ? txt(r[mitCol]) : "", sort: items.length,
    });
  }
  return { items, periods: periodCols.length };
}

const budgetSection = (s) => {
  const t = s.toUpperCase();
  if (t.includes("STAFF")) return "staff_costs";
  if (t.includes("MONITORING")) return "monitoring";
  if (t.includes("ORGANISATIONAL")) return "org_strengthening";
  if (t.includes("INDIRECT")) return "indirect";
  return "project_activities";
};

function parseBudget(rows) {
  if (!rows) return { lines: [], periods: 0, fileTotal: null };
  const head = rows.findIndex((r) => /^budget line/i.test(flat(r[3])));
  if (head < 0) return { lines: [], periods: 0, fileTotal: null };
  const periodCols = [];
  rows[head].forEach((v, i) => { if (/^period\s*\d+/i.test(flat(v))) periodCols.push(i); });
  const totalCol = rows[head].findIndex((v) => /total budget/i.test(flat(v)));
  const notesCol = rows[head].findIndex((v) => /budget notes/i.test(flat(v)));
  let section = budgetSection(flat(rows[head][1]) || "project");
  const lines = [];
  let fileTotal = null;
  for (let i = head + 1; i < rows.length; i++) {
    const r = rows[i];
    const b = flat(r[1]);
    if (/^\d\)/.test(b)) { section = budgetSection(b); continue; }
    if (/^sub-?total$/i.test(b)) continue;
    if (/^total$/i.test(b)) { fileTotal = totalCol >= 0 ? num(r[totalCol]) : null; break; }
    const line = flat(r[3]);
    if (!line) continue;
    const act = flat(r[2]);
    lines.push({
      section, activity: /^n\/?a$/i.test(act) ? "" : act, line, organisation: flat(r[4]), country: flat(r[5]),
      amounts: periodCols.map((col) => Math.round(num(r[col]) * 100) / 100),
      notes: notesCol >= 0 ? txt(r[notesCol]) : "", sort: lines.length,
    });
  }
  return { lines, periods: periodCols.length, fileTotal };
}

function parseMilestones(rows) {
  if (!rows) return { indicators: [], milestones: [] };
  const head = rows.findIndex((r) => /^indicator code/i.test(flat(r[1])));
  if (head < 0) return { indicators: [], milestones: [] };
  const cols = [];
  rows[head].forEach((v, i) => { const m = flat(v).match(/^period\s*(\d+)/i); if (m) cols.push({ period: Number(m[1]), col: i }); });
  const indicators = [], milestones = [];
  let cur = null, pending = {};
  for (let i = head + 1; i < rows.length; i++) {
    const r = rows[i];
    const code = flat(r[1]);
    if (/^[A-Z]{2}\d[\w.]*$/.test(code)) {
      cur = { code, definition: flat(r[2]) };
      indicators.push(cur);
      pending = {};
    }
    if (!cur) continue;
    for (const { period, col } of cols) {
      const v = flat(r[col]);
      const label = v.match(/^milestone\s+[a-z]\s*\((required|optional)\)/i);
      if (label) { pending[period] = label[1].toLowerCase(); continue; }
      if (pending[period] && v) {
        if (!placeholder(v)) {
          const mov = flat(r[col + 1]);
          milestones.push({ code: cur.code, definition: cur.definition, period, slot: pending[period], milestone: v, mov: placeholder(mov) ? "" : mov, sort: milestones.length });
        }
        delete pending[period];
      }
    }
  }
  return { indicators, milestones };
}

export async function readDonorWorkbook(file) {
  XLSX = await import("xlsx");
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const grantRows = sheetBy(wb, (n) => /^grantinformation$/i.test(n));
  const workplan = parseWorkplan(sheetBy(wb, (n) => /^workplan$/i.test(n)));
  const budget = parseBudget(sheetBy(wb, (n) => /budget/i.test(n)));
  const ms = parseMilestones(sheetBy(wb, (n) => /^indicatormilestones$/i.test(n)));
  const everything = [grantRows, sheetBy(wb, (n) => /^intro$/i.test(n))].flat().flat().map(flat).join(" ");
  return {
    sheets: wb.SheetNames.map((n) => n.trim()),
    grant: parseGrant(grantRows),
    donorHint: /amplifychange/i.test(everything) ? "AmplifyChange" : "",
    workplan, budget, indicators: ms.indicators, milestones: ms.milestones,
  };
}

// Compares what was read with the donor's rules and the file's own totals. Never blocks on its own;
// the review screen shows each message so the person can decide.
export function checkImport(parsed, donor, library) {
  const out = [];
  const add = (level, text) => out.push({ level, text });
  const { workplan, budget, indicators, milestones } = parsed;

  if (!workplan.items.length) add("warn", "No workplan activities were found.");
  else add("ok", `${workplan.items.length} workplan sub-activities across ${workplan.periods} reporting periods.`);
  const unscheduled = workplan.items.filter((x) => !x.periods.length && !x.reallocated.length);
  if (unscheduled.length) add("warn", `${unscheduled.length} sub-activities have no period marked (${unscheduled.slice(0, 3).map((x) => x.ref || x.description.slice(0, 25)).join(", ")}${unscheduled.length > 3 ? "…" : ""}).`);

  if (!budget.lines.length) add("warn", "No budget lines were found.");
  else {
    const sum = budget.lines.reduce((s, l) => s + l.amounts.reduce((a, b) => a + b, 0), 0);
    add("ok", `${budget.lines.length} budget lines, adding up to ${sum.toLocaleString("en-GB", { maximumFractionDigits: 2 })}${donor ? " " + donor.currency : ""}.`);
    if (budget.fileTotal != null && Math.abs(sum - budget.fileTotal) > 1)
      add("warn", `The lines add up to ${sum.toLocaleString("en-GB", { maximumFractionDigits: 2 })} but the file's TOTAL row says ${budget.fileTotal.toLocaleString("en-GB", { maximumFractionDigits: 2 })}. Check the budget in the original file.`);
    else if (budget.fileTotal != null) add("ok", "Budget lines match the file's TOTAL row.");
  }

  if (!indicators.length) add("warn", "No indicators with milestones were found.");
  else {
    add("ok", `${indicators.length} indicators with ${milestones.length} milestones.`);
    if (donor) {
      const lib = new Map(library.map((x) => [x.code, x]));
      const core = indicators.filter((x) => lib.get(x.code)?.is_core).length;
      if (donor.min_indicators && indicators.length < donor.min_indicators) add("warn", `${donor.name} asks for at least ${donor.min_indicators} indicators; the file has ${indicators.length}.`);
      if (donor.max_indicators && indicators.length > donor.max_indicators) add("warn", `${donor.name} allows at most ${donor.max_indicators} indicators; the file has ${indicators.length}.`);
      if (donor.min_core && core < donor.min_core) add("warn", `${donor.name} asks for at least ${donor.min_core} core indicators; the file has ${core}.`);
      const unknown = indicators.filter((x) => !lib.has(x.code) && !(donor.own_code_prefix && x.code.startsWith(donor.own_code_prefix)));
      if (unknown.length) add("warn", `Indicator codes not in ${donor.name}'s list: ${unknown.map((x) => x.code).join(", ")}.`);
      if (!out.some((x) => x.level === "warn" && /core|indicators;|allows/.test(x.text))) add("ok", `Indicators follow ${donor.name}'s rules (${core} core).`);
    }
  }
  if (workplan.periods && budget.periods && workplan.periods !== budget.periods) add("warn", `The workplan has ${workplan.periods} periods but the budget has ${budget.periods}.`);
  return out;
}
