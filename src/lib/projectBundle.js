import { supabase } from "../supabaseClient";

// Everything that belongs to one project, in one place: used by "Export" (Excel, for reading),
// "Export backup" (.json, for importing again) and "Import backup".
const PROJECT_FIELDS = ["code", "name", "donor", "grant_number", "summary", "status", "start_date", "end_date", "budget", "currency",
  "country", "region", "sites", "theme", "target_group", "partners", "reporting_frequency", "next_report_due"];

async function rows(q) { const { data, error } = await q; if (error) throw new Error(error.message); return data || []; }

export async function loadProjectBundle(projectId, { includeCosts = false } = {}) {
  const [project] = await rows(supabase.from("projects").select("*").eq("id", projectId));
  if (!project) throw new Error("Project not found.");
  const [nodes, inds, wp, bud, ms, versions, people] = await Promise.all([
    rows(supabase.from("framework_nodes").select("*").eq("project_id", projectId)),
    rows(supabase.from("indicators").select("*").eq("project_id", projectId).order("code")),
    rows(supabase.from("workplan_items").select("*").eq("project_id", projectId).order("sort")),
    rows(supabase.from("budget_lines").select("*").eq("project_id", projectId).order("sort")),
    rows(supabase.from("milestones").select("*").eq("project_id", projectId).order("sort")),
    rows(supabase.from("framework_versions").select("version_no, status, change_summary, submitted_at, decided_at, decision_note").eq("project_id", projectId).order("version_no")),
    rows(supabase.from("profiles").select("id, full_name")),
  ]);
  const ids = inds.map((x) => x.id);
  const [sheets, values] = ids.length
    ? await Promise.all([
        rows(supabase.from("indicator_reference_sheets").select("*").in("indicator_id", ids)),
        rows(supabase.from("indicator_values").select("*").in("indicator_id", ids).order("period")),
      ])
    : [[], []];
  let costs = null;
  if (includeCosts) {
    const [t, e, a] = await Promise.all([
      rows(supabase.from("travel_requests").select("*").eq("project_id", projectId)),
      rows(supabase.from("expense_claims").select("*").eq("project_id", projectId)),
      rows(supabase.from("attendance").select("user_id, clock_in, clock_out, note").eq("project_id", projectId).not("clock_out", "is", null)),
    ]);
    costs = { travel: t, expenses: e, attendance: a };
  }
  const name = (id) => people.find((p) => p.id === id)?.full_name || "";
  return { project, nodes, inds, wp, bud, ms, versions, sheets, values, costs, name };
}

// Importable backup: rows are linked by short keys instead of database ids.
export function toBackup(b) {
  const nodeKey = Object.fromEntries(b.nodes.map((n, i) => [n.id, "n" + i]));
  const indKey = Object.fromEntries(b.inds.map((x, i) => [x.id, "i" + i]));
  // parents first, so the importer can resolve them in one pass
  const depth = (n) => (n.parent_id ? 1 + depth(b.nodes.find((x) => x.id === n.parent_id) || {}) : 0);
  const nodes = [...b.nodes].sort((a, c) => depth(a) - depth(c) || String(a.code).localeCompare(String(c.code)));
  return {
    app: "staff-me-portal", kind: "project-backup", version: 1, exported: new Date().toISOString(),
    project: Object.fromEntries(PROJECT_FIELDS.map((k) => [k, b.project[k] ?? null])),
    nodes: nodes.map((n) => ({ key: nodeKey[n.id], parent: n.parent_id ? nodeKey[n.parent_id] : null, level: n.level, code: n.code, title: n.title,
      description: n.description, assumptions: n.assumptions, means_of_verification: n.means_of_verification })),
    indicators: b.inds.map((x) => ({
      key: indKey[x.id], node: x.framework_node_id ? nodeKey[x.framework_node_id] || null : null,
      code: x.code, name: x.name, unit: x.unit, baseline: x.baseline, target: x.target, frequency: x.frequency, aggregation: x.aggregation,
      data_source: x.data_source, disaggregation: x.disaggregation, means_of_verification: x.means_of_verification, assumptions: x.assumptions,
      sheet: (({ indicator_id, updated_by, updated_at, ...rest }) => rest)(b.sheets.find((s) => s.indicator_id === x.id) || { indicator_id: null }),
      values: b.values.filter((v) => v.indicator_id === x.id && v.status === "approved").map((v) => ({ period: v.period, value: v.value, entered_by: v.entered_by })),
    })).map((x) => (Object.keys(x.sheet).length ? x : { ...x, sheet: null })),
    workplan: b.wp.map(({ id, project_id, ...r }) => r),
    budget: b.bud.map(({ id, project_id, ...r }) => r),
    milestones: b.ms.map((m) => ({ indicator: m.indicator_id ? indKey[m.indicator_id] || null : null, indicator_code: m.indicator_code,
      period: m.period, slot: m.slot, milestone: m.milestone, means_of_verification: m.means_of_verification, sort: m.sort })),
  };
}

