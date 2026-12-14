import { supabase } from "../supabaseClient";
import { currentValue } from "./indicators";
import { bandOf } from "./dashboardData";
import { fetchAll } from "./reports.js";
import { rollup } from "./programmeRollup.js";
import { fmtDay } from "./periods.js";
import {
  BOARD_STATUS, BOARD_RULE_TEXT, PACE_TEXT, milestoneProgress, pooledProgress, spendPosition, periodMonthsOf, isoDay,
} from "./boardRules.js";
import { loadRiskLearning, scoreOf, bandOf as riskBand, BAND_LABEL as RISK_BAND, STATUS as RISK_STATUS, isClosed, lessonRows, decisionRows, LESSON_COLUMNS, DECISION_COLUMNS } from "./risks.js";

// Programme reports, built from what the portal already holds for the projects of a programme:
//   programmeReport    one programme, written up as a narrative (editable, downloads as Word or Excel)
//   programmeScorecard every programme side by side, as tables (downloads as Excel)
// Same shapes as the other reports, so the Reports page shows, prints and signs them like the rest.
// The database decides what each person may see, so a report only ever holds what they can open.

const sum = (list) => list.reduce((s, x) => s + Number(x || 0), 0);
const r2 = (n) => Math.round(Number(n) * 100) / 100;
const num = (n) => Number(n).toLocaleString("en-GB", { maximumFractionDigits: 2 });
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;
const optional = (p) => p.catch(() => []);
const byCode = (a, b) => String(a || "").localeCompare(String(b || ""), undefined, { numeric: true });
const longDate = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "");
const IND_BAND = { on_track: "On track", at_risk: "At risk", behind: "Behind", no_data: "No approved data" };
const chunk = (list, n) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };

// Everything measured for a set of projects, worked out once so both reports agree with each other and with the project pages.
async function gather(projects, { from, to, asOf, canSeeCosts, donors }) {
  const ids = projects.map((p) => p.id);
  const empty = { rows: [], inds: [], cur: {} };
  if (!ids.length) return empty;

  const inds = await fetchAll(() => supabase.from("indicators").select("id, project_id, code, name, unit, target, aggregation, programme_indicator_id").in("project_id", ids).order("id"));
  const indIds = inds.map((i) => i.id);
  const readValues = async (status) => {
    const out = [];
    for (const part of chunk(indIds, 100)) {
      out.push(...await fetchAll(() => {
        let q = supabase.from("indicator_values").select("id, indicator_id, period, value, status").eq("status", status).in("indicator_id", part).order("id");
        if (status === "approved") { if (from) q = q.gte("period", from); if (to) q = q.lte("period", to); }
        return q;
      }));
    }
    return out;
  };
  const milestones = async () => {
    const r = await supabase.from("milestones").select("id, project_id, period, slot, milestone, status").in("project_id", ids).order("period");
    if (!r.error) return r.data || [];
    const old = await supabase.from("milestones").select("id, project_id, period, slot, milestone").in("project_id", ids).order("period"); // before schema_v42
    return old.data || [];
  };
  const [vals, waiting, mss, lines, acts, rls, mgrs] = await Promise.all([
    readValues("approved"),
    readValues("submitted"),
    milestones(),
    canSeeCosts ? optional(fetchAll(() => supabase.from("budget_lines").select("id, project_id, section, amounts").in("project_id", ids).order("id"))) : [],
    canSeeCosts ? optional(fetchAll(() => supabase.from("budget_actuals").select("id, project_id, amount, spent_on").in("project_id", ids).order("id"))) : [],
    Promise.all(projects.map((p) => loadRiskLearning(p.id, { from, to }))),
    supabase.from("profiles").select("id, full_name").then((r) => r.data || []),
  ]);
  const who = Object.fromEntries(mgrs.map((m) => [m.id, m.full_name]));
  const cur = Object.fromEntries(inds.map((i) => [i.id, currentValue(i, vals)]));
  const waitingBy = (pid) => waiting.filter((v) => inds.find((i) => i.id === v.indicator_id)?.project_id === pid).length;

  const rows = projects.map((p, k) => {
    const months = periodMonthsOf(p, donors);
    const mine = inds.filter((i) => i.project_id === p.id).map((i) => {
      const c = cur[i.id];
      const pct = i.target && c != null ? Math.round((c / i.target) * 100) : null;
      return { i, cur: c, pct, band: bandOf(pct) };
    });
    const achievement = mine.length ? Math.round(sum(mine.map((x) => (x.pct == null ? 0 : Math.min(100, x.pct)))) / mine.length) : null; // no data counts as 0%, as on the dashboard
    const board = milestoneProgress(mss.filter((m) => m.project_id === p.id), p, months, asOf);
    const planned = r2(sum(lines.filter((l) => l.project_id === p.id).flatMap((l) => l.amounts || [])));
    const spentRows = acts.filter((a) => a.project_id === p.id);
    const spent = r2(sum(spentRows.filter((a) => a.spent_on <= asOf).map((a) => a.amount)));
    const pos = spendPosition({ planned, spent, start: p.start_date, end: p.end_date, asOf });
    const risks = rls[k].risks;
    return {
      p, inds: mine, achievement, board, planned, spent, recorded: spentRows.length > 0, pos, waiting: waitingBy(p.id),
      risks, openRisks: risks.filter((r) => !isClosed(r)), learning: rls[k].learning, names: rls[k].names, manager: who[p.manager_id] || "",
    };
  });
  return { rows, inds, cur, who };
}

