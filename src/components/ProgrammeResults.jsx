import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { explain } from "../lib/crud";
import { useProject } from "../lib/projectContext.jsx";
import { loadProgrammeIndicators, rollup, sameUnit, linkOutcome, linkIndicator, ROLLUPS } from "../lib/programmeRollup.js";

// The results of one programme: its goal, its outcomes, and which project outcomes contribute to each (schema_v48).
// Shown on the Frameworks page when a programme is chosen in the bar and no single project is.
const byCode = (a, b) => String(a.code || "").localeCompare(String(b.code || ""), undefined, { numeric: true });
const short = (s, n = 90) => (s && s.length > n ? s.slice(0, n) + "…" : s || "");
const BLANK = { id: "", code: "", title: "", description: "" };
const BLANK_PI = { id: "", code: "", name: "", unit: "", rollup: "sum", target: "", programme_outcome_id: "" };

// canEdit: may edit results frameworks. The programme's own lead can edit its programme results too.
export default function ProgrammeResults({ canEdit: canEditFrameworks }) {
  const { programme, scopeProjects, setProjectId, isLeadOf } = useProject();
  const canEdit = canEditFrameworks || isLeadOf(programme.id);
  const [outcomes, setOutcomes] = useState(null);   // null while loading, false when schema_v48 has not been run
  const [nodes, setNodes] = useState([]);           // outcome-level results of the programme's projects
  const [goal, setGoal] = useState("");
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [tick, setTick] = useState(0);
  const [px, setPx] = useState(null);             // programme indicators and the project indicators feeding them; null before schema_v49
  const [piForm, setPiForm] = useState(null);
  const ids = scopeProjects.map((p) => p.id);
  const idKey = ids.join(",");

  useEffect(() => {
    let live = true;
    setOutcomes(null); setForm(null); setPiForm(null); setMsg(null);
    (async () => {
      const [o, g] = await Promise.all([
        supabase.from("programme_outcomes").select("*").eq("programme_id", programme.id).order("sort_order").order("code"),
        supabase.from("programmes").select("goal").eq("id", programme.id).maybeSingle(),
      ]);
      if (!live) return;
      if (o.error) { setOutcomes(false); return; }
      setGoal(g.data?.goal || "");
      let n = [];
      if (ids.length) {
        const r = await supabase.from("framework_nodes").select("id, project_id, code, title, programme_outcome_id").eq("level", "outcome").in("project_id", ids);
        n = r.error ? [] : (r.data || []);
      }
      const x = await loadProgrammeIndicators(programme.id, ids).catch(() => null);
      if (!live) return;
      setPx(x);
      setNodes(n.sort(byCode));
      setOutcomes(o.data || []);
    })();
    return () => { live = false; };
  }, [programme.id, idKey, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const projectOf = (id) => scopeProjects.find((p) => p.id === id);
  const reload = () => setTick((t) => t + 1);
  const fail = (error) => setMsg({ type: "error", text: explain(error) });

  async function save() {
    const title = form.title.trim();
    if (!title) return;
    setBusy(true); setMsg(null);
    const row = { code: form.code.trim() || null, title, description: form.description.trim() || null };
    const q = form.id
      ? supabase.from("programme_outcomes").update(row).eq("id", form.id)
      : supabase.from("programme_outcomes").insert({ ...row, programme_id: programme.id, sort_order: Math.max(0, ...outcomes.map((x) => x.sort_order || 0)) + 1 });
    const { error } = await q;
    setBusy(false);
    if (error) return fail(error);
    setForm(null); reload();
  }
  async function remove(o) {
    const n = nodes.filter((x) => x.programme_outcome_id === o.id).length;
    if (!window.confirm(`Delete the programme outcome "${o.code ? o.code + " " : ""}${short(o.title, 60)}"?${n ? ` The ${n} project outcome${n === 1 ? "" : "s"} linked to it stay, but become unlinked.` : ""}`)) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.from("programme_outcomes").delete().eq("id", o.id);
    setBusy(false);
    if (error) return fail(error);
    reload();
  }
  async function link(nodeId, outcomeId) {
    setBusy(true); setMsg(null);
    const { error } = await linkOutcome(nodeId, outcomeId);
    setBusy(false);
    if (error) return fail(error);
    reload();
  }

  async function savePI() {
    const name = piForm.name.trim(), unit = piForm.unit.trim();
    if (!name || !unit) return;
    setBusy(true); setMsg(null);
    const row = { code: piForm.code.trim() || null, name, unit, rollup: piForm.rollup, target: piForm.target === "" ? null : Number(piForm.target), programme_outcome_id: piForm.programme_outcome_id || null };
    const q = piForm.id
      ? supabase.from("programme_indicators").update(row).eq("id", piForm.id)
      : supabase.from("programme_indicators").insert({ ...row, programme_id: programme.id, sort_order: Math.max(0, ...px.programmeIndicators.map((x) => x.sort_order || 0)) + 1 });
    const { error } = await q;
    setBusy(false);
    if (error) return fail(error);
    setPiForm(null); reload();
  }
  async function removePI(pi) {
    const n = px.indicators.filter((i) => i.programme_indicator_id === pi.id).length;
    if (!window.confirm(`Delete the programme indicator "${pi.code ? pi.code + " " : ""}${short(pi.name, 60)}"?${n ? ` The ${n} project indicator${n === 1 ? "" : "s"} feeding it stay, but become unlinked.` : ""}`)) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.from("programme_indicators").delete().eq("id", pi.id);
    setBusy(false);
    if (error) return fail(error);
    reload();
  }
  async function linkInd(indId, piId) {
    setBusy(true); setMsg(null);
    const { error } = await linkIndicator(indId, piId);
    setBusy(false);
    if (error) return fail(error);
    reload();
  }

  if (outcomes === false) return <p className="error" role="alert">Programme results are not set up yet. Run supabase/schema_v48.sql in the Supabase SQL editor.</p>;
  if (outcomes === null) return <p className="loading">Loading programme results…</p>;

  const unlinked = nodes.filter((x) => !x.programme_outcome_id);
  const nextCode = () => `PO${outcomes.length + 1}`;
  const nextPiCode = () => `PI${(px?.programmeIndicators.length || 0) + 1}`;
  const indLabel = (i) => `${projectOf(i.project_id)?.code || ""} ${i.code ? i.code + " " : ""}${short(i.name, 50)}`.trim();
  return (
    <>
      <div className="card">
        <h2>{programme.name}: programme results</h2>
        {goal ? <p><strong>Programme goal.</strong> {goal}</p> : <p className="muted"><small>No programme goal yet. A programme manager can add it under Projects, Programmes.</small></p>}
        <p><small>Programme outcomes are the changes this programme is aiming for. Each project outcome says which one it contributes to, on that project's Frameworks page or in the list below.</small></p>
        {scopeProjects.length === 0 && <p className="empty">No projects are in this programme yet. Assign projects under Projects.</p>}
        {msg && <p className={msg.type === "ok" ? "notice" : "error"}>{msg.text}</p>}
        {canEdit && !form && <button onClick={() => { setForm({ ...BLANK, code: nextCode() }); setMsg(null); }}>Add programme outcome</button>}
        {form && (
          <div className="grid" style={{ marginTop: ".75rem" }}>
            <label>Code<input className="code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></label>
            <label className="wide">Outcome statement *<textarea rows={2} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} autoFocus /></label>
            <label className="wide">Notes (optional)<textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
            <div className="row wide">
              <button onClick={save} disabled={busy || !form.title.trim()}>{form.id ? "Save outcome" : "Add outcome"}</button>
              <button className="ghost" onClick={() => setForm(null)}>Cancel</button>
            </div>
          </div>
        )}
      </div>

      {outcomes.length === 0 ? (
        <p className="empty">{canEdit ? "No programme outcomes yet. Add the first one above." : "No programme outcomes have been set up for this programme yet."}</p>
      ) : (
        <table>
          <thead><tr><th>Programme outcome</th><th>Project outcomes contributing</th><th>Projects</th><th></th></tr></thead>
          <tbody>
            {outcomes.map((o) => {
              const mine = nodes.filter((x) => x.programme_outcome_id === o.id);
              const nProjects = new Set(mine.map((x) => x.project_id)).size;
              return (
                <tr key={o.id}>
                  <td><strong>{o.code}</strong> {o.title}{o.description && <><br /><small className="muted">{o.description}</small></>}</td>
                  <td>
                    {mine.length === 0 && <small className="muted">None linked yet</small>}
                    {mine.map((x) => (
                      <div key={x.id}>
                        <button className="ghost" onClick={() => setProjectId(x.project_id)} title="Open this project's framework">{projectOf(x.project_id)?.code}</button>{" "}
                        <strong>{x.code}</strong> {short(x.title)}
                        {canEdit && <> <button className="ghost" disabled={busy} onClick={() => link(x.id, "")} aria-label={`Unlink ${x.code}`}>Unlink</button></>}
                      </div>
                    ))}
                  </td>
                  <td>{nProjects}</td>
                  <td className="row">
                    {canEdit && <button className="ghost" disabled={busy} onClick={() => { setForm({ id: o.id, code: o.code || "", title: o.title, description: o.description || "" }); setMsg(null); }}>Edit</button>}
                    {canEdit && <button className="danger" disabled={busy} onClick={() => remove(o)}>Delete</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {outcomes.length > 0 && (
        <div className="card">
          <h3>Project outcomes not linked to a programme outcome ({unlinked.length})</h3>
          {unlinked.length === 0 && <p className="muted"><small>{nodes.length === 0 ? "None of this programme's projects have outcomes in their results framework yet." : "Every project outcome contributes to a programme outcome."}</small></p>}
          {unlinked.map((x) => (
            <div className="row" key={x.id} style={{ alignItems: "center", marginBottom: ".35rem" }}>
              <button className="ghost" onClick={() => setProjectId(x.project_id)} title="Open this project's framework">{projectOf(x.project_id)?.code}</button>
              <span className="grow"><strong>{x.code}</strong> {short(x.title, 110)}</span>
              {canEdit && (
                <select value="" disabled={busy} onChange={(e) => link(x.id, e.target.value)} aria-label={`Link ${x.code} to a programme outcome`}>
                  <option value="">Contributes to…</option>
                  {outcomes.map((o) => <option key={o.id} value={o.id}>{o.code} {short(o.title, 60)}</option>)}
                </select>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <h2>Programme indicators</h2>
        {px === null ? (
          <p className="muted"><small>Programme indicators are not set up yet. Run supabase/schema_v49.sql in the Supabase SQL editor.</small></p>
        ) : (
          <>
            <p><small>A programme indicator is defined once and fed by project indicators that measure the same thing in the same unit. Its figure is worked out from each project's approved data. "Add up" suits counts of people or items, and counts the same person twice if two projects reach them. Use "Average" for rates and percentages.</small></p>
            {canEdit && !piForm && <button onClick={() => { setPiForm({ ...BLANK_PI, code: nextPiCode() }); setMsg(null); }}>Add programme indicator</button>}
            {piForm && (
              <div className="grid" style={{ marginTop: ".75rem" }}>
                <label>Code<input className="code" value={piForm.code} onChange={(e) => setPiForm({ ...piForm, code: e.target.value })} /></label>
                <label className="wide">Indicator *<input value={piForm.name} onChange={(e) => setPiForm({ ...piForm, name: e.target.value })} placeholder="e.g. Number of women reached with legal aid" autoFocus /></label>
                <label>Unit *<input value={piForm.unit} onChange={(e) => setPiForm({ ...piForm, unit: e.target.value })} placeholder="e.g. women, %, cases" /></label>
                <label>How projects combine
                  <select value={piForm.rollup} onChange={(e) => setPiForm({ ...piForm, rollup: e.target.value })}>
                    {Object.entries(ROLLUPS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </label>
                <label>Programme target <small>(leave empty to build it from the project targets)</small>
                  <input type="number" min="0" value={piForm.target} onChange={(e) => setPiForm({ ...piForm, target: e.target.value })} />
                </label>
                {outcomes.length > 0 && (
                  <label>Measures programme outcome
                    <select value={piForm.programme_outcome_id} onChange={(e) => setPiForm({ ...piForm, programme_outcome_id: e.target.value })}>
                      <option value="">Not linked</option>
                      {outcomes.map((o) => <option key={o.id} value={o.id}>{o.code} {short(o.title, 60)}</option>)}
                    </select>
                  </label>
                )}
                <div className="row wide">
                  <button onClick={savePI} disabled={busy || !piForm.name.trim() || !piForm.unit.trim()}>{piForm.id ? "Save indicator" : "Add indicator"}</button>
                  <button className="ghost" onClick={() => setPiForm(null)}>Cancel</button>
                </div>
              </div>
            )}

            {px.programmeIndicators.length === 0 ? (
              <p className="empty">{canEdit ? "No programme indicators yet. Add the first one above." : "No programme indicators have been set up for this programme yet."}</p>
            ) : (
              <table style={{ marginTop: ".75rem" }}>
                <thead><tr><th>Programme indicator</th><th>Unit</th><th>Now</th><th>Target</th><th>Achievement</th><th>Project indicators feeding it</th><th></th></tr></thead>
                <tbody>
                  {px.programmeIndicators.map((pi) => {
                    const linked = px.indicators.filter((i) => i.programme_indicator_id === pi.id);
                    const r = rollup(pi, linked, px.cur);
                    const eligible = px.indicators.filter((i) => !i.programme_indicator_id && sameUnit(i.unit, pi.unit));
                    const po = outcomes.find((o) => o.id === pi.programme_outcome_id);
                    return (
                      <tr key={pi.id}>
                        <td><strong>{pi.code}</strong> {pi.name}{po && <><br /><small className="muted">Measures {po.code}</small></>}<br /><small className="muted">{ROLLUPS[pi.rollup]}</small></td>
                        <td>{pi.unit}</td>
                        <td>{r.value == null ? <small className="muted">No approved data</small> : r.value.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                          {r.linked > 0 && <><br /><small className="muted">{r.reporting} of {r.linked} reporting</small></>}</td>
                        <td>{r.target == null ? "" : r.target.toLocaleString(undefined, { maximumFractionDigits: 2 })}{r.derived && <><br /><small className="muted">from projects</small></>}</td>
                        <td>{r.pct == null ? "" : (
                          <>
                            {r.pct}%
                            <div className="bar mini"><div style={{ width: Math.min(100, r.pct) + "%" }} /></div>
                          </>
                        )}</td>
                        <td>
                          {linked.length === 0 && <small className="muted">None linked yet</small>}
                          {linked.map((i) => (
                            <div key={i.id}>
                              <button className="ghost" onClick={() => setProjectId(i.project_id)} title="Open this project's framework">{projectOf(i.project_id)?.code}</button>{" "}
                              {i.code && <strong>{i.code} </strong>}{short(i.name, 60)}: {px.cur[i.id] ?? "no data"}
                              {canEdit && <> <button className="ghost" disabled={busy} onClick={() => linkInd(i.id, "")} aria-label={`Unlink ${i.code || i.name}`}>Unlink</button></>}
                            </div>
                          ))}
                          {canEdit && (
                            <select value="" disabled={busy || eligible.length === 0} onChange={(e) => linkInd(e.target.value, pi.id)} aria-label={`Link a project indicator to ${pi.code || pi.name}`} style={{ marginTop: ".35rem" }}>
                              <option value="">{eligible.length ? "Link a project indicator…" : `No unlinked indicators measured in ${pi.unit}`}</option>
                              {eligible.map((i) => <option key={i.id} value={i.id}>{indLabel(i)}</option>)}
                            </select>
                          )}
                        </td>
                        <td className="row">
                          {canEdit && <button className="ghost" disabled={busy} onClick={() => { setPiForm({ id: pi.id, code: pi.code || "", name: pi.name, unit: pi.unit, rollup: pi.rollup, target: pi.target ?? "", programme_outcome_id: pi.programme_outcome_id || "" }); setMsg(null); }}>Edit</button>}
                          {canEdit && <button className="danger" disabled={busy} onClick={() => removePI(pi)}>Delete</button>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </>
        )}
      </div>
    </>
  );
}
