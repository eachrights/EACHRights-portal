import { supabase } from "../supabaseClient";
import { ORG_NAME } from "../config";
import { currentValue } from "./indicators";
import { bandOf, bandColor } from "./dashboardData";
import { answerText } from "../pages/Forms.jsx";
import { LIKELIHOOD, IMPACT, STATUS as RISK_STATUS, KIND, LEARNING_STATUS, OUTCOME, BAND_LABEL as RISK_BAND_LABEL, TREND_TEXT, bandOf as riskBandOf, scoreOf, trendOf, reviewState, isClosed } from "./risks.js";

// Report builders for the Reports page. Each returns the same shape so the page can show it, print it and export it:
//   { title, filters: [[label, value]], note, kpis: [{ label, value }],
//     tables: [{ name, columns: [{ h, kind? }], rows: [[...]] }] }
// kind (optional): "num", "money", "pct", "status". Rows hold plain values so Excel gets real numbers.
// The database decides what each person may see (row level security), so a report only ever holds what they can open.

const BAND_LABEL = { on_track: "On track", at_risk: "At risk", behind: "Behind", no_data: "No approved data" };
const REQ_STATUS = { pending: "Waiting for Finance", finance_approved: "Waiting for executive director", approved: "Approved", rejected: "Rejected" };
const SUB_STATUS = { submitted: "Awaiting review", returned: "Needs correction", approved: "Approved", rejected: "Rejected" };

const sum = (list) => list.reduce((s, x) => s + Number(x || 0), 0);
const day = (iso) => (iso ? String(iso).slice(0, 10) : "");
const dayEnd = (d) => `${d}T23:59:59`;
const range = (f) => (f.from || f.to ? `${f.from || "the start"} to ${f.to || "today"}` : "All dates");
const projectName = (projects, id) => { const p = (projects || []).find((x) => x.id === id); return p ? `${p.code || ""} ${p.name}`.trim() : ""; };
// Limit a query to one project, or to the projects of the programme chosen in the bar (f.projectIds). No programme means no limit.
const inScope = (q, f, col = "project_id") => (f.projectId ? q.eq(col, f.projectId) : f.projectIds ? q.in(col, f.projectIds) : q);
const scopeLabel = (projects, f) => (f.projectId ? projectName(projects, f.projectId) : f.programmeName ? `All projects in ${f.programmeName}` : "All projects");
const byCode = (a, b) => String(a || "").localeCompare(String(b || ""), undefined, { numeric: true });

// The database returns at most 1000 rows per request, so read in pages.
export async function fetchAll(make) {
  const out = [];
  const size = 1000;
  for (let from = 0; ; from += size) {
    const { data, error } = await make().range(from, from + size - 1);
    if (error) throw new Error(error.message);
    out.push(...(data || []));
    if (!data || data.length < size) break;
  }
  return out;
}

