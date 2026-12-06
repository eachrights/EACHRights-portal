import { supabase } from "../supabaseClient";
import { fetchAll } from "./reports.js";
import { bandOf } from "./dashboardData";
import { rollup, gridTable, groupKeys, isCross } from "./disaggregation.js";
import { periodMonthsFor, listPeriods, inPeriod, fmtDay } from "./periods.js";
import { loadRiskLearning, riskRows as registerRows, lessonRows, decisionRows, riskSentence, RISK_COLUMNS, LESSON_COLUMNS, DECISION_COLUMNS } from "./risks.js";

// Donor progress report for one project and one reporting period, built from APPROVED data only:
//   - each indicator against this period's target and against the life-of-project target
//   - the period's milestones and activities
//   - narrative boxes for the parts only people can write (marked save: true; they are kept with the saved draft)
// Same shape as the project narrative report, so the Reports page can edit it, print it and download it as Word.
// Anything that is not run yet in the database (period targets, locks, drafts) is simply left out; the report still works.

const LEVEL = { goal: "Goal", impact: "Impact", outcome: "Outcome", output: "Output" };
const RESULT_LEVELS = Object.keys(LEVEL);
const SECTION = { project_activities: "Project activities", staff_costs: "Staff costs", monitoring: "Monitoring and evaluation", org_strengthening: "Organisational strengthening", indirect: "Indirect costs" };
const WORK = { activity: "Activity", me: "Monitoring and evaluation", os: "Organisational strengthening" };

const sum = (xs) => xs.reduce((s, x) => s + Number(x || 0), 0);
const num = (n) => Number(n).toLocaleString("en-GB", { maximumFractionDigits: 2 });
const withUnit = (n, unit) => (unit === "%" ? `${num(n)}%` : unit ? `${num(n)} (${unit})` : num(n));
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;
const byCode = (a, b) => String(a || "").localeCompare(String(b || ""), undefined, { numeric: true });
const optional = (p) => Promise.resolve(p).catch(() => []);
const STATUS = { on_track: "On track", at_risk: "At risk", behind: "Behind", no_data: "No approved data" };

function aggregate(ind, list) {
  if (!list.length) return null;
  if (ind.aggregation === "latest") return Number([...list].sort((a, b) => String(a.period).localeCompare(String(b.period))).at(-1).value);
  const total = sum(list.map((v) => v.value));
  return ind.aggregation === "average" ? Math.round((total / list.length) * 100) / 100 : total;
}