const programmeFigures = (rows) => {
  const inds = rows.flatMap((r) => r.inds);
  const scored = inds.map((x) => (x.pct == null ? 0 : Math.min(100, x.pct)));
  const withSpend = rows.filter((r) => r.recorded && r.planned > 0);
  const planned = sum(withSpend.map((r) => r.planned)), spent = sum(withSpend.map((r) => r.spent));
  const sameCurrency = new Set(withSpend.map((r) => r.p.currency)).size <= 1;
  const timeW = planned > 0 ? Math.round(sum(withSpend.map((r) => r.planned * (r.pos.time ? r.pos.time.pct : 0))) / planned) : null;
  const pctSpent = planned > 0 && sameCurrency ? Math.round((spent / planned) * 100) : null;
  const open = rows.flatMap((r) => r.openRisks);
  return {
    indicators: inds.length,
    achievement: scored.length ? Math.round(sum(scored) / scored.length) : null,
    board: pooledProgress(rows.map((r) => r.board)),
    planned, spent, sameCurrency, currency: withSpend[0]?.p.currency || "", pctSpent, timeW,
    gap: pctSpent != null && timeW != null ? pctSpent - timeW : null,
    openRisks: open.length, hotRisks: open.filter((r) => ["high", "critical"].includes(riskBand(scoreOf(r)))).length,
    waiting: sum(rows.map((r) => r.waiting)),
  };
};
const boardCell = (b) => (b.due ? `${b.achieved} of ${b.due} (${b.pct}%)` : "None due yet");
const spendCell = (fg) => (fg.pctSpent != null ? `${fg.pctSpent}%` : "");

async function loadProgrammeBits(programmeIds) {
  let q = supabase.from("programmes").select("*").order("sort_order").order("name");
  if (programmeIds) q = q.in("id", programmeIds);
  const pg = await q;
  if (pg.error) throw new Error("Programmes are not set up yet. Run supabase/schema_v47.sql, then try again.");
  return pg.data || [];
}