// ---- 1. Indicator progress -------------------------------------------------------------------------------
export async function indicatorReport(f, { projects }) {
  const projs = (projects || []).filter((p) => (f.projectId ? p.id === f.projectId : !f.projectIds || f.projectIds.includes(p.id)));
  const byProject = new Map(projs.map((p) => [p.id, p]));

  const indicators = (await fetchAll(() => {
    let q = supabase.from("indicators").select("id, project_id, code, name, unit, baseline, target, aggregation").order("id");
    q = inScope(q, f);
    return q;
  })).filter((i) => byProject.has(i.project_id));
  const ids = new Set(indicators.map((i) => i.id));

  const values = (await fetchAll(() => {
    let q = supabase.from("indicator_values").select("id, indicator_id, period, value, status").order("id");
    if (f.from) q = q.gte("period", f.from);
    if (f.to) q = q.lte("period", f.to);
    return q;
  })).filter((v) => ids.has(v.indicator_id));

  // Files attached to values (schema_v27). If that step has not been run, the report simply shows no evidence.
  const files = await fetchAll(() => supabase.from("evidence_files").select("id, indicator_value_id").not("indicator_value_id", "is", null).order("id")).catch(() => []);
  const fileCount = new Map();
  files.forEach((x) => fileCount.set(x.indicator_value_id, (fileCount.get(x.indicator_value_id) || 0) + 1));

  const valuesOf = new Map();
  values.forEach((v) => valuesOf.set(v.indicator_id, [...(valuesOf.get(v.indicator_id) || []), v]));

  indicators.sort((a, b) => byCode(byProject.get(a.project_id).code, byProject.get(b.project_id).code) || byCode(a.code, b.code) || String(a.name).localeCompare(String(b.name)));

  const scored = indicators.map((i) => {
    const mine = valuesOf.get(i.id) || [];
    const approved = mine.filter((v) => v.status === "approved");
    const cur = currentValue(i, mine);
    const pct = i.target && cur != null ? Math.round((cur / i.target) * 100) : null;
    const status = cur == null ? "No approved data" : pct == null ? "No target set" : BAND_LABEL[bandOf(pct)];
    const latest = approved.map((v) => String(v.period)).sort().at(-1) || "";
    return { i, cur, pct, status, approved, mine, latest };
  });

  const rows = scored.map(({ i, cur, pct, status, approved, mine, latest }) => [
    byProject.get(i.project_id).code || "", i.code || "", i.name, i.unit || "", i.baseline ?? "", i.target ?? "", cur ?? "", pct ?? "", status,
    approved.length, approved.filter((v) => fileCount.get(v.id)).length, mine.filter((v) => v.status === "submitted").length, latest,
  ]);

  const score = (x) => (x.pct == null ? 0 : Math.min(100, x.pct)); // every indicator counts; no data counts as 0%, as on the dashboard
  const avg = (list) => (list.length ? Math.round(sum(list.map(score)) / list.length) : 0);
  const count = (list, s) => list.filter((x) => x.status === s).length;

  const projectRows = projs.map((p) => {
    const mine = scored.filter((x) => x.i.project_id === p.id);
    return [`${p.code || ""} ${p.name}`.trim(), mine.length, mine.length ? avg(mine) : "", count(mine, "On track"), count(mine, "At risk"), count(mine, "Behind"), count(mine, "No approved data") + count(mine, "No target set")];
  }).filter((r) => r[1] > 0);

  const deckProjects = projs.map((p) => {
    const mine = scored.filter((x) => x.i.project_id === p.id);
    return { code: p.code || "", name: p.name, avg: mine.length ? avg(mine) : null, rows: mine.map((x) => ({ label: `${x.i.code ? x.i.code + " " : ""}${x.i.name}`, pct: x.pct, status: x.status })) };
  }).filter((p) => p.rows.length);

  return {
    deck: deckProjects,
    title: "Indicator progress report",
    filters: [["Project", scopeLabel(projects, f)], ["Reporting periods", range(f)]],
    note: "Achieved follows each indicator's \"counts as\" rule (running total, latest value or average) and uses approved values only. On track is 75% or more of the target, at risk 40 to 74%, behind under 40%. \"With evidence\" counts approved values that have at least one file attached.",
    kpis: [
      { label: "Indicators", value: scored.length },
      { label: "Average achievement", value: `${avg(scored)}%` },
      { label: "On track", value: count(scored, "On track") },
      { label: "At risk", value: count(scored, "At risk") },
      { label: "Behind", value: count(scored, "Behind") },
      { label: "No data or target", value: count(scored, "No approved data") + count(scored, "No target set") },
      { label: "Values waiting review", value: sum(scored.map((x) => x.mine.filter((v) => v.status === "submitted").length)) },
    ],
    tables: [
      {
        name: "Indicators",
        columns: [{ h: "Project" }, { h: "Code" }, { h: "Indicator" }, { h: "Unit" }, { h: "Baseline", kind: "num" }, { h: "Target", kind: "num" }, { h: "Achieved", kind: "num" }, { h: "% of target", kind: "pct" },
          { h: "Status", kind: "status" }, { h: "Approved values", kind: "num" }, { h: "With evidence", kind: "num" }, { h: "Waiting review", kind: "num" }, { h: "Latest period" }],
        rows,
      },
      {
        name: "By project",
        columns: [{ h: "Project" }, { h: "Indicators", kind: "num" }, { h: "Average achievement", kind: "pct" }, { h: "On track", kind: "num" }, { h: "At risk", kind: "num" }, { h: "Behind", kind: "num" }, { h: "No data or target", kind: "num" }],
        rows: projectRows,
      },
    ],
  };
}

