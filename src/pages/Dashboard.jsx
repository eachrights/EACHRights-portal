import { useEffect, useMemo, useState } from "react";
import { useProject } from "../lib/projectContext.jsx";
import { supabase } from "../supabaseClient";
import { rollup, ROLLUPS } from "../lib/programmeRollup.js";
import { loadDashboardData, summarise, BANDS, bandColor } from "../lib/dashboardData";
import { buildDeck } from "../lib/deck";
import { downloadPptx } from "../lib/exportPptx";
import { HBars, Columns, Line, Donut, Ring, Spark } from "../components/Charts";
import Slideshow from "../components/Slideshow";
import { GroupBars } from "../components/BreakdownSummary.jsx";
import { BUDGET_SECTIONS } from "../lib/donorImport";

const money = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 0 });
const monthLabel = (k) => new Date(k + "-01").toLocaleDateString("en-GB", { month: "short", year: "2-digit" });
const dateLabel = (d) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "–");
const BAND_SHORT = { on_track: "On track", at_risk: "At risk", behind: "Behind", no_data: "No data" };
const STATUS_LABEL = { planning: "Planning", active: "Active", on_hold: "On hold", closed: "Closed" };
const greeting = () => { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };

// How much of a project's time has passed, 0-100, or null when dates are missing.
function elapsed(p) {
  if (!p.start_date || !p.end_date) return null;
  const a = new Date(p.start_date).getTime(), b = new Date(p.end_date).getTime();
  if (b <= a) return null;
  return Math.max(0, Math.min(100, Math.round(((Date.now() - a) / (b - a)) * 100)));
}
const daysLeft = (p) => (p.end_date ? Math.ceil((new Date(p.end_date).getTime() - Date.now()) / 86400000) : null);
const bandOfPct = (v) => (v == null ? "no_data" : v >= 75 ? "on_track" : v >= 40 ? "at_risk" : "behind");

function csvDownload(rows, name) {
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = rows.map((r) => r.map(esc).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}

function Kpi({ label, value, hint, onClick, children }) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag className={"kpi2" + (onClick ? " click" : "")} onClick={onClick}>
      <span className="kpi2-label">{label}</span>
      <strong>{value}</strong>
      {hint && <small>{hint}</small>}
      {children && <div className="kpi2-extra">{children}</div>}
    </Tag>
  );
}