// ---- 1. One programme, written up -----------------------------------------------------------------------------------
export async function programmeReport(f, { canSeeCosts, donors = [] }) {
  if (!f.programmeId || f.programmeId === "none") throw new Error("Choose a programme first.");
  const [programme] = await loadProgrammeBits([f.programmeId]);
  if (!programme) throw new Error("That programme could not be found, or you cannot see it.");
  const today = isoDay();
  const asOf = f.to && f.to < today ? f.to : today;
  const periodText = f.from || f.to ? `${f.from ? longDate(f.from) : "the start"} to ${f.to ? longDate(f.to) : "today"}` : "";

  const { data: projectList, error } = await supabase.from("projects").select("*").eq("programme_id", programme.id).order("code");
  if (error) throw new Error(error.message);
  const projects = projectList || [];
  const pids = projects.map((p) => p.id);

  const [outcomes, pinds, nodes, team, people, g] = await Promise.all([
    optional(fetchAll(() => supabase.from("programme_outcomes").select("*").eq("programme_id", programme.id).order("sort_order"))),
    optional(fetchAll(() => supabase.from("programme_indicators").select("*").eq("programme_id", programme.id).order("sort_order"))),
    pids.length ? optional(fetchAll(() => supabase.from("framework_nodes").select("id, project_id, level, code, title, programme_outcome_id").in("project_id", pids).not("programme_outcome_id", "is", null).order("id"))) : [],
    supabase.from("programme_members").select("user_id, role").eq("programme_id", programme.id).then((r) => (r.error ? [] : r.data || [])),
    supabase.from("profiles").select("id, full_name").then((r) => r.data || []),
    gather(projects, { from: f.from, to: f.to, asOf, canSeeCosts, donors }),
  ]);
  const name = (id) => people.find((x) => x.id === id)?.full_name || "";
  const rows = g.rows;
  const fg = programmeFigures(rows);

  // programme indicators: the same roll-up the My programme page uses
  const progInds = pinds.map((pi) => ({ pi, r: rollup(pi, g.inds.filter((i) => i.programme_indicator_id === pi.id), g.cur) }));
  const pctOfInd = (x) => (x.r.pct == null ? null : x.r.pct);
  const outcomeRows = outcomes.map((o) => {
    const mine = progInds.filter((x) => x.pi.programme_outcome_id === o.id);
    const pcts = mine.map(pctOfInd).filter((x) => x != null);
    return [o.code || "", o.title, mine.length, pcts.length ? Math.round(sum(pcts.map((x) => Math.min(100, x))) / pcts.length) : "", nodes.filter((n) => n.programme_outcome_id === o.id).length];
  });
  const indicatorRows = progInds.map(({ pi, r }) => [
    pi.code || "", pi.name, pi.unit, r.value ?? "", r.target ?? "", r.pct ?? "",
    r.value == null ? "No approved data" : r.pct == null ? "No target set" : IND_BAND[bandOf(r.pct)], `${r.reporting} of ${r.linked}`,
  ]);

  // ---- sentences ----
  const status = BOARD_STATUS[fg.board.status].label;
  const overview = [
    `${programme.name}${programme.lead_id ? `, led by ${name(programme.lead_id)},` : ""} has ${plural(projects.length, "project", "projects")} in the portal${periodText ? `. This report covers ${periodText}` : ""}.`,
    projects.length ? `Across ${plural(fg.indicators, "indicator", "indicators")}, average achievement is ${fg.achievement ?? 0}% of target (approved data only).` : "",
    fg.board.due ? `By the board's status rule the programme is ${status.toLowerCase()}: ${fg.board.achieved} of ${fg.board.due} required milestones that have fallen due are achieved (${fg.board.pct}%).` : "No milestones have fallen due yet, so no board status can be given.",
    canSeeCosts && fg.pctSpent != null ? `${fg.pctSpent}% of the budget has been spent against ${fg.timeW ?? "an unknown share of"}% of time elapsed${fg.gap != null ? ` (${fg.gap > 0 ? "+" : ""}${fg.gap} points).` : "."}` : "",
    fg.openRisks ? `${plural(fg.openRisks, "risk is", "risks are")} open${fg.hotRisks ? `, of which ${fg.hotRisks} ${fg.hotRisks === 1 ? "is" : "are"} high or critical` : ""}.` : "No open risks are recorded for these projects.",
    fg.waiting ? `${plural(fg.waiting, "result is", "results are")} waiting for approval.` : "",
  ].filter(Boolean).join(" ");

  const write = (id, heading, placeholder, hint) => ({ id, heading, text: "", placeholder, hint });
  const sections = [];

  sections.push({
    id: "summary", title: "1. Summary",
    blocks: [
      { id: "overview", text: overview },
      write("achievements", "Key achievements", "The most important results of this period, in a few sentences.", "Only people can write this part. Leave it empty to leave it out."),
    ],
    tables: [],
  });

  sections.push({
    id: "goal", title: "2. Programme goal and outcomes",
    blocks: [
      { id: "goal", heading: "Goal", text: programme.goal?.trim() || "No goal has been written for this programme yet. Add it under My programme, Set up programmes." },
    ],
    tables: [
      { name: "Programme outcomes", columns: [{ h: "Code" }, { h: "Outcome" }, { h: "Programme indicators", kind: "num" }, { h: "Average progress", kind: "pct" }, { h: "Project outcomes contributing", kind: "num" }], rows: outcomeRows },
    ],
  });

  sections.push({
    id: "results", title: "3. Programme results",
    blocks: [{
      id: "results", text: progInds.length
        ? `${plural(progInds.length, "programme indicator is", "programme indicators are")} tracked. Each is worked out from the approved values of the project indicators linked to it, so it always agrees with the project pages. A programme target, where none is set, is built from the project targets only when every linked indicator has one.`
        : "No programme indicators have been set up yet. Add them on the Frameworks page and link each project's matching indicator to them.",
    }],
    tables: [
      { name: "Programme indicators", columns: [{ h: "Code" }, { h: "Indicator" }, { h: "Unit" }, { h: "Result", kind: "num" }, { h: "Target", kind: "num" }, { h: "% of target", kind: "pct" }, { h: "Status", kind: "status" }, { h: "Projects reporting" }], rows: indicatorRows },
    ],
  });

  sections.push({
    id: "projects", title: "4. Projects in the programme",
    blocks: [{ id: "projects", text: rows.length ? `${BOARD_RULE_TEXT} Required milestones count once their reporting period has ended or they have been marked.` : "There are no projects in this programme yet. Choose the programme when you create or edit a project." }],
    tables: [
      {
        name: "Project status",
        columns: [{ h: "Code" }, { h: "Project" }, { h: "Manager" }, { h: "Status" }, { h: "Ends" }, { h: "Indicators", kind: "num" }, { h: "Achievement", kind: "pct" }, { h: "Milestones achieved" }, { h: "Board status", kind: "status" }, { h: "Waiting approval", kind: "num" }],
        rows: rows.map((r) => [r.p.code || "", r.p.name, r.manager, r.p.status || "", fmtDay(r.p.end_date), r.inds.length, r.achievement ?? "", boardCell(r.board), BOARD_STATUS[r.board.status].label, r.waiting || ""]),
      },
    ],
  });

  if (canSeeCosts) {
    const budgetRows = rows.filter((r) => r.planned > 0).map((r) => [r.p.code || "", r.p.name, r.p.currency || "", r.planned, r.recorded ? r.spent : "", r.recorded ? r.pos.pctSpent ?? "" : "", r.pos.time?.pct ?? "", r.recorded && r.pos.pace ? { ahead: "Ahead of time", behind: "Behind time", in_line: "In line" }[r.pos.pace] : "No spending recorded"]);
    const paceNotes = rows.filter((r) => r.recorded && r.pos.pace && r.pos.pace !== "in_line").map((r) => `${r.p.code || r.p.name}: ${PACE_TEXT[r.pos.pace]}`);
    sections.push({
      id: "budget", title: "5. Budget and spending",
      blocks: [{
        id: "budget", text: [
          budgetRows.length ? (fg.sameCurrency && fg.pctSpent != null ? `Recorded spending is ${num(fg.spent)} ${fg.currency} of ${num(fg.planned)} ${fg.currency} planned (${fg.pctSpent}%), with ${fg.timeW ?? "unknown"}% of time elapsed.` : "The projects use different currencies, so no programme total is given. Each project is shown in its own currency.") : "No budgets have been entered for these projects.",
          ...paceNotes,
        ].join("\n"),
      }],
      tables: [{ name: "Budget by project", columns: [{ h: "Code" }, { h: "Project" }, { h: "Currency" }, { h: "Planned", kind: "money" }, { h: "Spent", kind: "money" }, { h: "% spent", kind: "pct" }, { h: "% of time elapsed", kind: "pct" }, { h: "Pace" }], rows: budgetRows }],
    });
  }

  const n = canSeeCosts ? 6 : 5;
  const code = (id) => projects.find((p) => p.id === id)?.code || "";
  const liveRisks = rows.flatMap((r) => r.openRisks.map((k) => ({ ...k, code: r.p.code || "", names: r.names }))).sort((a, b) => scoreOf(b) - scoreOf(a));
  sections.push({
    id: "risks", title: `${n}. Risks`,
    blocks: [{ id: "risks", text: liveRisks.length ? `${plural(liveRisks.length, "risk is", "risks are")} open across the programme's projects${fg.hotRisks ? `; ${fg.hotRisks} ${fg.hotRisks === 1 ? "is" : "are"} rated high or critical` : ""}. The highest ${Math.min(15, liveRisks.length)} are listed.` : "No open risks are recorded for the projects in this programme." }],
    tables: [{ name: "Highest-rated open risks", columns: [{ h: "Project" }, { h: "Ref" }, { h: "Risk" }, { h: "Rating", kind: "status" }, { h: "Owner" }, { h: "Status" }, { h: "Mitigation" }], rows: liveRisks.slice(0, 15).map((k) => [k.code, k.ref_no, k.title, RISK_BAND[riskBand(scoreOf(k))], k.names[k.owner_id] || "", RISK_STATUS[k.status], k.mitigation || ""]) }],
  });

  const learning = rows.flatMap((r) => r.learning);
  sections.push({
    id: "learning", title: `${n + 1}. Lessons and decisions`,
    blocks: [{ id: "learning", text: learning.length ? `${plural(learning.filter((e) => e.kind === "lesson").length, "lesson", "lessons")} and ${plural(learning.filter((e) => e.kind === "decision").length, "decision", "decisions")} from the projects are marked for reports.` : "No lessons or decisions have been marked for reports yet." }],
    tables: [
      { name: "Lessons learned", columns: LESSON_COLUMNS, rows: lessonRows(learning) },
      { name: "Adaptive decisions", columns: DECISION_COLUMNS, rows: decisionRows(learning) },
    ],
  });

  const lead = programme.lead_id ? [[name(programme.lead_id), "Lead"]] : [];
  const members = team.map((m) => [name(m.user_id), m.role === "manager" ? "Manager" : "Officer"]);
  sections.push({
    id: "team", title: `${n + 2}. Programme team`, blocks: [], tables: [{ name: "Team", columns: [{ h: "Name" }, { h: "Role" }], rows: [...lead, ...members] }],
  });

  sections.push({
    id: "forward", title: `${n + 3}. Challenges and the way forward`,
    blocks: [
      write("challenges", "Challenges", "What got in the way, and what was done about it."),
      write("lessons", "Lessons learned", "What the team would do differently."),
      write("next", "Priorities for the next period", "The main things the programme will deliver next."),
      write("decisions", "Decisions or support needed", "What you need from the executive director or the board."),
    ],
    tables: [],
  });

  return {
    kind: "narrative",
    title: `Programme report: ${programme.name}`,
    filters: [["Programme", programme.name], ["Period", periodText || "All dates"], ["As at", longDate(asOf)]],
    note: "Written from approved indicator data, milestone results, recorded spending and the risk register. Read it, correct it and add what only people can write before you download it. Empty boxes are left out.",
    kpis: [
      { label: "Projects", value: projects.length },
      { label: "Average achievement", value: fg.achievement == null ? "–" : `${fg.achievement}%` },
      { label: "Board status", value: status },
      { label: "Milestones achieved", value: fg.board.due ? `${fg.board.achieved} of ${fg.board.due}` : "None due" },
      ...(canSeeCosts ? [{ label: "Budget spent", value: fg.pctSpent == null ? "–" : `${fg.pctSpent}%` }] : []),
      { label: "Open risks", value: fg.openRisks },
    ],
    sections,
  };
}