// ---- 2. Data collection ----------------------------------------------------------------------------------
export async function dataReport(f, { projects }) {
  const forms = (await fetchAll(() => {
    let q = supabase.from("forms").select("id, title, project_id, fields").order("id");
    if (f.formId) q = q.eq("id", f.formId);
    q = inScope(q, f);
    return q;
  }));
  const formById = new Map(forms.map((x) => [x.id, x]));

  const subs = (await fetchAll(() => {
    let q = supabase.from("form_submissions").select("id, form_id, project_id, submitted_by, answers, status, created_at").order("id");
    if (f.formId) q = q.eq("form_id", f.formId);
    q = inScope(q, f);
    if (f.from) q = q.gte("created_at", f.from);
    if (f.to) q = q.lte("created_at", dayEnd(f.to));
    return q;
  })).filter((s) => formById.has(s.form_id));

  const { data: people } = await supabase.from("profiles").select("id, full_name");
  const who = new Map((people || []).map((p) => [p.id, p.full_name]));
  const code = (id) => (projects || []).find((p) => p.id === id)?.code || "";

  const perForm = forms.map((form) => {
    const mine = subs.filter((s) => s.form_id === form.id);
    const n = (st) => mine.filter((s) => s.status === st).length;
    return [code(form.project_id), form.title, mine.length, n("approved"), n("submitted"), n("returned"), n("rejected"), day(mine.map((s) => s.created_at).sort().at(-1))];
  }).sort((a, b) => byCode(a[0], b[0]) || byCode(a[1], b[1]));

  const answersOf = (s) => {
    const fields = formById.get(s.form_id)?.fields || [];
    return fields.map((fl) => { const t = answerText(fl, (s.answers || {})[fl.id]); return t ? `${fl.label}: ${t}` : ""; }).filter(Boolean).join("; ").slice(0, 30000);
  };
  const subRows = [...subs].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).map((s) => [
    `${day(s.created_at)} ${new Date(s.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
    formById.get(s.form_id)?.title || "", code(s.project_id), who.get(s.submitted_by) || "", SUB_STATUS[s.status] || s.status, answersOf(s),
  ]);

  const n = (st) => subs.filter((s) => s.status === st).length;
  return {
    title: "Data collection report",
    filters: [
      ["Project", scopeLabel(projects, f)],
      ["Form", f.formId ? formById.get(f.formId)?.title || "" : "All forms"],
      ["Submitted", range(f)],
    ],
    note: "Counts every submission in the selected dates, whatever its status. The Submissions table lists each one with its answers.",
    kpis: [{ label: "Forms", value: forms.length }, { label: "Submissions", value: subs.length }, { label: "Approved", value: n("approved") }, { label: "Awaiting review", value: n("submitted") }, { label: "Needs correction", value: n("returned") }, { label: "Rejected", value: n("rejected") }],
    tables: [
      { name: "By form", columns: [{ h: "Project" }, { h: "Form" }, { h: "Submissions", kind: "num" }, { h: "Approved", kind: "num" }, { h: "Awaiting review", kind: "num" }, { h: "Needs correction", kind: "num" }, { h: "Rejected", kind: "num" }, { h: "Latest submission" }], rows: perForm },
      { name: "Submissions", columns: [{ h: "When" }, { h: "Form" }, { h: "Project" }, { h: "Submitted by" }, { h: "Status", kind: "status" }, { h: "Answers" }], rows: subRows },
    ],
  };
}

// ---- 3. Requisitions and spending ------------------------------------------------------------------------
export async function requisitionReport(f, { projects }) {
  const reqs = await fetchAll(() => {
    let q = supabase.from("requisitions")
      .select("*, requisition_lines(amount), profiles!requisitions_user_id_fkey(full_name), projects(code, name)").order("id");
    q = inScope(q, f);
    if (f.status) q = q.eq("status", f.status);
    if (f.from) q = q.gte("created_at", f.from);
    if (f.to) q = q.lte("created_at", dayEnd(f.to));
    return q;
  });
  reqs.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const total = (r) => sum((r.requisition_lines || []).map((l) => l.amount)) * (Number(r.exchange_rate) || 1); // in the project's currency
  const where = (list, ...st) => sum(list.filter((r) => st.includes(r.status)).map(total));

  const rows = reqs.map((r) => [
    day(r.created_at), r.profiles?.full_name || "", r.projects?.code || "", r.purpose,
    r.destination ? `${r.destination}, ${r.depart_date} to ${r.return_date}` : "", REQ_STATUS[r.status] || r.status, total(r),
    day(r.finance_decided_at), day(r.decided_at), r.decision_note || r.finance_note || "",
  ]);

  const projKeys = [...new Set(reqs.map((r) => r.projects?.code || "No project"))].sort(byCode);
  const perProject = projKeys.map((k) => {
    const mine = reqs.filter((r) => (r.projects?.code || "No project") === k);
    return [k, mine.length, sum(mine.map(total)), where(mine, "approved")];
  });
  const perStatus = Object.entries(REQ_STATUS).map(([k, label]) => {
    const mine = reqs.filter((r) => r.status === k);
    return [label, mine.length, sum(mine.map(total))];
  });

  const money = (n) => Number(n).toLocaleString(undefined, { maximumFractionDigits: 0 });
  return {
    title: "Requisitions and spending report",
    filters: [["Project", scopeLabel(projects, f)], ["Status", f.status ? REQ_STATUS[f.status] : "All statuses"], ["Raised", range(f)]],
    note: "Totals are the sum of each requisition's cost lines, in each project's own currency (a requisition made in another currency is converted at the exchange rate on it). Totals across projects with different currencies are added together as they are, so read them project by project. Approved means approved by both Finance and the executive director.",
    kpis: [
      { label: "Requisitions", value: reqs.length },
      { label: "Total requested", value: money(sum(reqs.map(total))) },
      { label: "Approved", value: money(where(reqs, "approved")) },
      { label: "Waiting", value: money(where(reqs, "pending", "finance_approved")) },
      { label: "Rejected", value: money(where(reqs, "rejected")) },
    ],
    tables: [
      { name: "Requisitions", columns: [{ h: "Raised" }, { h: "Requester" }, { h: "Project" }, { h: "Purpose" }, { h: "Trip" }, { h: "Status", kind: "status" }, { h: "Total", kind: "money" }, { h: "Finance decided" }, { h: "Final decision" }, { h: "Note or reason" }], rows },
      { name: "By project", columns: [{ h: "Project" }, { h: "Requisitions", kind: "num" }, { h: "Total requested", kind: "money" }, { h: "Approved total", kind: "money" }], rows: perProject },
      { name: "By status", columns: [{ h: "Status" }, { h: "Requisitions", kind: "num" }, { h: "Total", kind: "money" }], rows: perStatus },
    ],
  };
}

// ---- 4. Risks and learning --------------------------------------------------------------------------------
// The risk register as it stands today (every risk, closed ones last), plus the lessons and decisions in the learning log.
// The dates limit the learning entries only: a register is a snapshot, so it always shows the current state.
export async function riskReport(f, { projects }) {
  const [risks, learning, people] = await Promise.all([
    fetchAll(() => { let q = supabase.from("risks").select("*").order("id"); q = inScope(q, f); return q; }),
    fetchAll(() => {
      let q = supabase.from("learning_log").select("*").order("id");
      if (f.projectId) q = q.or(`project_id.eq.${f.projectId},project_id.is.null`);
      else if (f.projectIds) q = q.or(f.projectIds.length ? `project_id.in.(${f.projectIds.join(",")}),project_id.is.null` : "project_id.is.null");
      if (f.from) q = q.gte("entry_date", f.from);
      if (f.to) q = q.lte("entry_date", f.to);
      return q;
    }),
    supabase.from("profiles").select("id, full_name").then((r) => r.data || []),
  ]);
  const who = new Map(people.map((p) => [p.id, p.full_name]));
  const code = (id) => (id ? (projects || []).find((p) => p.id === id)?.code || "" : "Organisation");
  const live = risks.filter((r) => !isClosed(r));
  const order = (a, b) => Number(isClosed(a)) - Number(isClosed(b)) || scoreOf(b) - scoreOf(a) || String(a.ref_no).localeCompare(String(b.ref_no));
  const byDate = (a, b) => String(b.entry_date).localeCompare(String(a.entry_date));

  const levels = [1, 2, 3, 4, 5];
  const heat = [...levels].reverse().map((i) => [`${i} ${IMPACT[i]}`, ...levels.map((l) => live.filter((r) => r.likelihood === l && r.impact === i).length)]);
  const registerRows = [...risks].sort(order).map((r) => [
    r.ref_no, code(r.project_id), r.title, r.category, RISK_BAND_LABEL[riskBandOf(scoreOf(r))], scoreOf(r), who.get(r.owner_id) || "", RISK_STATUS[r.status],
    isClosed(r) ? "" : TREND_TEXT[trendOf(r)], day(r.last_reviewed_on), isClosed(r) ? "" : day(r.review_due) + (reviewState(r).late ? " (overdue)" : ""), r.mitigation || "", r.contingency || "",
  ]);
  const lessons = learning.filter((e) => e.kind === "lesson").sort(byDate);
  const decisions = learning.filter((e) => e.kind === "decision").sort(byDate);
  const reviewed = decisions.filter((e) => e.status === "reviewed" && ["worked", "partly", "did_not_work"].includes(e.outcome_result));

  return {
    title: "Risks and learning report",
    filters: [["Project", scopeLabel(projects, f)], ["Learning entries dated", range(f)]],
    note: "The register shows every risk as it stands today. Rating is likelihood times impact (1 to 25): low 1-4, medium 5-9, high 10-15, critical 16-25. The heat map counts risks that are not closed. The dates limit the lessons and decisions only.",
    kpis: [
      { label: "Open risks", value: live.length }, { label: "High or critical", value: live.filter((r) => ["high", "critical"].includes(riskBandOf(scoreOf(r)))).length },
      { label: "Reviews overdue", value: live.filter((r) => reviewState(r).late).length }, { label: "Lessons", value: lessons.length }, { label: "Decisions", value: decisions.length },
      { label: "Reviewed decisions that worked", value: reviewed.length ? `${reviewed.filter((e) => e.outcome_result === "worked").length} of ${reviewed.length}` : "—" },
    ],
    tables: [
      { name: "Heat map", columns: [{ h: "Impact \\ Likelihood" }, ...levels.map((l) => ({ h: `${l} ${LIKELIHOOD[l]}`, kind: "num" }))], rows: heat },
      { name: "Risk register", columns: [{ h: "Ref" }, { h: "Project" }, { h: "Risk" }, { h: "Category" }, { h: "Rating", kind: "status" }, { h: "Score", kind: "num" }, { h: "Owner" }, { h: "Status" }, { h: "Trend" }, { h: "Last reviewed" }, { h: "Next review" }, { h: "Mitigation" }, { h: "If it happens" }], rows: registerRows },
      { name: "Lessons learned", columns: [{ h: "Date" }, { h: "Project" }, { h: "Title" }, { h: "Theme" }, { h: "What happened" }, { h: "What we learned" }, { h: "What to do differently" }, { h: "Status" }], rows: lessons.map((e) => [day(e.entry_date), code(e.project_id), e.title, e.theme, e.context, e.lesson || "", e.recommendation || "", LEARNING_STATUS[e.status]]) },
      { name: "Adaptive decisions", columns: [{ h: "Date" }, { h: "Project" }, { h: "Title" }, { h: "Evidence or event" }, { h: "Decision" }, { h: "Why" }, { h: "Expected effect" }, { h: "Agreed by" }, { h: "Status" }, { h: "Check by" }, { h: "Outcome" }], rows: decisions.map((e) => [day(e.entry_date), code(e.project_id), e.title, e.context, e.decision || "", e.rationale || "", e.expected_effect || "", who.get(e.decided_by) || "", LEARNING_STATUS[e.status], day(e.follow_up_due), e.status === "reviewed" ? `${OUTCOME[e.outcome_result] || ""}${e.outcome ? `: ${e.outcome}` : ""}` : ""]) },
    ],
  };
}

// ---- PowerPoint (indicator progress) ----------------------------------------------------------------------
// Turns the indicator report into slides for lib/exportPptx.js: overview, one chart per project, and what needs attention.
const STATUS_COLOR = { "On track": "#17794a", "At risk": "#c58a00", Behind: "#a3322a", "No approved data": "#9aa7b8", "No target set": "#9aa7b8" };
const short = (t, n) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

export function indicatorDeck(report) {
  const kpi = Object.fromEntries(report.kpis.map((k) => [k.label, k.value]));
  const rows = report.tables[0].rows; // columns: ... 9 approved values, 10 with evidence, 11 waiting review
  const sub = report.filters.map(([k, v]) => `${k}: ${v}`).join("   ·   ");
  const today = new Date().toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
  const projects = report.deck.slice(0, 10);

  const slides = [
    { type: "title", title: report.title, subtitle: `${sub}   ·   ${today}` },
    {
      type: "summary", title: "Overall progress", subtitle: sub, note: "Approved values only. On track is 75% or more of the target.",
      kpis: [
        { value: String(kpi.Indicators), label: "Indicators" }, { value: String(kpi["Average achievement"]), label: "Average achievement" },
        { value: String(kpi["On track"]), label: "On track" }, { value: String(kpi.Behind), label: "Behind" },
      ],
      bands: [
        { label: "On track (75%+)", value: kpi["On track"], color: STATUS_COLOR["On track"] },
        { label: "At risk (40–74%)", value: kpi["At risk"], color: STATUS_COLOR["At risk"] },
        { label: "Behind (under 40%)", value: kpi.Behind, color: STATUS_COLOR.Behind },
        { label: "No data or target", value: kpi["No data or target"], color: STATUS_COLOR["No approved data"] },
      ],
    },
  ];

  if (projects.length > 1) {
    slides.push({
      type: "bars", title: "Average achievement by project", subtitle: sub, max: 100,
      rows: projects.map((p) => ({ label: short(`${p.code} ${p.name}`.trim(), 55), value: p.avg ?? 0, color: bandColor(bandOf(p.avg)) })),
    });
  }
  for (const p of projects) {
    const pages = Math.ceil(p.rows.length / 10);
    for (let i = 0; i < pages; i++) {
      const part = p.rows.slice(i * 10, i * 10 + 10);
      slides.push({
        type: "bars", title: `${p.code ? p.code + ": " : ""}progress against target`,
        subtitle: `${p.name}${pages > 1 ? `  (${i + 1} of ${pages})` : ""}`,
        note: "Bars show achieved as a % of target. Grey means no approved data or no target yet.",
        max: Math.max(100, ...part.map((r) => r.pct ?? 0)),
        rows: part.map((r) => ({ label: short(r.label, 60), value: r.pct ?? 0, color: STATUS_COLOR[r.status] })),
      });
    }
  }

  const behind = projects.flatMap((p) => p.rows.filter((r) => r.status === "Behind").map((r) => r.label));
  const approved = rows.reduce((s, r) => s + Number(r[9] || 0), 0);
  const withEvidence = rows.reduce((s, r) => s + Number(r[10] || 0), 0);
  const items = [];
  items.push(behind.length ? `${behind.length} indicator${behind.length === 1 ? " is" : "s are"} behind target: ${behind.slice(0, 5).map((b) => short(b, 50)).join("; ")}${behind.length > 5 ? "; and more" : ""}.` : "No indicator is behind target.");
  items.push(`${kpi["No data or target"]} indicator${kpi["No data or target"] === 1 ? " has" : "s have"} no approved data or no target yet.`);
  items.push(`${kpi["Values waiting review"]} value${kpi["Values waiting review"] === 1 ? " is" : "s are"} waiting for review.`);
  if (approved) items.push(`${Math.round((withEvidence / approved) * 100)}% of approved values have evidence attached (${withEvidence} of ${approved}).`);
  if (report.deck.length > projects.length) items.push(`Showing ${projects.length} of ${report.deck.length} projects. Download the Excel report for the rest.`);
  slides.push({ type: "closing", title: "What needs attention", subtitle: sub, items });
  return slides;
}

// ---- Excel -----------------------------------------------------------------------------------------------
const sheetName = (name, used) => {
  let base = String(name).replace(/[\[\]:*?/\\]/g, " ").slice(0, 28).trim() || "Sheet";
  let n = base, k = 2;
  while (used.has(n.toLowerCase())) n = `${base} ${k++}`;
  used.add(n.toLowerCase());
  return n;
};

export async function downloadXlsx(report, who) {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  const used = new Set();

  const summary = [
    [report.title], [ORG_NAME], ["Generated", new Date().toLocaleString(), "by", who || ""], [],
    ...report.filters.map(([k, v]) => [k, v]), [],
    ...report.kpis.map((k) => [k.label, k.value]), [],
    [report.note || ""],
  ];
  const ws0 = XLSX.utils.aoa_to_sheet(summary);
  ws0["!cols"] = [{ wch: 28 }, { wch: 44 }, { wch: 6 }, { wch: 24 }];
  XLSX.utils.book_append_sheet(wb, ws0, sheetName("Summary", used));

  for (const t of report.tables) {
    const aoa = [t.columns.map((c) => c.h), ...t.rows];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = t.columns.map((c, ci) => ({ wch: Math.min(60, Math.max(String(c.h).length + 2, ...t.rows.slice(0, 200).map((r) => String(r[ci] ?? "").length + 2))) }));
    XLSX.utils.book_append_sheet(wb, ws, sheetName(t.name, used));
  }
  const slug = report.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  XLSX.writeFile(wb, `${slug}-${new Date().toISOString().slice(0, 10)}.xlsx`);
}
