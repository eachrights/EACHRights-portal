import { supabase } from "../supabaseClient";
import { currentValue } from "./indicators";
import { bandOf } from "./dashboardData";
import { fetchAll } from "./reports.js";
import { loadRiskLearning, riskRows as registerRows, lessonRows, decisionRows, riskSentence, learningSentence, RISK_COLUMNS, LESSON_COLUMNS, DECISION_COLUMNS } from "./risks.js";

// Builds a written (narrative) report for one whole project from what is already in the portal:
// project details, results framework, indicator values, workplan, data collection, risks and (for people who may see costs) budget.
// Everything is a first draft written in plain sentences. The Reports page lets the person edit every block before it is
// downloaded as Word or printed, and adds blank blocks for challenges and lessons that only people can write.
// Shape: { kind: "narrative", title, filters, kpis, sections: [{ id, title, blocks: [{ id, heading?, text, placeholder?, hint? }], tables: [{ name, columns, rows }] }] }

const LEVEL = { goal: "Goal", impact: "Impact", outcome: "Outcome", output: "Output", activity: "Activity", input: "Input" };
const RESULT_LEVELS = ["goal", "impact", "outcome", "output"];
const STATUS = { planning: "in planning", active: "active", on_hold: "on hold", closed: "closed" };
const SECTION = { project_activities: "Project activities", staff_costs: "Staff costs", monitoring: "Monitoring and evaluation", org_strengthening: "Organisational strengthening", indirect: "Indirect costs" };

const sum = (list) => list.reduce((s, x) => s + Number(x || 0), 0);
const num = (n) => Number(n).toLocaleString("en-GB", { maximumFractionDigits: 2 });
const withUnit = (n, unit) => (unit === "%" ? `${num(n)}%` : unit ? `${num(n)} (${unit})` : num(n));
const fmtDate = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "");
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;
const byCode = (a, b) => String(a || "").localeCompare(String(b || ""), undefined, { numeric: true });
const optional = (p) => p.catch(() => []); // a step that was not run yet (for example evidence files) must not stop the report

function statusOf(x) {
  if (x.cur == null) return "No approved data";
  if (x.pct == null) return "No target set";
  return { on_track: "On track", at_risk: "At risk", behind: "Behind", no_data: "No approved data" }[bandOf(x.pct)];
}

function indicatorSentence({ i, cur, pct }) {
  const base = i.baseline != null && i.baseline !== "" ? ` Baseline: ${withUnit(i.baseline, i.unit)}.` : "";
  if (cur == null) return `${i.name}: no approved data has been reported${i.target ? ` against a target of ${withUnit(i.target, i.unit)}` : ""}.${base}`;
  if (pct == null) return `${i.name}: ${withUnit(cur, i.unit)} reported; no target has been set.${base}`;
  const how = pct >= 100 ? "the target has been met" : pct >= 75 ? "on track" : pct >= 40 ? "at risk" : "behind target";
  return `${i.name}: ${withUnit(cur, i.unit)} achieved against a target of ${withUnit(i.target, i.unit)} (${pct}% of target; ${how}).${base}`;
}

function rollup(list) {
  const counts = ["On track", "At risk", "Behind", "No approved data", "No target set"]
    .map((s) => [s, list.filter((x) => statusOf(x) === s).length]).filter(([, n]) => n > 0);
  const label = { "No approved data": "without approved data", "No target set": "without a target" };
  return `${plural(list.length, "indicator is", "indicators are")} linked to this result: ${counts.map(([s, n]) => `${n} ${label[s] || s.toLowerCase()}`).join(", ")}.`;
}

