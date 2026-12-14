import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { currentValue, percent } from "../lib/indicators";
import { rollup } from "../lib/programmeRollup";
import ProgrammeAdmin, { TeamPanel } from "../components/ProgrammeAdmin.jsx";
import { useProject } from "../lib/projectContext.jsx";

// "My programme": the one programme page. A programme manager, officer or lead sees how their programme is doing and manages its team;
// IT and the executive director also set programmes up (add, rename, order, lead, goal) from the bottom of the page.
// Reads only what the person's access already allows (schema_v50, v56), so nothing here is shown to the wrong people.
const ROLE = { manager: "Manager", officer: "Officer" };

export default function MyProgramme({ userId, seesAll, go }) {
  const [list, setList] = useState(null);      // programmes this person can open
  const [people, setPeople] = useState([]);
  const [members, setMembers] = useState([]);
  const [sel, setSel] = useState("");
  const [d, setD] = useState(null);
  const [tick, setTick] = useState(0);
  const [ok, setOk] = useState(true);          // false until schema_v47 is run
  const [teamOk, setTeamOk] = useState(true);  // false until schema_v56 is run
  const [projectsAll, setProjectsAll] = useState([]);
  const [showAdmin, setShowAdmin] = useState(false);
  const reload = () => setTick((t) => t + 1);
  const { setProgrammeId } = useProject();
  // Open the Reports page on the programme report for the programme shown here.
  const writeReport = (pid) => { setProgrammeId(pid); try { sessionStorage.setItem("reportsType", "programme"); } catch { /* the Reports page just opens on its default */ } go("reports"); };

  useEffect(() => {
    (async () => {
      const [pg, tm, pe, pj] = await Promise.all([
        supabase.from("programmes").select("*").order("sort_order").order("name"),
        supabase.from("programme_members").select("*"),
        supabase.from("profiles").select("id, full_name, roles").order("full_name"),
        seesAll ? supabase.from("projects").select("id, programme_id") : { data: [] },
      ]);
      setOk(!pg.error); setTeamOk(!tm.error); setProjectsAll(pj.data || []);
      const all = pg.data || [];
      const mem = tm.error ? [] : tm.data || [];
      const mine = all.filter((g) => seesAll || g.lead_id === userId || mem.some((m) => m.programme_id === g.id && m.user_id === userId));
      setList(mine); setMembers(mem); setPeople(pe.data || []);
      setSel((cur) => (mine.some((g) => g.id === cur) ? cur : mine[0]?.id || ""));
    })();
  }, [userId, seesAll, tick]);

  useEffect(() => {
    if (!sel) return setD(null);
    let live = true;
    (async () => {
      setD(null);
      const { data: projects } = await supabase.from("projects").select("*").eq("programme_id", sel).order("code");
      const ids = (projects || []).map((p) => p.id);
      const empty = { data: [] };
      const [ind, po, pi] = await Promise.all([
        ids.length ? supabase.from("indicators").select("*").in("project_id", ids) : empty,
        supabase.from("programme_outcomes").select("*").eq("programme_id", sel).order("sort_order"),
        supabase.from("programme_indicators").select("*").eq("programme_id", sel).order("sort_order"),
      ]);
      const inds = ind.data || [];
      const iids = inds.map((i) => i.id);
      const vals = iids.length ? (await supabase.from("indicator_values").select("indicator_id, status, value, period").in("indicator_id", iids)).data || [] : [];
      if (live) setD({ projects: projects || [], inds, vals, outcomes: po.data || [], pinds: pi.data || [] });
    })();
    return () => { live = false; };
  }, [sel]);

  if (!list) return <p className="loading">Loading…</p>;
  const admin = seesAll && ok && (
    <div style={{ marginTop: "1.5rem" }}>
      <p><button className="ghost" onClick={() => setShowAdmin((v) => !v)}>{showAdmin ? "Hide programme setup" : "Set up programmes"}</button></p>
      {showAdmin && <ProgrammeAdmin programmes={list} projects={projectsAll} people={people} onChanged={reload} />}
    </div>
  );
  if (!ok) return <section><h1>My programme</h1><p className="error" role="alert">Programmes are not set up yet. Run supabase/schema_v47.sql in the Supabase SQL editor, then reload this page.</p></section>;
  if (list.length === 0) return (
    <section>
      <h1>My programme</h1>
      <p className="empty">{seesAll ? "No programmes yet. Add the first one below." : "You are not on a programme team yet. Ask IT or the executive director to add you."}</p>
      {seesAll && <ProgrammeAdmin programmes={list} projects={projectsAll} people={people} onChanged={reload} />}
    </section>
  );

  const g = list.find((x) => x.id === sel);
  const name = (id) => people.find((u) => u.id === id)?.full_name || "";
  const team = members.filter((m) => m.programme_id === sel);
  // IT and the executive director, the lead, and managers on the team may change a programme's team (the database enforces the same).
  const canTeam = seesAll || g?.lead_id === userId || team.some((m) => m.user_id === userId && m.role === "manager");
  const myRole = g?.lead_id === userId ? "Lead" : ROLE[team.find((m) => m.user_id === userId)?.role] || (seesAll ? "Administrator" : "");

  const view = (() => {
    if (!d) return null;
    const cur = Object.fromEntries(d.inds.map((i) => [i.id, currentValue(i, d.vals)]));
    const waiting = (pid) => d.vals.filter((v) => v.status === "submitted" && d.inds.find((i) => i.id === v.indicator_id)?.project_id === pid).length;
    const rows = d.projects.map((p) => {
      const mine = d.inds.filter((i) => i.project_id === p.id);
      const pcts = mine.map((i) => percent(i, cur[i.id]));
      return { p, n: mine.length, pct: pcts.length ? Math.round(pcts.reduce((s, x) => s + x, 0) / pcts.length) : null, waiting: waiting(p.id) };
    });
    const withPct = rows.filter((r) => r.pct != null);
    const overall = withPct.length ? Math.round(withPct.reduce((s, r) => s + r.pct, 0) / withPct.length) : null;
    const progInds = d.pinds.map((pi) => ({ pi, r: rollup(pi, d.inds.filter((i) => i.programme_indicator_id === pi.id), cur) }));
    return { rows, overall, waitingAll: rows.reduce((s, r) => s + r.waiting, 0), progInds };
  })();

  return (
    <section>
      <h1>My programme</h1>
      {list.length > 1 && (
        <p><label>Programme <select value={sel} onChange={(e) => setSel(e.target.value)}>{list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label></p>
      )}
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2>{g.name}{myRole && <span className="tag" style={{ marginLeft: ".6rem" }}>{myRole}</span>}</h2>
        <button type="button" onClick={() => writeReport(g.id)}>Write programme report</button>
      </div>
      {g.goal && <p className="muted">{g.goal}</p>}

      {!view ? <p className="loading">Loading…</p> : (
        <>
          <div className="kpi-row">
            <div className="kpi"><strong>{view.rows.length}</strong><span>Projects</span></div>
            <div className="kpi"><strong>{view.overall == null ? "–" : `${view.overall}%`}</strong><span>Average achievement</span></div>
            <div className="kpi"><strong>{view.waitingAll}</strong><span>Results waiting for approval</span></div>
            <div className="kpi"><strong>{team.length + (g.lead_id ? 1 : 0)}</strong><span>People on the team</span></div>
          </div>

          <div className="card">
            <h3>Projects</h3>
            {view.rows.length === 0 ? <p className="empty">No projects in this programme yet. Choose the programme when you create or edit a project.</p> : (
              <table>
                <thead><tr><th>Code</th><th>Project</th><th>Status</th><th>Indicators</th><th>Achievement</th><th>Waiting</th><th></th></tr></thead>
                <tbody>
                  {view.rows.map(({ p, n, pct, waiting }) => (
                    <tr key={p.id}>
                      <td>{p.code}</td><td>{p.name}</td><td>{p.status}</td><td>{n}</td>
                      <td>{pct == null ? "–" : <><span>{pct}%</span><div className="bar mini"><div style={{ width: `${pct}%` }} /></div></>}</td>
                      <td>{waiting || "–"}</td>
                      <td className="row">
                        <button className="ghost" onClick={() => go("projects", p.id)}>Open</button>
                        <button className="ghost" onClick={() => go("indicators", p.id)}>Indicators</button>
                        {waiting > 0 && <button className="ghost" onClick={() => go("approvals", p.id)}>Review</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="card" style={{ marginTop: "1rem" }}>
            <h3>Programme results</h3>
            {view.progInds.length === 0 ? <p className="empty">No programme indicators yet. Add them on the Frameworks page and link each project's matching indicator to them.</p> : (
              <table>
                <thead><tr><th>Indicator</th><th>Result</th><th>Target</th><th>Progress</th><th>Projects reporting</th></tr></thead>
                <tbody>
                  {view.progInds.map(({ pi, r }) => (
                    <tr key={pi.id}>
                      <td>{pi.code ? `${pi.code} ` : ""}{pi.name}</td>
                      <td>{r.value == null ? "–" : `${r.value} ${pi.unit}`}</td>
                      <td>{r.target == null ? "–" : `${r.target} ${pi.unit}`}{r.derived && <small className="muted"> (from projects)</small>}</td>
                      <td>{r.pct == null ? "–" : <><span>{r.pct}%</span><div className="bar mini"><div style={{ width: `${Math.min(100, r.pct)}%` }} /></div></>}</td>
                      <td>{r.reporting} of {r.linked}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="row" style={{ marginTop: ".8rem" }}><button className="ghost" onClick={() => go("frameworks")}>Open Frameworks</button></p>
          </div>

          <div className="card" style={{ marginTop: "1rem" }}>
            <h3>Team</h3>
            {teamOk
              ? <TeamPanel key={g.id} programme={g} members={members} people={people} editable={canTeam} onChanged={reload} />
              : <>
                  <table><tbody>{g.lead_id && <tr><td>{name(g.lead_id)}</td><td><span className="tag">Lead</span></td></tr>}</tbody></table>
                  {seesAll && <p className="notice">To add managers and officers, run <code>supabase/schema_v56.sql</code> in the Supabase SQL editor, then reload this page.</p>}
                </>}
          </div>
        </>
      )}
      {admin}
    </section>
  );
}