function save(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
const fileBase = (p) => p.code.replace(/[^\w-]+/g, "-");

export async function downloadBackup(projectId) {
  const b = await loadProjectBundle(projectId);
  save(new Blob([JSON.stringify(toBackup(b), null, 2)], { type: "application/json" }), `${fileBase(b.project)}-backup.json`);
  return b.project.code;
}

// Excel: one sheet per kind of data, for reading, sharing and filtering.
export async function downloadProjectWorkbook(projectId, { includeCosts = false } = {}) {
  const XLSX = await import("xlsx");
  const b = await loadProjectBundle(projectId, { includeCosts });
  const nodeById = Object.fromEntries(b.nodes.map((n) => [n.id, n]));
  const indById = Object.fromEntries(b.inds.map((x) => [x.id, x]));
  const wb = XLSX.utils.book_new();
  const add = (title, list) => XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(list.length ? list : [{ Note: "Nothing recorded" }]), title);

  add("Project", PROJECT_FIELDS.map((k) => ({ Field: k.replace(/_/g, " "), Value: b.project[k] ?? "" })).concat([{ Field: "manager", Value: b.name(b.project.manager_id) }]));
  add("Framework", [...b.nodes].sort((a, c) => String(a.code).localeCompare(String(c.code), undefined, { numeric: true }))
    .map((n) => ({ Level: n.level, Code: n.code, Title: n.title, Parent: nodeById[n.parent_id]?.code || "", Assumptions: n.assumptions || "", "Means of verification": n.means_of_verification || "" })));
  add("Indicators", b.inds.map((x) => {
    const s = b.sheets.find((r) => r.indicator_id === x.id) || {};
    return { Code: x.code || "", Indicator: x.name, Result: nodeById[x.framework_node_id]?.code || "", Unit: x.unit || "", Baseline: x.baseline ?? "", Target: x.target ?? "",
      Frequency: x.frequency, Aggregation: x.aggregation, "Data source": x.data_source || "", Disaggregation: x.disaggregation || "",
      Definition: s.definition || "", Rationale: s.rationale || "", Numerator: s.numerator || "", Denominator: s.denominator || "", Calculation: s.calculation || "",
      "Collection method": s.collection_method || "", "Collected by": s.collected_by || "", "Quality notes": s.quality_notes || "", Interpretation: s.interpretation || "" };
  }));
  add("Indicator values", b.values.map((v) => ({ Indicator: indById[v.indicator_id]?.code || indById[v.indicator_id]?.name || "", Period: v.period, Value: v.value, Status: v.status, "Entered by": b.name(v.entered_by) })));
  add("Milestones", [...b.ms].sort((a, c) => a.period - c.period).map((m) => ({ Period: m.period, Type: m.slot, Indicator: m.indicator_code, Milestone: m.milestone, "Means of verification": m.means_of_verification || "" })));
  add("Workplan", b.wp.map((w) => ({ Section: w.section, Activity: w.activity || "", Ref: w.ref || "", Description: w.description, Person: w.person || "", Organisation: w.organisation || "",
    Periods: (w.periods || []).join(", "), Reallocated: (w.reallocated || []).join(", "), Risk: w.risk || "", Mitigation: w.mitigation || "" })));
  const nP = Math.max(0, ...b.bud.map((l) => (l.amounts || []).length));
  add("Budget", b.bud.map((l) => ({ Section: l.section, Activity: l.activity || "", Line: l.line, Organisation: l.organisation || "", Country: l.country || "",
    ...Object.fromEntries(Array.from({ length: nP }, (_, i) => ["P" + (i + 1), Number(l.amounts?.[i] || 0)])), Notes: l.notes || "" })));
  add("Framework versions", b.versions.map((v) => ({ Version: v.version_no, Status: v.status, Summary: v.change_summary, Submitted: v.submitted_at?.slice(0, 10), Decided: v.decided_at?.slice(0, 10) || "", Note: v.decision_note || "" })));
  if (b.costs) {
    add("Travel", b.costs.travel.map((t) => ({ Staff: b.name(t.user_id), Destination: t.destination, Purpose: t.purpose, Depart: t.depart_date, Return: t.return_date, "Estimated cost": t.est_cost ?? "", Status: t.status })));
    add("Expenses", b.costs.expenses.map((e) => { const { id, project_id, user_id, ...r } = e; return { Staff: b.name(user_id), ...r }; }));
    add("Staff time", b.costs.attendance.map((a) => ({ Staff: b.name(a.user_id), "Clock in": a.clock_in, "Clock out": a.clock_out, Hours: Math.round(((new Date(a.clock_out) - new Date(a.clock_in)) / 36e5) * 100) / 100, Note: a.note || "" })));
  }
  XLSX.writeFile(wb, `${fileBase(b.project)}-all-data.xlsx`);
  return b.project.code;
}

export async function readBackupFile(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { throw new Error("That file is not a project backup. Choose a .json file made with Export backup."); }
  if (data?.kind !== "project-backup" || !data.project) throw new Error("That file is not a project backup made by this portal.");
  return data;
}

export async function importBackup(projectId, bundle, replace) {
  const { data, error } = await supabase.rpc("import_project_bundle", { p_project: projectId, p_bundle: bundle, p_replace: replace });
  if (error) throw new Error(error.message);
  return data;
}
export const BACKUP_PROJECT_FIELDS = PROJECT_FIELDS;