export async function narrativeReport(f, { canSeeCosts }) {
  if (!f.projectId) throw new Error("Choose a project first.");
  const { data: p, error } = await supabase.from("projects").select("*").eq("id", f.projectId).single();
  if (error) throw new Error(error.message);
  const id = p.id;
  const inRange = (q, col, end) => { // optional date limits from the filters
    if (f.from) q = q.gte(col, f.from);
    if (f.to) q = q.lte(col, end ? `${f.to}T23:59:59` : f.to);
    return q;
  };

  const [manager, nodes, inds, allValues, files, work, ms, forms, subs, budget, reqs] = await Promise.all([
    p.manager_id ? supabase.from("profiles").select("full_name").eq("id", p.manager_id).maybeSingle().then((r) => r.data) : null,
    fetchAll(() => supabase.from("framework_nodes").select("id, parent_id, level, code, title, description").eq("project_id", id).order("id")),
    fetchAll(() => supabase.from("indicators").select("id, framework_node_id, code, name, unit, baseline, target, aggregation, evidence_required").eq("project_id", id).order("id")),
    fetchAll(() => inRange(supabase.from("indicator_values").select("id, indicator_id, period, value, status").order("id"), "period", false)),
    optional(fetchAll(() => supabase.from("evidence_files").select("id, indicator_value_id").not("indicator_value_id", "is", null).order("id"))),
    optional(fetchAll(() => supabase.from("workplan_items").select("id, section, activity, ref, description, risk, mitigation").eq("project_id", id).order("id"))),
    supabase.from("milestones").select("id", { count: "exact", head: true }).eq("project_id", id).then((r) => r.count || 0),
    optional(fetchAll(() => supabase.from("forms").select("id, title").eq("project_id", id).order("id"))),
    optional(fetchAll(() => inRange(supabase.from("form_submissions").select("id, form_id, status, created_at").eq("project_id", id).order("id"), "created_at", true))),
    canSeeCosts ? optional(fetchAll(() => supabase.from("budget_lines").select("id, section, amounts").eq("project_id", id).order("id"))) : [],
    canSeeCosts ? optional(fetchAll(() => supabase.from("requisitions").select("id, status, requisition_lines(amount)").eq("project_id", id).order("id"))) : [],
  ]);

  const rl = await loadRiskLearning(id, { from: f.from, to: f.to });
  const liveRisks = rl.risks.filter((r) => r.status !== "closed");

  // ---- numbers used throughout ----
  const indIds = new Set(inds.map((i) => i.id));
  const values = allValues.filter((v) => indIds.has(v.indicator_id));
  const valueIds = new Set(values.map((v) => v.id));
  const scored = inds.map((i) => {
    const mine = values.filter((v) => v.indicator_id === i.id);
    const cur = currentValue(i, mine);
    return { i, cur, pct: i.target && cur != null ? Math.round((cur / i.target) * 100) : null, mine };
  }).sort((a, b) => byCode(a.i.code, b.i.code) || String(a.i.name).localeCompare(String(b.i.name)));
  const count = (s) => scored.filter((x) => statusOf(x) === s).length;
  const avg = scored.length ? Math.round(sum(scored.map((x) => (x.pct == null ? 0 : Math.min(100, x.pct)))) / scored.length) : 0;
  const noData = count("No approved data") + count("No target set");
  const behind = scored.filter((x) => statusOf(x) === "Behind").sort((a, b) => a.pct - b.pct);

  const approved = values.filter((v) => v.status === "approved");
  const waiting = values.filter((v) => v.status === "submitted");
  const evidenceOn = new Set(files.map((x) => x.indicator_value_id));
  const withEvidence = approved.filter((v) => evidenceOn.has(v.id)).length;

  let elapsed = null;
  if (p.start_date && p.end_date) {
    const s = new Date(p.start_date), e = new Date(p.end_date);
    elapsed = Math.max(0, Math.min(100, Math.round(((Date.now() - s) / (e - s)) * 100)));
  }
  const money = (n) => `${p.currency || ""} ${num(n)}`.trim();
  const periodText = f.from || f.to ? `${f.from ? fmtDate(f.from) : "the start of the project"} to ${f.to ? fmtDate(f.to) : "today"}` : "";

  // ---- 1. Executive summary ----
  const place = [p.sites, p.region, p.country].filter(Boolean).join(", ");
  const overview = [
    `${p.name} (${p.code}) is a project${p.theme ? ` on ${p.theme}` : ""}${p.donor ? `, funded by ${p.donor}` : ""}${place ? `, implemented in ${place}` : ""}.`,
    p.start_date && p.end_date ? `It runs from ${fmtDate(p.start_date)} to ${fmtDate(p.end_date)} and is ${STATUS[p.status] || p.status}.${elapsed == null ? "" : elapsed >= 100 ? " The project period has ended." : ` ${elapsed}% of the project period has elapsed.`}` : `The project is ${STATUS[p.status] || p.status}.`,
  ].join(" ");
  const headline = scored.length
    ? [
        `${periodText ? `For reporting periods from ${periodText}, ` : "To date, "}average achievement across ${plural(scored.length, "indicator", "indicators")} is ${avg}% of target: ${count("On track")} on track, ${count("At risk")} at risk, ${count("Behind")} behind, and ${noData} without approved data or a target.`,
        behind.length ? `The indicators furthest from target are ${behind.slice(0, 3).map((x) => `${x.i.name} (${x.pct}%)`).join("; ")}.` : "",
      ].filter(Boolean).join(" ")
    : "No indicators have been set up for this project yet, so results cannot be reported.";

  // ---- 2. Background ----
  const details = [
    p.grant_number ? `The grant number is ${p.grant_number}.` : "",
    manager?.full_name ? `The project is managed by ${manager.full_name}.` : "",
    p.target_group ? `It works with ${p.target_group}.` : "",
    p.partners ? `Implementing partners: ${p.partners}.` : "",
    p.reporting_frequency ? `Reporting to the donor is ${p.reporting_frequency}.` : "",
  ].filter(Boolean).join(" ");

  // ---- 3. Results framework ----
  const byParent = new Map();
  nodes.forEach((n) => byParent.set(n.parent_id, [...(byParent.get(n.parent_id) || []), n]));
  const ordered = [];
  const walk = (parent) => (byParent.get(parent) || []).sort((a, b) => byCode(a.code, b.code) || String(a.title).localeCompare(String(b.title))).forEach((n) => { ordered.push(n); walk(n.id); });
  walk(null);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const label = (n) => `${LEVEL[n.level] || n.level}${n.code ? ` ${n.code}` : ""}: ${n.title}`;
  const results = ordered.filter((n) => RESULT_LEVELS.includes(n.level));
  const evidenceText = (mine) => {
    const ids = new Set(mine.map((x) => x.i.id));
    const ok = approved.filter((v) => ids.has(v.indicator_id));
    const n = ok.filter((v) => evidenceOn.has(v.id)).length;
    return n ? `${n} of ${plural(ok.length, "approved value has", "approved values have")} evidence attached on the portal.` : "";
  };
  const resultBlocks = results.flatMap((n) => {
    const mine = scored.filter((x) => x.i.framework_node_id === n.id);
    const parent = byId.get(n.parent_id);
    const row = (key, heading, text, placeholder) => ({ id: `node-${n.id}-${key}`, card: n.title, heading, text, placeholder });
    return [
      row("link", "Plan link", parent ? `${label(n)} (under ${label(parent)})` : label(n)),
      row("changed", "What changed", [mine.length > 1 ? rollup(mine) : "", ...mine.map(indicatorSentence)].filter(Boolean).join("\n\n"), "What is different because of the work? Give dates, places and numbers."),
      row("why", "Why it matters", (n.description || "").trim(), "Who benefits, and how?"),
      row("ours", "Our contribution", "", "What did EACHRights do, and with which partners?"),
      row("evidence", "Evidence", evidenceText(mine), "Links, reports or media coverage."),
    ];
  });
  const statusFor = (mine) => (!mine.some((x) => x.cur != null) ? "Not reported" : mine.every((x) => x.pct >= 100) ? "Delivered" : mine.some((x) => x.pct != null) ? "Partly delivered" : "Progressing");
  const progressRows = results.map((n) => {
    const mine = scored.filter((x) => x.i.framework_node_id === n.id);
    return [label(n), mine.filter((x) => x.cur != null).map((x) => `${x.i.name}: ${withUnit(x.cur, x.i.unit)}`).join("; ") || "No approved data.", statusFor(mine)];
  });
  const linked = new Set(nodes.map((n) => n.id));
  const loose = scored.filter((x) => !x.i.framework_node_id || !linked.has(x.i.framework_node_id));
  if (loose.length) resultBlocks.push({ id: "node-other", heading: "Other indicators", text: loose.map(indicatorSentence).join("\n\n") });
  if (!resultBlocks.length) resultBlocks.push({ id: "node-none", text: "No results framework has been entered for this project yet." });
  if (periodText) resultBlocks.unshift({ id: "node-period", text: `Figures cover values reported for periods from ${periodText}.` });

  // ---- 4. Activities and workplan ----
  const wp = (s) => work.filter((w) => w.section === s);
  const activityGroups = new Set(wp("activity").map((w) => w.activity || w.ref || w.id));
  const planParts = [
    wp("activity").length ? `${plural(wp("activity").length, "sub-activity", "sub-activities")} across ${plural(activityGroups.size, "activity", "activities")}` : "",
    wp("me").length ? plural(wp("me").length, "monitoring and evaluation task", "monitoring and evaluation tasks") : "",
    wp("os").length ? plural(wp("os").length, "organisational strengthening task", "organisational strengthening tasks") : "",
  ].filter(Boolean);
  const activityNodes = nodes.filter((n) => n.level === "activity").length;
  const planText = [
    planParts.length ? `The workplan lists ${planParts.join(", ")}.` : "No workplan has been entered for this project yet.",
    activityNodes ? `The results framework includes ${plural(activityNodes, "activity", "activities")}.` : "",
    ms ? `${plural(ms, "indicator milestone is", "indicator milestones are")} defined for the project.` : "",
  ].filter(Boolean).join(" ");

  // ---- 5. Data collection and verification ----
  const subCount = (s) => subs.filter((x) => x.status === s).length;
  const requireEvidence = inds.filter((i) => i.evidence_required).length;
  const dataText = [
    `${plural(approved.length, "indicator value has", "indicator values have")} been approved${periodText ? " for the period" : ""}${approved.length ? `, of which ${withEvidence} (${Math.round((withEvidence / approved.length) * 100)}%) ${withEvidence === 1 ? "has" : "have"} evidence attached` : ""}. ${waiting.length ? `${plural(waiting.length, "value is", "values are")} waiting for review.` : "No values are waiting for review."}`,
    requireEvidence ? `${plural(requireEvidence, "indicator requires", "indicators require")} evidence before a value can be approved.` : "",
    subs.length ? `${plural(subs.length, "form submission was", "form submissions were")} received through ${plural(forms.length, "form", "forms")}: ${subCount("approved")} approved, ${subCount("submitted")} awaiting review, ${subCount("returned")} returned for correction and ${subCount("rejected")} rejected.` : (forms.length ? `${plural(forms.length, "data collection form is", "data collection forms are")} set up; no submissions were received${periodText ? " in this period" : ""}.` : ""),
  ].filter(Boolean).join(" ");

  // ---- 6. Risks ----
  const risks = work.filter((w) => w.risk && w.risk.trim()).sort((a, b) => byCode(a.ref, b.ref));
  const riskRows = risks.map((w) => [w.ref || w.activity || "", w.risk, w.mitigation || ""]);

  // ---- 7. Budget and finance (only for people who may see costs) ----
  const sections = [
    { id: "summary", title: "Introduction", blocks: [{ id: "overview", heading: "Overview", text: overview }, 
      { id: "about", heading: "About the project", text: p.summary ? p.summary.trim() : "", placeholder: "Add a short description of the project and what it aims to achieve." },
      { id: "details", heading: "Key details", text: details },
    ], tables: [] },
    { id: "glance", title: "At a glance", blocks: [{ id: "headline", heading: "Headline achievements", text: headline }], tables: [{
      name: "Key figures", columns: [{ h: "Result" }, { h: "Total", kind: "num" }],
      rows: [["Indicators tracked", scored.length], ["Targets met", scored.filter((x) => x.pct >= 100).length], ["Approved indicator values", approved.length], ["Values with evidence", withEvidence], ["Form submissions", subs.length]],
    }] },
    {
      id: "results", title: "Reporting according to results", blocks: resultBlocks,
      tables: [{
        name: "Indicator results",
        columns: [{ h: "Code" }, { h: "Indicator" }, { h: "Unit" }, { h: "Baseline", kind: "num" }, { h: "Target", kind: "num" }, { h: "Achieved", kind: "num" }, { h: "% of target", kind: "pct" }, { h: "Status" }],
        rows: scored.map((x) => [x.i.code || "", x.i.name, x.i.unit || "", x.i.baseline ?? "", x.i.target ?? "", x.cur ?? "", x.pct ?? "", statusOf(x)]),
      }],
    },
    { id: "workplan", title: "Activities and workplan", blocks: [{ id: "plan", text: planText }], tables: [] },
    { id: "data", title: "Data collection and verification", blocks: [{ id: "data", text: dataText }], tables: [] },
    {
      id: "risks", title: "Risks and mitigation",
      blocks: [{ id: "risks", text: [
        riskSentence(rl.risks),
        riskRows.length ? `${plural(riskRows.length, "risk is", "risks are")} recorded against workplan activities, with the mitigation measures planned for each.` : "",
        !liveRisks.length && !riskRows.length ? "No risks have been recorded for this project." : "",
      ].filter(Boolean).join(" ") }],
      tables: [
        { name: "Risk register", columns: RISK_COLUMNS, rows: registerRows(liveRisks, rl.names) },
        ...(riskRows.length ? [{ name: "Risks recorded in the workplan", columns: [{ h: "Activity" }, { h: "Risk" }, { h: "Mitigation" }], rows: riskRows }] : []),
      ],
    },
  ];

  if (canSeeCosts) {
    const planned = sum(budget.map((b) => sum(b.amounts || [])));
    const total = (r) => sum((r.requisition_lines || []).map((l) => l.amount));
    const reqSum = (...st) => sum(reqs.filter((r) => st.includes(r.status)).map(total));
    const reqN = (...st) => reqs.filter((r) => st.includes(r.status)).length;
    const bySection = Object.entries(SECTION).map(([k, label]) => [label, sum(budget.filter((b) => b.section === k).map((b) => sum(b.amounts || [])))]).filter(([, n]) => n > 0);
    const finText = [
      p.budget ? `The project budget is ${money(p.budget)}.` : "",
      planned ? `Budget lines in the workplan total ${money(planned)}.` : "",
      reqs.length ? `${plural(reqN("approved"), "requisition has", "requisitions have")} been approved, totalling ${money(reqSum("approved"))}; ${plural(reqN("pending", "finance_approved"), "requisition", "requisitions")} totalling ${money(reqSum("pending", "finance_approved"))} ${reqN("pending", "finance_approved") === 1 ? "is" : "are"} awaiting approval.` : "",
    ].filter(Boolean).join(" ") || "No budget has been entered for this project yet.";
    sections.push({
      id: "finance", title: "Budget and finance",
      blocks: [{ id: "finance", text: finText, hint: "Requisitions are travel and activity requests, not a full record of spending. Add actual expenditure from the finance records if the donor expects it." }],
      tables: bySection.length ? [{ name: "Planned budget by section", columns: [{ h: "Budget section" }, { h: "Planned", kind: "money" }], rows: [...bySection, ["Total", planned]] }] : [],
    });
  }

  const priorities = [
    behind.length ? `Priority indicators for the next period: ${behind.slice(0, 5).map((x) => x.i.name).join("; ")}.` : "",
    noData ? `${plural(noData, "indicator still needs", "indicators still need")} approved data or a target.` : "",
    waiting.length ? `${plural(waiting.length, "value is", "values are")} waiting for review and should be cleared.` : "",
    p.next_report_due ? `The next report is due on ${fmtDate(p.next_report_due)}.` : "",
  ].filter(Boolean).join(" ");
  sections.push({
    id: "progress", title: "Progress against the plan", blocks: [],
    tables: [{ name: "Plan commitments and evidence", columns: [{ h: "Plan commitment" }, { h: "Evidence" }, { h: "Status" }], rows: progressRows }],
  });
  sections.push({
    id: "forward", title: "Key takeaways and looking ahead",
    blocks: [
      { id: "challenges", heading: "Challenges", text: "", placeholder: "What slowed or blocked the work in this period, and how did the team respond?", hint: "Blank boxes are left out of the report." },
      { id: "lessons", heading: "Lessons learned", text: learningSentence(rl.learning), placeholder: "What worked well, what would you do differently?" },
      { id: "forward", heading: "Looking ahead", text: priorities },
    ], tables: [
      { name: "Lessons learned", columns: LESSON_COLUMNS, rows: lessonRows(rl.learning) },
      { name: "Adaptive management decisions", columns: DECISION_COLUMNS, rows: decisionRows(rl.learning) },
    ],
  });

  sections.push({ id: "thanks", title: "With thanks", tables: [], blocks: [
    { id: "thanks", text: [p.donor ? `We thank our funder, ${p.donor}.` : "", p.partners ? `We also thank our partners: ${p.partners}.` : ""].filter(Boolean).join(" "), placeholder: "Thank funders, partners and communities." },
    { id: "contacts", text: "The East African Centre for Human Rights (EACHRights)\nApartment N5, Nine Planets Apartments, Kabarnet Road\nP.O. Box 19494-00100, Nairobi, Kenya\nOffice: +254 701 670 090\nwww.eachrights.or.ke · info@eachrights.or.ke" },
  ] });

  return {
    kind: "narrative",
    title: `Narrative report: ${p.name}`,
    filters: [["Project", `${p.code} ${p.name}`.trim()], ["Period", periodText || "Whole project"]],
    kpis: [
      { label: "Indicators", value: scored.length }, { label: "Average achievement", value: `${avg}%` },
      { label: "On track", value: count("On track") }, { label: "Behind", value: count("Behind") },
      ...(elapsed == null ? [] : [{ label: "Project time elapsed", value: `${elapsed}%` }]),
    ],
    sections,
  };
}