export default function Dashboard({ reviewer, go, canAdmin, canEditPlan }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const { projectId: globalProject, setProjectId: setGlobalProject, programme, inProgramme } = useProject();
  const scope = globalProject || "all";
  const setScope = (v) => setGlobalProject(v === "all" ? "" : v);
  const [tab, setTab] = useState("overview");
  const [indId, setIndId] = useState("");
  const [groupId, setGroupId] = useState("");
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("project");
  const [presenting, setPresenting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [spinning, setSpinning] = useState(false);
  useEffect(() => { setIndId(""); setFilter("all"); }, [globalProject, programme?.id]);

  const load = () => loadDashboardData(reviewer).then(setData).catch((e) => setError(e.message || "Could not load the dashboard."));
  useEffect(() => { load(); }, [reviewer]); // eslint-disable-line react-hooks/exhaustive-deps

  async function refresh() { setSpinning(true); setError(""); await load(); setSpinning(false); }

  // One project if chosen, otherwise every project in the programme chosen in the bar (or all of them).
  const projects = useMemo(() => (data ? data.projects.filter((p) => (scope === "all" ? inProgramme(p) : p.id === scope)) : []), [data, scope, inProgramme]);
  const sum = useMemo(() => summarise(projects), [projects]);

  // Programme indicators (schema_v49), shown when a programme is chosen and no single project is. Each is worked out from the
  // current values of the project indicators linked to it, which the dashboard already holds.
  const [pinds, setPinds] = useState([]);
  const progId = programme && programme.id !== "none" ? programme.id : "";
  useEffect(() => {
    if (!progId) { setPinds([]); return undefined; }
    let live = true;
    supabase.from("programme_indicators").select("*").eq("programme_id", progId).order("sort_order").order("code")
      .then(({ data, error: err }) => { if (live) setPinds(err ? [] : (data || [])); });
    return () => { live = false; };
  }, [progId]);
  const progInds = useMemo(() => (scope !== "all" || !progId ? [] : pinds.map((pi) => {
    const linked = projects.flatMap((p) => p.indicators.filter((i) => i.programme_indicator_id === pi.id));
    return { pi, r: rollup(pi, linked, Object.fromEntries(linked.map((i) => [i.id, i.current]))) };
  })), [pinds, projects, scope, progId]);
  const scopeLabel = scope === "all" ? (programme ? `${programme.name}: all projects` : "All projects") : projects[0] ? `${projects[0].code}: ${projects[0].name}` : "";
  const slides = useMemo(() => (data ? buildDeck(data, projects, scopeLabel) : []), [data, projects, scopeLabel]);

  const allInds = useMemo(() => projects.flatMap((p) => p.indicators.map((x) => ({ ...x, project: p }))), [projects]);
  const trendable = allInds.filter((x) => x.points.length > 0);
  const chosen = trendable.find((x) => x.id === indId) || trendable[0];
  // indicators reported by sex, age group, location and so on, with at least one approved breakdown
  const grouped = allInds.filter((x) => x.disagg?.supported && Object.keys(x.disagg.dims).length > 0);
  const chosenGroup = grouped.find((x) => x.id === groupId) || grouped[0];
  const trend = useMemo(() => {
    if (!chosen) return [];
    const byPeriod = {};
    chosen.points.forEach((r) => { byPeriod[r.period.slice(0, 7)] = (byPeriod[r.period.slice(0, 7)] || 0) + r.value; });
    let run = 0;
    return Object.entries(byPeriod).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => {
      run = chosen.aggregation === "sum" ? run + v : v; // "sum" indicators build up; others show as reported
      return { x: monthLabel(k), y: Math.round(run * 100) / 100 };
    });
  }, [chosen]);

  const attention = useMemo(() => allInds.filter((x) => x.band === "behind" || x.band === "no_data")
    .sort((a, b) => (a.pct ?? -1) - (b.pct ?? -1)), [allInds]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    let rows = allInds.filter((x) => (filter === "all" || x.band === filter) && (!q || `${x.code || ""} ${x.name} ${x.project.code}`.toLowerCase().includes(q)));
    const by = { project: (a, b) => a.project.code.localeCompare(b.project.code), low: (a, b) => (a.pct ?? -1) - (b.pct ?? -1), high: (a, b) => (b.pct ?? -1) - (a.pct ?? -1), name: (a, b) => a.name.localeCompare(b.name) };
    return [...rows].sort(by[sort]);
  }, [allInds, filter, query, sort]);

  async function download() {
    setBusy(true); setError("");
    try { await downloadPptx(slides, `${scopeLabel} results`); }
    catch (e) { setError("Could not create the PowerPoint file: " + (e.message || e)); }
    setBusy(false);
  }

  function exportCsv() {
    csvDownload([
      ["Project", "Code", "Indicator", "Unit", "Current", "Target", "Achievement %", "Status"],
      ...allInds.map((x) => [x.project.code, x.code, x.name, x.unit, x.current, x.target, x.pct, BAND_SHORT[x.band]]),
    ], `${scopeLabel.replace(/[^\w]+/g, "-")}-indicators.csv`);
  }

  if (error && !data) return <section><h1>Dashboards</h1><p className="error">{error}</p></section>;
  if (!data) return <p className="loading">Loading dashboard…</p>;

  const withBudget = projects.filter((p) => p.planned > 0);
  const nPeriods = Math.max(0, ...withBudget.map((p) => p.budgetByPeriod.length));
  const spend = projects.filter((p) => p.travel + p.expenses > 0);
  const sections = {};
  withBudget.forEach((p) => Object.entries(p.budgetBySection).forEach(([k, v]) => { sections[k] = (sections[k] || 0) + v; }));
  const showBudgetTab = reviewer && (withBudget.length > 0 || spend.length > 0);
  const oneCurrency = new Set(withBudget.map((p) => p.currency)).size <= 1;
  const utilisation = sum.planned > 0 && oneCurrency ? Math.round((sum.spent / sum.planned) * 100) : null;
  const monthly = data.submissionsByMonth.map((x) => x.count);
  const tabs = [["overview", "Overview"], ["indicators", `Indicators (${allInds.length})`], ...(showBudgetTab ? [["budget", "Budget"]] : []), ["projects", `Projects (${projects.length})`]];
  const curTab = tabs.some(([k]) => k === tab) ? tab : "overview";

  return (
    <section className="dash">
      <header className="dash-hero">
        <div>
          <p className="eyebrow">{greeting()}</p>
          <h1>Results dashboard</h1>
          <p className="hero-sub">{scopeLabel || "No projects"} · updated {data.generated.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</p>
        </div>
        <div className="hero-actions">
          <button className="ghost" onClick={refresh} disabled={spinning}>{spinning ? "Refreshing…" : "Refresh"}</button>
          <button className="ghost" onClick={exportCsv} disabled={allInds.length === 0}>Export CSV</button>
          <button className="ghost" onClick={() => setPresenting(true)} disabled={projects.length === 0}>Present</button>
          <button onClick={download} disabled={busy || projects.length === 0}>{busy ? "Preparing…" : "Download PowerPoint"}</button>
        </div>
      </header>
      {error && <p className="error">{error}</p>}
      {data.projects.length === 0 && <p className="empty">No projects yet. An IT admin can add one under Projects.</p>}

      {projects.length > 0 && (
        <>
          <div className="kpi2-row">
            <Kpi label="Projects" value={sum.projects} hint={`${projects.filter((p) => p.status === "active").length} active`} />
            <Kpi label="Indicators" value={sum.indicators} hint={`${sum.bands.on_track} on track`}>{monthly.length > 1 && <Spark values={monthly} />}</Kpi>
            <Kpi label="Average achievement" value={sum.achievement == null ? "–" : sum.achievement + "%"} hint="of target, across indicators">
              <Ring value={sum.achievement} color={bandColor(bandOfPct(sum.achievement))} size={52} />
            </Kpi>
            <Kpi label="Needs attention" value={attention.length} hint="behind or no data" onClick={() => { setFilter("behind"); setTab("indicators"); }} />
            <Kpi label="Waiting for approval" value={data.pendingApprovals} hint={data.pendingApprovals ? "Open approvals →" : "All clear"} onClick={() => go("approvals")} />
            {reviewer && utilisation != null && <Kpi label="Budget used" value={utilisation + "%"} hint="travel + expenses vs planned" />}
          </div>

          <nav className="dtabs" role="tablist" aria-label="Dashboard sections">
            {tabs.map(([k, t]) => <button key={k} role="tab" aria-selected={curTab === k} className={curTab === k ? "on" : ""} onClick={() => setTab(k)}>{t}</button>)}
          </nav>

          {curTab === "overview" && (
            <>
              {progInds.length > 0 && (
                <div className="card">
                  <div className="dash-head tight"><h3>{programme.name}: programme indicators</h3><small>worked out from approved project data</small></div>
                  <table>
                    <thead><tr><th>Indicator</th><th>Now</th><th>Target</th><th>Achievement</th><th>Projects reporting</th></tr></thead>
                    <tbody>
                      {progInds.map(({ pi, r }) => (
                        <tr key={pi.id}>
                          <td><strong>{pi.code}</strong> {pi.name}<br /><small className="muted">{ROLLUPS[pi.rollup]} · {pi.unit}</small></td>
                          <td>{r.value == null ? <small className="muted">No approved data</small> : r.value.toLocaleString(undefined, { maximumFractionDigits: 2 })}</td>
                          <td>{r.target == null ? "" : r.target.toLocaleString(undefined, { maximumFractionDigits: 2 })}{r.derived && <small className="muted"> (from projects)</small>}</td>
                          <td>{r.pct == null ? "" : <>{r.pct}%<div className="bar mini"><div style={{ width: Math.min(100, r.pct) + "%" }} /></div></>}</td>
                          <td>{r.linked === 0 ? <small className="muted">None linked</small> : `${r.reporting} of ${r.linked}`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="charts">
                <div className="card">
                  <h3>Indicators by status</h3>
                  <Donut label="Indicators by status" slices={BANDS.map((b) => ({ label: b.label, value: sum.bands[b.key], color: b.color }))} centre={sum.indicators} sub="indicators" />
                </div>
                <div className="card">
                  <h3>{projects.length > 1 ? "Achievement by project" : "Approved data over time"}</h3>
                  {projects.length > 1
                    ? <HBars label="Average indicator achievement by project" rows={projects.map((p) => ({ label: p.code, value: p.achievement, color: bandColor(bandOfPct(p.achievement)) }))} />
                    : data.submissionsByMonth.length
                      ? <Columns label="Approved values per month" labels={data.submissionsByMonth.map((x) => monthLabel(x.period))} series={[{ name: "Approved values", color: "#066f38", values: data.submissionsByMonth.map((x) => x.count) }]} />
                      : <p className="empty">No approved values yet.</p>}
                </div>
              </div>

              <div className="charts">
                <div className="card">
                  <div className="dash-head tight"><h3>Needs attention</h3><small>{attention.length} indicator{attention.length === 1 ? "" : "s"}</small></div>
                  {attention.length === 0 ? <p className="empty ok-empty">Every indicator has data and is making progress. Nice work.</p> : (
                    <ul className="attn">
                      {attention.slice(0, 6).map((x) => (
                        <li key={x.id}>
                          <span className={"dot " + x.band} />
                          <div><strong>{x.code ? x.code + " " : ""}{x.name}</strong><small>{x.project.code} · {x.pct == null ? "no approved data yet" : `${x.pct}% of target`}</small></div>
                        </li>
                      ))}
                    </ul>
                  )}
                  {attention.length > 6 && <button className="link" onClick={() => { setFilter("behind"); setTab("indicators"); }}>See all {attention.length}</button>}
                </div>
                <div className="card">
                  <h3>Quick actions</h3>
                  <div className="quick">
                    <button className="ghost" onClick={() => go("indicators")}>＋ Add indicator value</button>
                    <button className="ghost" onClick={() => go("approvals")}>Review approvals{data.pendingApprovals ? ` (${data.pendingApprovals})` : ""}</button>
                    <button className="ghost" onClick={() => go("workplan", scope === "all" ? null : scope)}>Open workplan</button>
                    <button className="ghost" onClick={() => go("projects")}>Projects</button>
                    {canEditPlan && <button className="ghost" onClick={() => go("frameworks", scope === "all" ? null : scope)}>Edit framework</button>}
                    {canAdmin && <button className="ghost" onClick={() => go("admin")}>Admin</button>}
                  </div>
                </div>
              </div>

              <div className="card">
                <div className="dash-head tight">
                  <h3>Indicator trend</h3>
                  {trendable.length > 0 && (
                    <select aria-label="Indicator" value={chosen?.id} onChange={(e) => setIndId(e.target.value)}>
                      {trendable.map((x) => <option key={x.id} value={x.id}>{x.project.code}: {x.code ? x.code + " " : ""}{x.name.slice(0, 60)}</option>)}
                    </select>
                  )}
                </div>
                {chosen
                  ? <><Line label={`Trend for ${chosen.name}`} points={trend} target={chosen.target} unit={chosen.unit ? " " + chosen.unit : ""} />
                      <p><small>{chosen.aggregation === "sum" ? "Running total of approved values." : "Approved value as reported each month."} Dashed line is the target.</small></p></>
                  : <p className="empty">No approved values yet, so there is nothing to chart.</p>}
              </div>

              {grouped.length > 0 && (
                <div className="card">
                  <div className="dash-head tight">
                    <h3>Results by group</h3>
                    <select aria-label="Indicator with breakdowns" value={chosenGroup?.id} onChange={(e) => setGroupId(e.target.value)}>
                      {grouped.map((x) => <option key={x.id} value={x.id}>{x.project.code}: {x.code ? x.code + " " : ""}{x.name.slice(0, 60)}</option>)}
                    </select>
                  </div>
                  <GroupBars ind={chosenGroup} roll={chosenGroup.disagg} />
                  <p><small>{chosenGroup.disagg.counted} of {chosenGroup.disagg.total} approved value{chosenGroup.disagg.total === 1 ? "" : "s"} include a breakdown{chosenGroup.aggregation === "latest" ? " (the latest one is shown)" : ""}. Values without a breakdown are in the indicator total but not in these groups.</small></p>
                </div>
              )}
            </>
          )}

          {curTab === "indicators" && (
            <div className="card">
              <div className="filters">
                <div className="pills" role="group" aria-label="Filter by status">
                  <button className={filter === "all" ? "on" : ""} onClick={() => setFilter("all")}>All <b>{allInds.length}</b></button>
                  {BANDS.map((b) => <button key={b.key} className={filter === b.key ? "on" : ""} onClick={() => setFilter(b.key)}><i style={{ background: b.color }} />{BAND_SHORT[b.key]} <b>{sum.bands[b.key]}</b></button>)}
                </div>
                <input type="search" placeholder="Search indicators…" aria-label="Search indicators" value={query} onChange={(e) => setQuery(e.target.value)} />
                <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)}>
                  <option value="project">Sort: project</option><option value="low">Sort: lowest first</option><option value="high">Sort: highest first</option><option value="name">Sort: name</option>
                </select>
              </div>
              {shown.length === 0 ? <p className="empty">No indicators match.</p> : (
                <div className="scroll"><table className="ind-table">
                  <thead><tr><th>Project</th><th>Indicator</th><th>Progress</th><th>Current / target</th><th>Status</th></tr></thead>
                  <tbody>{shown.map((x) => (
                    <tr key={x.id}>
                      <td><span className="tag">{x.project.code}</span></td>
                      <td>{x.code ? <b>{x.code} </b> : null}{x.name}</td>
                      <td className="prog"><div className="bar"><div style={{ width: Math.min(100, x.pct || 0) + "%", background: bandColor(x.band) }} /></div><small>{x.pct == null ? "–" : x.pct + "%"}</small></td>
                      <td>{x.current ?? "–"} / {x.target ?? "–"} <small>{x.unit}</small></td>
                      <td><span className={"pill-status " + x.band}>{BAND_SHORT[x.band]}</span></td>
                    </tr>
                  ))}</tbody>
                </table></div>
              )}
            </div>
          )}

          {curTab === "budget" && showBudgetTab && (
            <>
              <div className="charts">
                {withBudget.length > 0 && (
                  <div className="card">
                    <h3>Planned budget by period</h3>
                    <Columns label="Planned budget by reporting period" labels={Array.from({ length: nPeriods }, (_, i) => "P" + (i + 1))}
                      series={[{ name: "Planned", color: "#066f38", values: Array.from({ length: nPeriods }, (_, i) => withBudget.reduce((s, p) => s + (p.budgetByPeriod[i] || 0), 0)) }]} />
                    <p><small>Total planned {money(withBudget.reduce((s, p) => s + p.planned, 0))}{oneCurrency ? " " + withBudget[0].currency : " (donor currencies differ, so check before adding across projects)"}.</small></p>
                  </div>
                )}
                {withBudget.length > 0 && (
                  <div className="card">
                    <h3>Budget by section</h3>
                    <HBars max={Math.max(1, ...Object.values(sections))} unit="" label="Planned budget by section"
                      rows={Object.keys(BUDGET_SECTIONS).filter((k) => sections[k]).map((k) => ({ label: BUDGET_SECTIONS[k], value: Math.round(sections[k]), color: "#066f38" }))} />
                  </div>
                )}
                {spend.length > 0 && (
                  <div className="card">
                    <h3>Approved travel and expenses</h3>
                    <Columns label="Approved travel and expenses by project" labels={spend.map((p) => p.code)}
                      series={[{ name: "Travel", color: "#053f22", values: spend.map((p) => p.travel) }, { name: "Expenses", color: "#84b82f", values: spend.map((p) => p.expenses) }]} />
                    <ul className="legend row-legend"><li><i style={{ background: "#053f22" }} />Travel</li><li><i style={{ background: "#84b82f" }} />Expenses</li></ul>
                  </div>
                )}
              </div>
              <div className="card">
                <h3>Budget by project</h3>
                <div className="scroll"><table>
                  <thead><tr><th>Project</th><th>Planned</th><th>Travel</th><th>Expenses</th><th>Used</th></tr></thead>
                  <tbody>{projects.map((p) => {
                    const used = p.planned > 0 ? Math.round(((p.travel + p.expenses) / p.planned) * 100) : null;
                    return (
                      <tr key={p.id}>
                        <td><span className="tag">{p.code}</span> {p.name}</td>
                        <td>{p.planned ? `${money(p.planned)} ${p.currency}` : "–"}</td>
                        <td>{money(p.travel)}</td><td>{money(p.expenses)}</td>
                        <td className="prog">{used == null ? "–" : <><div className="bar"><div style={{ width: Math.min(100, used) + "%", background: used > 90 ? "#a3322a" : used > 75 ? "#c58a00" : "#17794a" }} /></div><small>{used}%</small></>}</td>
                      </tr>
                    );
                  })}</tbody>
                </table></div>
                <p><small>Used = approved travel and expense claims against the imported planned budget. Claims may be in a different currency to the donor budget.</small></p>
              </div>
            </>
          )}

          {curTab === "projects" && (
            <div className="proj-grid">
              {projects.map((p) => {
                const el = elapsed(p), left = daysLeft(p);
                return (
                  <article className="card proj" key={p.id}>
                    <div className="proj-top">
                      <div>
                        <span className="tag">{p.code}</span>
                        <span className={"status-chip " + (p.status || "active")}>{STATUS_LABEL[p.status] || "Active"}</span>
                        <h3>{p.name}</h3>
                        <small>{[p.donor, p.country].filter(Boolean).join(" · ") || "No donor set"}</small>
                      </div>
                      <Ring value={p.achievement} color={bandColor(bandOfPct(p.achievement))} label={`Achievement ${p.achievement ?? "no data"}`} />
                    </div>
                    {el != null && (
                      <div className="time">
                        <div className="time-head"><small>{dateLabel(p.start_date)} → {dateLabel(p.end_date)}</small><small>{left == null ? "" : left < 0 ? "Ended" : `${left} days left`}</small></div>
                        <div className="bar"><div style={{ width: el + "%", background: "#84b82f" }} /></div>
                      </div>
                    )}
                    <div className="mini-bands">
                      {BANDS.map((b) => <span key={b.key} title={b.label}><i style={{ background: b.color }} />{p.bands[b.key]}</span>)}
                    </div>
                    <dl className="mini-facts">
                      <div><dt>Indicators</dt><dd>{p.indicators.length}</dd></div>
                      <div><dt>Workplan items</dt><dd>{p.workplanCount}</dd></div>
                      <div><dt>Milestones</dt><dd>{p.milestoneCount}</dd></div>
                      <div><dt>Last data</dt><dd>{p.lastReported ? dateLabel(p.lastReported) : "–"}</dd></div>
                    </dl>
                    <div className="row">
                      <button className="ghost" onClick={() => { setScope(p.id); setTab("indicators"); setFilter("all"); }}>Indicators</button>
                      <button className="ghost" onClick={() => go("workplan", p.id)}>Workplan</button>
                      <button className="ghost" onClick={() => go("projects")}>Open</button>
                      {canEditPlan && <button className="ghost" onClick={() => go("frameworks", p.id)}>Framework</button>}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
      {presenting && <Slideshow slides={slides} onClose={() => setPresenting(false)} />}
    </section>
  );
}