export async function donorReport(f, { donors = [], canSeeCosts }) {
  if (!f.projectId) throw new Error("Choose a project first.");
  const { data: p, error } = await supabase.from("projects").select("*").eq("id", f.projectId).single();
  if (error) throw new Error(error.message);
  if (!p.start_date) throw new Error("This project has no start date, so its reporting periods cannot be worked out. Add a start date on the Projects page.");
  const donor = donors.find((d) => d.id === p.donor_id);
  const periods = listPeriods(p, periodMonthsFor(p, donors));
  const per = periods.find((x) => x.n === Number(f.period));
  if (!per) throw new Error("Choose the reporting period this report covers.");
  const next = periods.find((x) => x.n === per.n + 1);
  const id = p.id;
  const rl = await loadRiskLearning(id, { from: per.start, to: per.end });
  const liveRisks = rl.risks.filter((r) => r.status !== "closed");

  const [manager, nodes, inds, values, files, ms, work, lock, draft, budget, reqs] = await Promise.all([
    p.manager_id ? supabase.from("profiles").select("full_name").eq("id", p.manager_id).maybeSingle().then((r) => r.data) : null,
    fetchAll(() => supabase.from("framework_nodes").select("id, parent_id, level, code, title, description").eq("project_id", id).order("id")),
    fetchAll(() => supabase.from("indicators").select("id, framework_node_id, code, name, unit, baseline, target, aggregation, evidence_required, disagg_config").eq("project_id", id).order("id")),
    fetchAll(() => supabase.from("indicator_values").select("id, indicator_id, period, value, breakdown, status, indicators!inner(project_id)").eq("indicators.project_id", id).lte("period", per.end).order("id")),
    optional(fetchAll(() => supabase.from("evidence_files").select("id, indicator_value_id").eq("project_id", id).not("indicator_value_id", "is", null).order("id"))),
    optional(fetchAll(() => supabase.from("milestones").select("id, indicator_id, indicator_code, period, slot, milestone, means_of_verification, sort").eq("project_id", id).order("sort"))),
    optional(fetchAll(() => supabase.from("workplan_items").select("id, section, activity, ref, description, person, organisation, periods, risk, mitigation").eq("project_id", id).order("id"))),
    supabase.from("reporting_periods").select("status, locked_by_name, locked_at, signoff_note").eq("project_id", id).eq("period_start", per.start).maybeSingle().then((r) => r.data).catch(() => null),
    supabase.from("donor_report_drafts").select("content, status, updated_at").eq("project_id", id).eq("period", per.n).maybeSingle().then((r) => r.data).catch(() => null),
    canSeeCosts ? optional(fetchAll(() => supabase.from("budget_lines").select("id, section, amounts").eq("project_id", id).order("id"))) : [],
    canSeeCosts ? optional(fetchAll(() => supabase.from("requisitions").select("id, status, created_at, exchange_rate, requisition_lines(amount)").eq("project_id", id).order("id"))) : [],
  ]);
  const targetRows = inds.length ? await optional(fetchAll(() => supabase.from("indicator_period_targets").select("indicator_id, period, target, indicators!inner(project_id)").eq("indicators.project_id", id).order("id"))) : [];
  const saved = draft?.content || {};
  const isLocked = lock?.status === "locked";

  // ---- the numbers ----
  const periodTarget = new Map(targetRows.map((t) => [`${t.indicator_id}:${t.period}`, Number(t.target)]));
  const evidenceOn = new Set(files.map((x) => x.indicator_value_id));
  const approved = values.filter((v) => v.status === "approved");
  const scored = inds.map((i) => {
    const mine = approved.filter((v) => v.indicator_id === i.id);
    const inPer = mine.filter((v) => inPeriod(v.period, per));
    const achieved = aggregate(i, inPer);
    const cumulative = aggregate(i, mine);
    const pt = periodTarget.has(`${i.id}:${per.n}`) ? periodTarget.get(`${i.id}:${per.n}`) : null;
    const lop = i.target != null && i.target !== "" ? Number(i.target) : null;
    const pctP = pt && achieved != null ? Math.round((achieved / pt) * 100) : pt && achieved == null ? 0 : null;
    const pctC = lop && cumulative != null ? Math.round((cumulative / lop) * 100) : null;
    const basis = pt ? pctP : pctC;
    const status = basis == null ? (pt || lop ? "No approved data" : "No target set") : STATUS[bandOf(basis)];
    return { i, achieved, cumulative, pt, lop, pctP, pctC, status, inPer, withEvidence: inPer.filter((v) => evidenceOn.has(v.id)).length };
  }).sort((a, b) => byCode(a.i.code, b.i.code) || String(a.i.name).localeCompare(String(b.i.name)));

  const waitingInPeriod = values.filter((v) => inPeriod(v.period, per) && v.status === "submitted").length;
  const returnedInPeriod = values.filter((v) => inPeriod(v.period, per) && v.status === "returned").length;
  const periodApproved = approved.filter((v) => inPeriod(v.period, per));
  const withTargets = scored.filter((x) => x.pt);
  const avgPeriod = withTargets.length ? Math.round(sum(withTargets.map((x) => Math.min(100, x.pctP ?? 0))) / withTargets.length) : null;
  const count = (s) => scored.filter((x) => x.status === s).length;

  const sentence = (x) => {
    const { i } = x;
    if (x.achieved == null && x.cumulative == null) return `${i.name}: no approved data has been reported yet${x.pt ? `, against a target of ${withUnit(x.pt, i.unit)} for this period` : ""}.`;
    const parts = [];
    parts.push(x.achieved == null ? "nothing was reported this period" : `${withUnit(x.achieved, i.unit)} achieved this period${x.pt ? ` against a period target of ${withUnit(x.pt, i.unit)} (${x.pctP}%)` : " (no target set for this period)"}`);
    if (x.cumulative != null) parts.push(`${withUnit(x.cumulative, i.unit)} achieved to date${x.lop ? ` against a life-of-project target of ${withUnit(x.lop, i.unit)} (${x.pctC}%)` : ""}`);
    return `${i.name}: ${parts.join("; ")}.${i.baseline != null && i.baseline !== "" ? ` Baseline: ${withUnit(i.baseline, i.unit)}.` : ""}`;
  };

  // ---- results framework order ----
  const byParent = new Map();
  nodes.forEach((n) => byParent.set(n.parent_id, [...(byParent.get(n.parent_id) || []), n]));
  const ordered = [];
  const walk = (parent) => (byParent.get(parent) || []).sort((a, b) => byCode(a.code, b.code) || String(a.title).localeCompare(String(b.title))).forEach((n) => { ordered.push(n); walk(n.id); });
  walk(null);
  const resultBlocks = ordered.filter((n) => RESULT_LEVELS.includes(n.level)).map((n) => {
    const mine = scored.filter((x) => x.i.framework_node_id === n.id);
    return { id: `node-${n.id}`, heading: `${LEVEL[n.level]}${n.code ? ` ${n.code}` : ""}: ${n.title}`, text: [n.description?.trim() || "", ...mine.map(sentence), mine.length ? "" : "No indicators are linked to this result yet."].filter(Boolean).join("\n\n") };
  });
  const known = new Set(nodes.map((n) => n.id));
  const loose = scored.filter((x) => !x.i.framework_node_id || !known.has(x.i.framework_node_id));
  if (loose.length) resultBlocks.push({ id: "node-other", heading: "Other indicators", text: loose.map(sentence).join("\n\n") });
  if (!resultBlocks.length) resultBlocks.push({ id: "node-none", text: "No results framework or indicators have been entered for this project yet." });

  // boxes for people to write: they start with the saved text, if any
  const write = (id, heading, placeholder, hint) => ({ id, heading, text: saved[id] ?? "", placeholder, hint, save: true });

  const variance = scored.filter((x) => x.pt && (x.pctP < 75 || x.pctP >= 125)).map((x) => write(
    `var-${x.i.id}`,
    `${x.pctP >= 125 ? "Above target" : "Below target"}: ${x.i.code ? x.i.code + " " : ""}${x.i.name} (${x.pctP}% of the period target)`,
    x.pctP >= 125 ? "Why did the indicator exceed its target, and does the target need to change?" : "Why is this indicator below its target for the period, and what will be done to catch up?",
  ));

  // ---- the tables ----
  const indicatorTable = {
    name: "Indicator achievement",
    columns: [{ h: "Code" }, { h: "Indicator" }, { h: "Unit" }, { h: "Baseline", kind: "num" }, { h: "Period target", kind: "num" }, { h: "Achieved this period", kind: "num" }, { h: "% of period target", kind: "pct" }, { h: "Achieved to date", kind: "num" }, { h: "Life-of-project target", kind: "num" }, { h: "% of life-of-project target", kind: "pct" }, { h: "Status" }],
    rows: scored.map((x) => [x.i.code || "", x.i.name, x.i.unit || "", x.i.baseline ?? "", x.pt ?? "", x.achieved ?? "", x.pctP ?? "", x.cumulative ?? "", x.lop ?? "", x.pctC ?? "", x.status]),
  };
  // Results by group (sex, age group, location...) for indicators set up with breakdowns. Approved values only; values that
  // were entered without a breakdown are in the totals above but cannot be placed in a group.
  const groupRows = [], gridTables = [];
  let groupedCount = 0, uncovered = 0;
  scored.forEach((x) => {
    const cfg = x.i.disagg_config || [];
    if (!cfg.length || x.i.aggregation === "average") return;
    const inPeriod_ = rollup(x.i, x.inPer);
    const toDate_ = rollup(x.i, approved.filter((v) => v.indicator_id === x.i.id));
    if (!Object.keys(inPeriod_.dims).length && !Object.keys(toDate_.dims).length) return;
    groupedCount++;
    uncovered += inPeriod_.total - inPeriod_.counted;
    const label = `${x.i.code ? x.i.code + " " : ""}${x.i.name}`;
    cfg.filter((d) => !isCross(d)).forEach((d) => {
      const gp = inPeriod_.dims[d.key], ga = toDate_.dims[d.key];
      if (!gp && !ga) return;
      groupKeys(d, { ...(ga || {}), ...(gp || {}) }).forEach((k) => groupRows.push([label, d.label, k, gp?.[k] ?? 0, ga?.[k] ?? 0]));
    });
    cfg.filter(isCross).forEach((d) => {
      [["this period", inPeriod_], ["to date", toDate_]].forEach(([when, r]) => {
        const t = gridTable(cfg, d, r.dims[d.key]);
        if (t) gridTables.push({ name: `${label}: ${d.label.toLowerCase()}, ${when}`, columns: [{ h: t.corner }, ...t.cols.map((c) => ({ h: c, kind: "num" })), { h: "All", kind: "num" }], rows: [...t.rows.map((r2) => [r2.label, ...r2.cells, r2.total]), ["All", ...t.colTotals, t.total]] });
      });
    });
  });
  const groupTable = { name: "Results by group", columns: [{ h: "Indicator" }, { h: "Breakdown" }, { h: "Group" }, { h: "This period", kind: "num" }, { h: "To date", kind: "num" }], rows: groupRows };
  const groupBlock = groupedCount ? [{ id: "groups-auto", heading: "Results by group", text: [
    `Results are broken down by group (such as sex, age group or location) for ${plural(groupedCount, "indicator", "indicators")}; see the tables below.`,
    "The group figures count approved values that include a breakdown.",
    uncovered ? `${plural(uncovered, "approved value in this period has", "approved values in this period have")} no breakdown, so for those indicators the groups add up to less than the total.` : "",
  ].filter(Boolean).join(" ") }] : [];

  const msThis = ms.filter((m) => m.period === per.n).sort((a, b) => (a.slot === b.slot ? a.sort - b.sort : a.slot === "required" ? -1 : 1));
  const indName = (m) => { const i = inds.find((x) => x.id === m.indicator_id); return i ? `${i.code ? i.code + " " : ""}${i.name}` : m.indicator_code === "General" ? "General (whole project)" : m.indicator_code; };
  const planned = (n) => work.filter((w) => (w.periods || []).includes(n));
  const doing = planned(per.n);
  const risks = work.filter((w) => w.risk && w.risk.trim()).sort((a, b) => byCode(a.ref, b.ref));

  const donorName = donor?.name || p.donor || "Donor";
  const place = [p.sites, p.region, p.country].filter(Boolean).join(", ");
  const sections = [
    { id: "details", title: "Report details", blocks: [{ id: "intro", text: [
      `${donorName} progress report for ${p.name} (${p.code})${p.grant_number ? `, grant ${p.grant_number}` : ""}.`,
      `Reporting period: ${per.label}, ${fmtDay(per.start)} to ${fmtDay(per.end)}.${p.start_date && p.end_date ? ` The project runs from ${fmtDay(p.start_date)} to ${fmtDay(p.end_date)}.` : ""}`,
      [manager?.full_name ? `Project manager: ${manager.full_name}.` : "", p.partners ? `Implementing partners: ${p.partners}.` : "", place ? `Where: ${place}.` : "", p.target_group ? `Target group: ${p.target_group}.` : ""].filter(Boolean).join(" "),
    ].filter(Boolean).join("\n\n") }], tables: [] },
    { id: "summary", title: "Summary of progress", blocks: [
      { id: "headline", heading: "Headline results", text: scored.length
        ? [`In ${per.label}, ${plural(scored.length, "indicator was", "indicators were")} reported on. ${withTargets.length ? `Against this period's targets, average achievement was ${avgPeriod}%: ${withTargets.filter((x) => x.status === "On track").length} on track, ${withTargets.filter((x) => x.status === "At risk").length} at risk and ${withTargets.filter((x) => x.status === "Behind").length} behind.` : "No targets have been set for this period, so achievement is shown against the life-of-project targets only."}`,
           periodApproved.length ? `${plural(periodApproved.length, "approved value supports", "approved values support")} these figures.` : "No approved values fall in this period yet."].join(" ")
        : "No indicators have been set up for this project yet, so results cannot be reported." },
      write("summary-comment", "Key achievements and issues", "In your own words: the most important results of this period, and anything the donor should know."),
    ], tables: [] },
    { id: "results", title: "Progress against targets", blocks: [
      { id: "basis", text: `Figures use approved data only. "This period" counts values for ${fmtDay(per.start)} to ${fmtDay(per.end)}; "to date" counts everything approved from the start of the project to ${fmtDay(per.end)}. How each indicator is counted (running total, latest value or average) follows its setup.` },
      ...resultBlocks,
      ...groupBlock,
      write("analysis", "Analysis of progress", "What explains the overall picture? What worked, what did not, and what changed?"),
      ...variance,
    ], tables: [indicatorTable, groupTable, ...gridTables] },
    { id: "milestones", title: "Milestones for this period", blocks: [
      { id: "milestones-auto", text: msThis.length ? `${plural(msThis.length, "milestone is", "milestones are")} set for ${per.label}.` : `No milestones are set for ${per.label}.` },
      write("milestones-comment", "Progress on milestones", "Say which milestones were met and which were not, and why."),
    ], tables: [{ name: `Milestones for ${per.label}`, columns: [{ h: "Indicator" }, { h: "Milestone" }, { h: "Type" }, { h: "Means of verification" }], rows: msThis.map((m) => [indName(m), m.milestone, m.slot === "required" ? "Required" : "Optional", m.means_of_verification || ""]) }] },
    { id: "activities", title: "Activities", blocks: [
      { id: "activities-auto", text: doing.length ? `${plural(doing.length, "workplan item is", "workplan items are")} planned for ${per.label}.` : `No workplan items are planned for ${per.label}.` },
      write("activities-comment", "Activities carried out", "Describe what was done, with whom and where. Mention planned activities that were not carried out."),
    ], tables: [{ name: `Planned for ${per.label}`, columns: [{ h: "Ref" }, { h: "Activity" }, { h: "Type" }, { h: "Responsible" }], rows: doing.map((w) => [w.ref || "", w.activity || w.description || "", WORK[w.section] || w.section || "", [w.person, w.organisation].filter(Boolean).join(", ")]).sort((a, b) => byCode(a[0], b[0])) }] },
    { id: "quality", title: "Data quality and verification", blocks: [{ id: "quality-auto", text: [
      periodApproved.length ? `${plural(periodApproved.length, "approved value", "approved values")} fall in this period, of which ${periodApproved.filter((v) => evidenceOn.has(v.id)).length} (${Math.round((periodApproved.filter((v) => evidenceOn.has(v.id)).length / periodApproved.length) * 100)}%) have evidence attached.` : "No approved values fall in this period.",
      waitingInPeriod || returnedInPeriod ? `Not counted in this report: ${waitingInPeriod} value(s) still waiting for review and ${returnedInPeriod} returned for correction.` : "Nothing for this period is waiting for review or correction.",
      isLocked ? `This period was signed off and locked${lock.locked_by_name ? ` by ${lock.locked_by_name}` : ""} on ${new Date(lock.locked_at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}, so these figures cannot change.${lock.signoff_note ? ` Sign-off note: ${lock.signoff_note}` : ""}` : "This period has not been signed off and locked yet, so the figures may still change. Lock it on the Approvals page before sending the report.",
    ].join(" ") }], tables: [] },
    { id: "challenges", title: "Challenges, risks and lessons", blocks: [
      { id: "risks-auto", text: [
        riskSentence(rl.risks),
        risks.length ? `${plural(risks.length, "risk is", "risks are")} recorded against workplan activities, with the mitigation planned for each (table below).` : "",
        !liveRisks.length && !risks.length ? "No risks have been recorded for this project." : "",
      ].filter(Boolean).join(" ") },
      write("challenges", "Challenges", "What slowed or blocked the work in this period, and how did the team respond?"),
      write("lessons", "Lessons learned", "What worked well, and what would you do differently?"),
      write("adaptations", "Changes to the plan", "Did the context change? Were activities, targets or budgets adjusted, and did the donor approve it?"),
    ], tables: [
      { name: "Risk register", columns: RISK_COLUMNS, rows: registerRows(liveRisks, rl.names) },
      { name: "Risks and mitigation", columns: [{ h: "Activity" }, { h: "Risk" }, { h: "Mitigation" }], rows: risks.map((w) => [w.ref || w.activity || "", w.risk, w.mitigation || ""]) },
      { name: `Lessons learned in ${per.label}`, columns: LESSON_COLUMNS, rows: lessonRows(rl.learning) },
      { name: `Changes made to the plan in ${per.label}`, columns: DECISION_COLUMNS, rows: decisionRows(rl.learning) },
    ] },
  ];

  if (canSeeCosts) {
    const money = (n) => `${p.currency || donor?.currency || ""} ${num(n)}`.trim();
    // converted to the project's currency when the requisition was made in another one
    const lines = (r) => sum((r.requisition_lines || []).map((l) => l.amount)) * (Number(r.exchange_rate) || 1);
    const okReqs = reqs.filter((r) => r.status === "approved");
    const inReqs = okReqs.filter((r) => inPeriod(r.created_at, per));
    const toDate = okReqs.filter((r) => String(r.created_at).slice(0, 10) <= per.end);
    const slice = (k) => (b) => Number(b.amounts?.[k] || 0);
    const bySection = Object.entries(SECTION).map(([k, label]) => [label, sum(budget.filter((b) => b.section === k).map(slice(per.n - 1))), sum(budget.filter((b) => b.section === k).map((b) => sum(b.amounts || [])))]).filter(([, a, b]) => a > 0 || b > 0);
    const planThis = sum(budget.map(slice(per.n - 1)));
    sections.push({
      id: "finance", title: "Financial summary", blocks: [
        { id: "finance-auto", text: [
          budget.length ? `Budget planned for ${per.label}: ${money(planThis)}. Total budget lines: ${money(sum(budget.map((b) => sum(b.amounts || []))))}.` : "No budget lines have been entered for this project.",
          `Approved requisitions raised in this period total ${money(sum(inReqs.map(lines)))} (${inReqs.length}); to date ${money(sum(toDate.map(lines)))} (${toDate.length}).`,
        ].join(" "), hint: "Requisitions are requests for travel and activity costs, not the full record of spending. Replace this with actual expenditure from the finance records if the donor expects it." },
        write("finance-comment", "Financial commentary", "Explain any under- or over-spending against the budget and any reallocations."),
      ],
      tables: bySection.length ? [{ name: `Budget by section`, columns: [{ h: "Budget section" }, { h: `Planned ${per.label}`, kind: "money" }, { h: "Planned total", kind: "money" }], rows: [...bySection, ["Total", sum(bySection.map((r) => r[1])), sum(bySection.map((r) => r[2]))]] }] : [],
    });
  }

  const nextMs = next ? ms.filter((m) => m.period === next.n).length : 0;
  sections.push({
    id: "forward", title: "Next period", blocks: [
      { id: "next-auto", text: next ? `${next.label} runs from ${fmtDay(next.start)} to ${fmtDay(next.end)}. ${plural(planned(next.n).length, "workplan item is", "workplan items are")} planned${nextMs ? ` and ${plural(nextMs, "milestone is", "milestones are")} set` : ""}.${scored.filter((x) => x.status === "Behind").length ? ` Indicators needing most attention: ${scored.filter((x) => x.status === "Behind").slice(0, 5).map((x) => x.i.name).join("; ")}.` : ""}` : "This is the last reporting period of the project." },
      write("next-plans", "Plans for the next period", "What will be done next, and what support or decisions do you need from the donor?"),
      write("story", "Case study or story of change", "Optional: a short story that shows the difference the project made. Do not include names or details that could identify a person without their consent."),
    ], tables: [],
  });

  const donorLabel = donor?.name || p.donor || "Donor";
  return {
    kind: "narrative",
    donor: { projectId: id, period: per.n, start: per.start, end: per.end, status: draft?.status || null, updatedAt: draft?.updated_at || null, locked: isLocked },
    title: `${donorLabel} progress report: ${p.name}, ${per.label}`,
    filters: [["Project", `${p.code} ${p.name}`.trim()], ["Period", `${per.label}: ${fmtDay(per.start)} to ${fmtDay(per.end)}`], ["Period status", isLocked ? "Signed off and locked" : "Not locked yet"]],
    kpis: [
      { label: "Indicators", value: scored.length },
      { label: "Average achievement (period)", value: avgPeriod == null ? "No period targets" : `${avgPeriod}%` },
      { label: "On track", value: count("On track") }, { label: "At risk", value: count("At risk") }, { label: "Behind", value: count("Behind") },
      { label: "Approved values", value: periodApproved.length },
    ],
    note: isLocked ? "Built from approved data in a signed-off, locked period." : "Built from approved data. This period is not locked yet, so figures may still change.",
    sections,
    tables: sections.flatMap((s) => s.tables).filter((t) => t.rows.length),
  };
}

// Save the narrative boxes (those marked save: true) with the draft for this project and period.
export async function saveDonorDraft(meta, sections, status = "draft") {
  const content = {};
  sections.forEach((s) => s.blocks.forEach((b) => { if (b.save && b.text.trim()) content[b.id] = b.text; }));
  const { error } = await supabase.from("donor_report_drafts").upsert(
    { project_id: meta.projectId, period: meta.period, period_start: meta.start, period_end: meta.end, content, status },
    { onConflict: "project_id,period" },
  );
  return error ? error.message : null;
}
