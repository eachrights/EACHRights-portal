import { supabase } from "../supabaseClient";
import { currentValue } from "./indicators";
import { bandOf } from "./dashboardData";
import { fetchAll } from "./reports.js";
import { periodEnd } from "./gcal";
import {
  loadRiskLearning, riskSentence, learningSentence, lessonRows, decisionRows, LESSON_COLUMNS, DECISION_COLUMNS,
  scoreOf, bandOf as riskBand, BAND_LABEL, STATUS as RISK_STATUS,
} from "./risks.js";
import {
  BOARD_STATUS, BOARD_RULE_TEXT, PACE_TEXT, milestoneProgress, pooledProgress, spendPosition, programmeOf, sortProgrammes,
  periodMonthsOf, isoDay,
} from "./boardRules";

// The board's Secretariat update, drafted from what is in the portal: milestone results (the board's status rule),
// approved indicator data, recorded spending against time elapsed, risks and the learning log. Parts the portal does not
// hold (UPR coordination, fundraising, HR ...) are left as blank boxes for the Executive Director to write.
// Same shape as the project narrative, so the Reports page can edit it and download it as Word.

const sum = (list) => list.reduce((s, x) => s + Number(x || 0), 0);
const r2 = (n) => Math.round(Number(n) * 100) / 100;
const num = (n) => Number(n).toLocaleString("en-GB", { maximumFractionDigits: 2 });
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;
const optional = (p) => p.catch(() => []);
const fmtDate = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "");
const nextDay = (iso) => new Date(Date.parse(`${iso}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);
const bullets = (lines, max = 12) => (lines.length > max ? [...lines.slice(0, max), `• …and ${lines.length - max} more.`] : lines).join("\n");
const PEOPLE = /people|persons?|participants?|individuals?|members?|officials?|stakeholders?|duty|journalists?|children|girls|women|youth|cso|learners|teachers/i;
const IND_STATUS = { on_track: "On track", at_risk: "At risk", behind: "Behind", no_data: "No approved data" };

// Dates a reporting period covers, counted from the project's start date.
function spanOf(project, months, n) {
  const end = periodEnd(project.start_date, n, months);
  const start = n === 1 ? String(project.start_date).slice(0, 10) : nextDay(periodEnd(project.start_date, n - 1, months));
  return { start, end };
}

export async function secretariatReport(f, { canSeeCosts, donors = [] }) {
  const today = isoDay();
  const from = f.from || `${today.slice(0, 4)}-01-01`;
  const to = f.to || today;
  if (to < from) throw new Error("The end date is before the start date.");
  const asOf = to < today ? to : today;

  let q = supabase.from("projects").select("*").order("code");
  if (f.projectId) q = q.eq("id", f.projectId);
  else if (f.projectIds) q = q.in("id", f.projectIds);   // the programme chosen in the bar
  const { data: allProjects, error } = await q;
  if (error) throw new Error(error.message);
  // projects running at any time in the reporting period
  const projects = (allProjects || []).filter((p) => (!p.start_date || p.start_date <= to) && (!p.end_date || p.end_date >= from));
  if (!projects.length) throw new Error("No projects were running in this period (or you cannot see any).");
  const ids = projects.map((p) => p.id);

  const milestonesQ = async () => {
    const r = await supabase.from("milestones").select("id, project_id, period, slot, milestone, indicator_id, status, status_note").in("project_id", ids).order("period");
    if (!r.error) return r.data || [];
    const old = await supabase.from("milestones").select("id, project_id, period, slot, milestone, indicator_id").in("project_id", ids).order("period"); // before schema_v42
    return old.data || [];
  };
  const [inds, vals, mss, lines, acts, learnPer] = await Promise.all([
    fetchAll(() => supabase.from("indicators").select("id, project_id, code, name, unit, target, aggregation").in("project_id", ids).order("id")),
    fetchAll(() => supabase.from("indicator_values").select("id, indicator_id, period, value, status").eq("status", "approved").gte("period", from).lte("period", to).order("id")),
    milestonesQ(),
    canSeeCosts ? optional(fetchAll(() => supabase.from("budget_lines").select("id, project_id, section, amounts").in("project_id", ids).order("id"))) : [],
    canSeeCosts ? optional(fetchAll(() => supabase.from("budget_actuals").select("id, project_id, amount, spent_on").in("project_id", ids).order("id"))) : [],
    Promise.all(projects.map((p) => loadRiskLearning(p.id, { from, to }))),
  ]);
  const names = Object.assign({}, ...learnPer.map((x) => x.names));
  const indName = Object.fromEntries(inds.map((i) => [i.id, i.name]));

  // ---- per project ----
  const rows = projects.map((p, k) => {
    const months = periodMonthsOf(p, donors);
    const myInds = inds.filter((i) => i.project_id === p.id).map((i) => {
      const cur = currentValue(i, vals.filter((v) => v.indicator_id === i.id));
      const pct = i.target && cur != null ? Math.round((cur / i.target) * 100) : null;
      return { i, cur, pct, band: bandOf(pct) };
    });
    const myMs = mss.filter((m) => m.project_id === p.id);
    const board = milestoneProgress(myMs, p, months, asOf);
    const planned = r2(sum(lines.filter((l) => l.project_id === p.id).flatMap((l) => l.amounts || [])));
    const mine = acts.filter((a) => a.project_id === p.id);
    const spent = r2(sum(mine.filter((a) => a.spent_on <= asOf).map((a) => a.amount)));
    const pos = spendPosition({ planned, spent, start: p.start_date, end: p.end_date, asOf });
    return { p, months, programme: programmeOf(p), inds: myInds, ms: myMs, board, planned, spent, recorded: mine.length > 0, pos, rl: learnPer[k] };
  });
  // Programmes in the order kept under Projects > Programmes (schema_v47); before that exists the built-in order is used.
  const progRes = await supabase.from("programmes").select("name").order("sort_order").order("name");
  const progOrder = progRes.error ? [] : (progRes.data || []).map((x) => x.name);
  const programmes = sortProgrammes(rows.map((r) => r.programme), progOrder.length ? progOrder : undefined);
  const group = (name) => rows.filter((r) => r.programme === name);
  const sameCurrency = (list) => new Set(list.filter((r) => r.planned > 0).map((r) => r.p.currency)).size <= 1;
  const cur0 = (list) => list.find((r) => r.planned > 0)?.p.currency || "";

  // programme-level figures
  const prog = programmes.map((name) => {
    const g = group(name);
    const board = pooledProgress(g.map((r) => r.board));
    const withSpend = g.filter((r) => r.recorded && r.planned > 0);
    const planned = sum(withSpend.map((r) => r.planned)), spent = sum(withSpend.map((r) => r.spent));
    const timeW = planned > 0 ? Math.round(sum(withSpend.map((r) => r.planned * (r.pos.time ? r.pos.time.pct : 0))) / planned) : null;
    const pctSpent = planned > 0 && sameCurrency(withSpend) ? Math.round((spent / planned) * 100) : null;
    const gap = pctSpent != null && timeW != null ? pctSpent - timeW : null;
    const inds = g.flatMap((r) => r.inds);
    const onTarget = inds.filter((x) => x.pct != null && x.pct >= 75).length;
    return { name, g, board, planned, spent, pctSpent, timeW, gap, inds, onTarget, withSpend };
  });
  const count = (s) => prog.filter((x) => x.board.status === s).length;
  const status = (x) => BOARD_STATUS[x.board.status].label;
  const cell = (x) => (x.board.due ? `${x.board.achieved} of ${x.board.due} (${x.board.pct}%)` : "None due yet");

  // ---- 1. Executive summary ----
  const donorsList = [...new Set(projects.map((p) => p.donor).filter(Boolean))];
  const overview = [
    `Reporting period: ${fmtDate(from)} to ${fmtDate(to)}.`,
    `During this period we implemented ${plural(projects.length, "project", "projects")}${donorsList.length ? `, funded by ${donorsList.join(", ")}` : ""}.`,
    prog.some((x) => x.board.due)
      ? `By the board's status rule, ${count("on_track")} of ${prog.length} programmes are on track, ${count("at_risk")} at risk and ${count("delayed")} delayed. ${prog.filter((x) => x.board.status === "delayed").length ? `Delayed: ${prog.filter((x) => x.board.status === "delayed").map((x) => x.name).join("; ")}.` : ""}`
      : "No milestones have fallen due yet, so no programme status can be given. Mark milestone results on each project's Milestones tab.",
  ].filter(Boolean).join(" ");

  let finText = "";
  if (!canSeeCosts) finText = "";
  else {
    const rec = rows.filter((r) => r.recorded && r.planned > 0);
    if (!rec.length) finText = "No spending has been recorded in the portal yet. Record it on each project's Spending tab, or write the financial position from the finance records.";
    else if (!sameCurrency(rec)) finText = rec.map((r) => `${r.p.code}: ${r.pos.pctSpent}% of budget spent against ${r.pos.time ? `${r.pos.time.pct}% of time elapsed` : "an unknown share of time"}.`).join(" ");
    else {
      const planned = sum(rec.map((r) => r.planned)), spent = sum(rec.map((r) => r.spent));
      const timeW = Math.round(sum(rec.map((r) => r.planned * (r.pos.time?.pct || 0))) / planned);
      const pct = Math.round((spent / planned) * 100);
      finText = `As at ${fmtDate(asOf)}, ${pct}% of the budget (${cur0(rec)} ${num(spent)} of ${num(planned)}) has been spent against ${timeW}% of project time elapsed${rec.length < rows.filter((r) => r.planned > 0).length ? `, for the ${rec.length} projects with recorded spending` : ""}.`;
    }
  }

  const sections = [{
    id: "summary", title: "1. Executive summary",
    blocks: [
      { id: "overview", heading: "Overview", text: overview },
      { id: "win", heading: "Biggest win", text: "", placeholder: "For example, a national or county government adopting a recommendation or policy position EACHRights advocated for.", hint: "Written by people. Blank boxes are left out." },
      { id: "concern", heading: "Biggest concern", text: "", placeholder: "For example, a funding gap on a project or a delayed activity in an ASAL county." },
      ...(canSeeCosts ? [{ id: "finance", heading: "Financial position", text: finText, hint: "Worked out from spending recorded on each project's Spending tab, against the share of project time elapsed." }] : []),
    ],
    tables: [{
      name: "Projects in this period",
      columns: [{ h: "Project" }, { h: "Donor" }, { h: "Programme" }, { h: "Thematic area" }, { h: "Where" }, { h: "Dates" }],
      rows: rows.map((r) => [`${r.p.code} ${r.p.name}`.trim(), r.p.donor || "", r.programme, r.p.theme || "", [r.p.region, r.p.sites].filter(Boolean).join(": ") || r.p.country || "", [r.p.start_date, r.p.end_date].filter(Boolean).map(fmtDate).join(" to ")]),
    }],
  }];

  // ---- 2. Programme performance dashboard ----
  sections.push({
    id: "dashboard", title: "2. Programme performance dashboard",
    blocks: [{ id: "key", heading: "Status key", text: `${BOARD_RULE_TEXT} A programme's status counts the required milestones of its projects that have fallen due as at ${fmtDate(asOf)}; one still pending after its period ended counts as not achieved.` }],
    tables: [
      {
        name: "Programmes",
        columns: [{ h: "Programme" }, { h: "Status", kind: "status" }, { h: "Milestones achieved" }, ...(canSeeCosts ? [{ h: "Budget spent", kind: "pct" }, { h: "Time elapsed", kind: "pct" }] : []), { h: "Indicators at 75%+" }],
        rows: prog.map((x) => [x.name, status(x), cell(x), ...(canSeeCosts ? [x.pctSpent ?? "", x.timeW ?? ""] : []), x.inds.length ? `${x.onTarget} of ${x.inds.length}` : ""]),
      },
      {
        name: "Projects",
        columns: [{ h: "Project" }, { h: "Programme" }, { h: "Status", kind: "status" }, { h: "Milestones achieved" }, ...(canSeeCosts ? [{ h: "Planned", kind: "money" }, { h: "Spent", kind: "money" }, { h: "Budget spent", kind: "pct" }, { h: "Time elapsed", kind: "pct" }, { h: "Pace" }] : [])],
        rows: rows.map((r) => [r.p.code, r.programme, BOARD_STATUS[r.board.status].label, r.board.due ? `${r.board.achieved} of ${r.board.due} (${r.board.pct}%)` : "None due yet",
          ...(canSeeCosts ? [r.planned || "", r.recorded ? r.spent : "", r.recorded ? r.pos.pctSpent ?? "" : "", r.pos.time ? r.pos.time.pct : "", r.recorded && r.pos.pace ? { ahead: "Ahead of time", behind: "Behind time", in_line: "In line" }[r.pos.pace] : r.planned ? "Not recorded" : ""] : [])]),
      },
    ],
  });

  // ---- 3. Programme updates (one section per programme) ----
  prog.forEach((x, idx) => {
    const g = x.g;
    const delivered = [], next = [], trouble = [];
    const spans = [];
    g.forEach((r) => r.ms.filter((m) => (m.slot || "required") === "required").forEach((m) => {
      const { start, end } = r.p.start_date ? spanOf(r.p, r.months, Number(m.period)) : { start: null, end: null };
      const label = `${g.length > 1 ? `${r.p.code} ` : ""}P${m.period}: ${m.milestone}${indName[m.indicator_id] ? ` (${indName[m.indicator_id]})` : ""}`;
      const overlaps = start && end && start <= to && end >= from;
      if ((m.status || "pending") === "achieved" && (overlaps || !start)) delivered.push(`• ${label}${m.status_note ? ` – ${m.status_note}` : ""}`);
      if ((m.status || "pending") === "not_achieved" || ((m.status || "pending") === "pending" && end && end <= asOf)) trouble.push(`• ${label} was not achieved${m.status_note ? `: ${m.status_note}` : (m.status || "pending") === "pending" ? " (period ended, result not marked)" : ""}.`);
      if ((m.status || "pending") === "pending" && end && end > asOf) spans.push({ end, text: `• ${label}` });
    }));
    spans.sort((a, b) => a.end.localeCompare(b.end)).slice(0, 8).forEach((s) => next.push(s.text));
    x.inds.filter((y) => y.band === "behind" && y.pct != null).sort((a, b) => a.pct - b.pct).slice(0, 5).forEach((y) => trouble.push(`• ${y.i.name} is at ${y.pct}% of its target.`));
    g.forEach((r) => r.rl.risks.filter((k) => k.status !== "closed" && (k.status === "occurred" || scoreOf(k) >= 10)).slice(0, 3).forEach((k) => trouble.push(`• Risk ${k.ref_no}: ${k.title} (${BAND_LABEL[riskBand(scoreOf(k))]}${k.status === "occurred" ? ", has happened" : ""}).`)));

    const reach = x.inds.filter((y) => y.cur != null && PEOPLE.test(`${y.i.unit || ""} ${y.i.name}`)).slice(0, 8)
      .map((y) => `• ${y.i.name}: ${num(y.cur)}${y.i.unit && y.i.unit !== "%" ? ` ${y.i.unit}` : y.i.unit === "%" ? "%" : ""}`);

    sections.push({
      id: `prog-${idx}`, title: `3.${idx + 1} ${x.name}`,
      blocks: [
        { id: "intro", heading: "Introduction (headline of progress)", text: `${x.name} had ${plural(g.length, "project", "projects")} in this period: ${g.map((r) => r.p.name).join("; ")}. ${x.board.due ? `${x.board.achieved} of ${x.board.due} due milestones have been achieved (${x.board.pct}%), so the programme is ${status(x).toLowerCase()} by the board's rule.` : "No milestones have fallen due yet."}` },
        { id: "delivered", heading: "Planned and delivered", text: bullets(delivered), placeholder: "Milestones marked achieved for this period appear here. Add what else was planned and delivered." },
        { id: "reach", heading: "Reach", text: reach.length ? `Approved data for the period:\n${bullets(reach)}` : "", placeholder: "For example, number of duty bearers engaged, community members reached, counties covered." },
        { id: "challenge", heading: "Challenge", text: bullets(trouble), placeholder: "What slowed or blocked the work, and how did the team respond?" },
        { id: "next", heading: "Next period", text: bullets(next, 6), placeholder: "Two or three priority activities." },
      ],
      tables: [{
        name: `Indicator results: ${x.name}`,
        columns: [{ h: "Project" }, { h: "Code" }, { h: "Indicator" }, { h: "Unit" }, { h: "Target", kind: "num" }, { h: "Achieved in period", kind: "num" }, { h: "% of target", kind: "pct" }, { h: "Status", kind: "status" }],
        rows: g.flatMap((r) => r.inds.map((y) => [r.p.code, y.i.code || "", y.i.name, y.i.unit || "", y.i.target ?? "", y.cur ?? "", y.pct ?? "", IND_STATUS[y.band]])),
      }],
    });
  });

  // ---- 4. UPR coordination (not held in the portal) ----
  sections.push({
    id: "upr", title: "4. UPR Kenya coordination",
    blocks: [
      { id: "coalition", heading: "Coalition engagement", text: "", placeholder: "Number of meetings or clusters convened across Civil and Political Rights; Economic, Social and Cultural Rights; and Group Rights.", hint: "The portal does not record UPR coordination yet, so this section is written by hand." },
      { id: "advocacy", heading: "Advocacy", text: "", placeholder: "Submissions or engagements with State agencies on implementation, including the mid-term report process." },
      { id: "membership", heading: "Membership", text: "", placeholder: "How many of the member NGOs are actively participating." },
      { id: "constraints", heading: "Challenges and constraints", text: "", placeholder: "For example, limited funding for coalition coordination." },
      { id: "upr-next", heading: "Next period", text: "", placeholder: "Two or three priority activities." },
    ], tables: [],
  });

  // ---- 5. Institutional growth ----
  const allInds = rows.flatMap((r) => r.inds);
  const withData = allInds.filter((y) => y.cur != null).length;
  const budgeted = rows.filter((r) => r.planned > 0);
  sections.push({
    id: "institutional", title: "5. Institutional growth and sustainability",
    blocks: [
      { id: "fundraising", heading: "Fundraising and resource mobilisation", text: "", placeholder: "Proposals submitted, funds secured, progress on diversifying beyond development partners." },
      { id: "finsys", heading: "Finance systems and internal controls", text: canSeeCosts && budgeted.length ? `${budgeted.filter((r) => r.recorded).length} of ${budgeted.length} projects with a budget have spending recorded in the portal.` : "", placeholder: "Audit status, budget utilisation, any control findings." },
      { id: "hr", heading: "Human resources", text: "", placeholder: "Vacancies, recruitments, staff capacity-building held." },
      { id: "mel", heading: "Monitoring, evaluation and learning", text: allInds.length ? `${plural(projects.length, "project has", "projects have")} a results framework in the portal with ${plural(allInds.length, "indicator", "indicators")}; ${withData} (${Math.round((withData / allInds.length) * 100)}%) have approved data in this period.` : "", placeholder: "Indicator framework status, data collection and reporting templates, learning events." },
      { id: "comms", heading: "Communication and visibility", text: "", placeholder: "Media, publications, social media reach." },
      { id: "compliance", heading: "Risk, compliance and data security", text: "", placeholder: "Compliance filings, data protection measures." },
    ], tables: [],
  });

  // ---- 6. Risks and mitigation ----
  const code = Object.fromEntries(projects.map((p) => [p.id, p.code]));
  const live = rows.flatMap((r) => r.rl.risks.filter((k) => k.status !== "closed"));
  const byScore = [...live].sort((a, b) => scoreOf(b) - scoreOf(a));
  sections.push({
    id: "risks", title: "6. Risks and mitigation",
    blocks: [{ id: "risks", text: live.length ? riskSentence(live) : "No open risks are recorded in the risk register for these projects.", hint: "Add the strategic risks that are not tied to a project (for example loss of funding) to the register, so they appear here." }],
    tables: [{
      name: "Open risks",
      columns: [{ h: "Project" }, { h: "Ref" }, { h: "Risk" }, { h: "Rating", kind: "status" }, { h: "Owner" }, { h: "Status" }, { h: "Mitigation" }],
      rows: byScore.map((k) => [code[k.project_id] || "", k.ref_no, k.title, BAND_LABEL[riskBand(scoreOf(k))], names[k.owner_id] || "", RISK_STATUS[k.status], k.mitigation || ""]),
    }],
  });

  // ---- 7. Lessons, priorities and decisions ----
  const learning = rows.flatMap((r) => r.rl.learning);
  const overdue = sum(rows.map((r) => r.board.overdue + r.board.notAchieved));
  sections.push({
    id: "lessons", title: "7. Lessons, priorities and decisions requested",
    blocks: [
      { id: "lessons", heading: "Lessons learned", text: learningSentence(learning), placeholder: "What worked well, what would you do differently?" },
      { id: "priorities", heading: "Priorities for next period", text: [
        prog.filter((x) => x.board.status === "delayed" || x.board.status === "at_risk").length ? `Programmes needing attention: ${prog.filter((x) => x.board.status === "delayed" || x.board.status === "at_risk").map((x) => `${x.name} (${status(x).toLowerCase()})`).join("; ")}.` : "",
        overdue ? `${plural(overdue, "milestone was", "milestones were")} not achieved and ${overdue === 1 ? "needs" : "need"} a plan.` : "",
      ].filter(Boolean).join(" "), placeholder: "The top two or three priorities." },
      { id: "decisions", heading: "Decisions requested from the Board", text: "", placeholder: "For example, approve the 2027 budget; support in resource mobilisation, referrals and linkages." },
      { id: "noting", heading: "For noting", text: "", placeholder: "Policy, staffing or audit items that need no decision." },
    ],
    tables: [
      { name: "Lessons learned", columns: LESSON_COLUMNS, rows: lessonRows(learning) },
      { name: "Adaptive management decisions", columns: DECISION_COLUMNS, rows: decisionRows(learning) },
    ],
  });

  const kpiSpend = (() => {
    const rec = rows.filter((r) => r.recorded && r.planned > 0);
    if (!canSeeCosts || !rec.length || !sameCurrency(rec)) return [];
    const planned = sum(rec.map((r) => r.planned)), spent = sum(rec.map((r) => r.spent));
    return [{ label: "Budget spent", value: `${Math.round((spent / planned) * 100)}%` }, { label: "Time elapsed", value: `${Math.round(sum(rec.map((r) => r.planned * (r.pos.time?.pct || 0))) / planned)}%` }];
  })();
  return {
    kind: "narrative",
    title: `Secretariat update: ${fmtDate(from)} to ${fmtDate(to)}`,
    filters: [["Reporting period", `${fmtDate(from)} to ${fmtDate(to)}`], ["Figures as at", fmtDate(asOf)], ["Projects", f.projectId ? `${projects[0].code} only` : f.programmeName ? `${f.programmeName}: ${projects.length} running` : `All ${projects.length} running`]],
    kpis: [{ label: "Programmes", value: prog.length }, { label: "On track", value: count("on_track") }, { label: "At risk", value: count("at_risk") }, { label: "Delayed", value: count("delayed") }, ...kpiSpend],
    sections,
  };
}