// ---- 2. Every programme side by side --------------------------------------------------------------------------------
export async function programmeScorecard(f, { canSeeCosts, donors = [] }) {
  const today = isoDay();
  const asOf = f.to && f.to < today ? f.to : today;
  const all = await loadProgrammeBits(f.programmeId && f.programmeId !== "none" ? [f.programmeId] : undefined);
  const { data: projectList, error } = await supabase.from("projects").select("*").order("code");
  if (error) throw new Error(error.message);
  const inProg = (g) => (projectList || []).filter((p) => p.programme_id === g.id);
  const none = !f.programmeId ? (projectList || []).filter((p) => !p.programme_id) : [];
  const groups = [...all.map((g) => ({ g, name: g.name, projects: inProg(g) })), ...(none.length ? [{ g: null, name: "No programme", projects: none }] : [])];
  if (!groups.length) throw new Error("No programmes were found. Run supabase/schema_v47.sql, or ask IT to set programmes up.");

  const g = await gather(groups.flatMap((x) => x.projects), { from: f.from, to: f.to, asOf, canSeeCosts, donors });
  const people = await supabase.from("profiles").select("id, full_name").then((r) => r.data || []);
  const lead = (x) => people.find((u) => u.id === x?.lead_id)?.full_name || "";
  const scored = groups.map((x) => {
    const mine = g.rows.filter((r) => (x.g ? r.p.programme_id === x.g.id : !r.p.programme_id));
    return { ...x, rows: mine, fg: programmeFigures(mine) };
  });

  const progRows = scored.map(({ name, g: pg, rows, fg }) => [
    name, lead(pg), rows.length, fg.indicators, fg.achievement ?? "", boardCell(fg.board), BOARD_STATUS[fg.board.status].label,
    ...(canSeeCosts ? [spendCell(fg), fg.timeW ?? ""] : []), fg.openRisks, fg.hotRisks, fg.waiting || "",
  ]);
  const projRows = scored.flatMap(({ name, rows }) => rows.map((r) => [
    name, r.p.code || "", r.p.name, r.manager, r.p.status || "", r.inds.length, r.achievement ?? "", boardCell(r.board), BOARD_STATUS[r.board.status].label,
    ...(canSeeCosts ? [r.recorded && r.planned > 0 ? r.pos.pctSpent ?? "" : "", r.pos.time?.pct ?? ""] : []), r.openRisks.length, r.waiting || "",
  ]));

  const everyone = scored.flatMap((x) => x.rows);
  const all2 = programmeFigures(everyone);
  const countStatus = (s) => scored.filter((x) => x.fg.board.status === s).length;
  const spendCols = canSeeCosts ? [{ h: "% budget spent", kind: "pct" }, { h: "% time elapsed", kind: "pct" }] : [];

  return {
    title: "Programme scorecard",
    filters: [["Programme", f.programmeId && f.programmeId !== "none" ? all[0]?.name || "" : "All programmes"], ["As at", longDate(asOf)], ["Indicator data", f.from || f.to ? `${f.from || "the start"} to ${f.to || "today"}` : "All dates"]],
    note: `One row per programme. Achievement is the average across the programme's project indicators, approved data only (no data counts as 0%). Board status: ${BOARD_RULE_TEXT} % budget spent is left empty when the projects use different currencies or no spending has been recorded.`,
    kpis: [
      { label: "Programmes", value: scored.length }, { label: "Projects", value: everyone.length },
      { label: "Average achievement", value: all2.achievement == null ? "–" : `${all2.achievement}%` },
      { label: "On track", value: countStatus("on_track") }, { label: "At risk", value: countStatus("at_risk") }, { label: "Delayed", value: countStatus("delayed") },
      { label: "High or critical risks", value: all2.hotRisks },
    ],
    tables: [
      { name: "Programmes", columns: [{ h: "Programme" }, { h: "Lead" }, { h: "Projects", kind: "num" }, { h: "Indicators", kind: "num" }, { h: "Achievement", kind: "pct" }, { h: "Milestones achieved" }, { h: "Board status", kind: "status" }, ...spendCols, { h: "Open risks", kind: "num" }, { h: "High or critical", kind: "num" }, { h: "Waiting approval", kind: "num" }], rows: progRows },
      { name: "Projects by programme", columns: [{ h: "Programme" }, { h: "Code" }, { h: "Project" }, { h: "Manager" }, { h: "Status" }, { h: "Indicators", kind: "num" }, { h: "Achievement", kind: "pct" }, { h: "Milestones achieved" }, { h: "Board status", kind: "status" }, ...spendCols, { h: "Open risks", kind: "num" }, { h: "Waiting approval", kind: "num" }], rows: projRows },
    ],
  };
}
