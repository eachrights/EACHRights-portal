import { useMemo, useState } from "react";
import { supabase } from "../supabaseClient";
import { percent } from "../lib/indicators";
import { explain } from "../lib/crud";
import IndicatorMilestones from "./IndicatorMilestones.jsx";
import { sameUnit, linkIndicator } from "../lib/programmeRollup.js";

// The results chain as a table: impact > outcome > output > activity > input.
// Each row shows its indicator count; the arrow opens the indicators, means of verification and assumptions.
const LEVELS = ["impact", "outcome", "output", "activity", "input"];
const LABEL = { impact: "Impact", outcome: "Outcome", output: "Output", activity: "Activity", input: "Input" };
const PARENT = { outcome: "impact", output: "outcome", activity: "output", input: "activity" };
const CHILD = { impact: "outcome", outcome: "output", output: "activity", activity: "input" };
const CODE = { impact: "IM", outcome: "OC", output: "OP", activity: "", input: "" };
const BLANK = { level: "impact", parent_id: "", code: "", title: "", assumptions: "", means_of_verification: "", programme_outcome_id: "" };
const clean = (o) => ({ code: o.code, title: o.title, assumptions: (o.assumptions || "").trim() || null, means_of_verification: (o.means_of_verification || "").trim() || null });

function Fields({ value, onChange, level }) {
  return (
    <div className="node-extra" style={{ paddingLeft: 0 }}>
      <label>Means of verification<small>The evidence that shows this {LABEL[level].toLowerCase()} was achieved.</small>
        <textarea rows={2} value={value.means_of_verification || ""} onChange={(e) => onChange({ ...value, means_of_verification: e.target.value })} />
      </label>
      <label>Assumptions<small>What must hold true for this to lead to the level above.</small>
        <textarea rows={2} value={value.assumptions || ""} onChange={(e) => onChange({ ...value, assumptions: e.target.value })} />
      </label>
    </div>
  );
}

// programmeOutcomes: the outcomes of this project's programme (schema_v48), or null when there is none to link to.
export default function ResultsHierarchy({ project, periodMonths, projectId, nodes, inds, milestones = [], cur, canEdit, onChanged, onAddIndicator, onSheet, setError, programmeOutcomes = null, programmeIndicators = null, programmeName = "", canLinkProgramme = canEdit }) {
  const [open, setOpen] = useState(() => new Set());   // rows whose details are showing
  const [form, setForm] = useState(null);              // add form: { level, parent_id, ... }
  const [formAt, setFormAt] = useState(null);          // node id the form sits under, or "top"
  const [editing, setEditing] = useState(null);

  const byParent = useMemo(() => {
    const m = {};
    nodes.forEach((n) => { (m[n.parent_id || "root"] ||= []).push(n); });
    return m;
  }, [nodes]);
  const indsByNode = useMemo(() => {
    const m = {};
    inds.forEach((x) => { if (x.framework_node_id) (m[x.framework_node_id] ||= []).push(x); });
    return m;
  }, [inds]);
  const msByInd = useMemo(() => {
    const m = {};
    milestones.forEach((x) => { if (x.indicator_id) (m[x.indicator_id] ||= []).push(x); });
    return m;
  }, [milestones]);
  const count = (lvl) => nodes.filter((n) => n.level === lvl).length;
  const poOf = (n) => (programmeOutcomes || []).find((x) => x.id === n.programme_outcome_id);
  const canLink = !!programmeOutcomes && programmeOutcomes.length > 0;
  const linkedOutcomes = nodes.filter((n) => n.level === "outcome" && poOf(n)).length;
  // Which programme indicator a project indicator feeds (schema_v49). Only programme indicators in the same unit are offered.
  async function linkProgrammeIndicator(ind, id) {
    setError("");
    const { error } = await linkIndicator(ind.id, id);
    if (error) return setError(explain(error));
    onChanged();
  }
  const piLink = (ind) => {
    if (!programmeIndicators || programmeIndicators.length === 0) return null;
    const cur = programmeIndicators.find((x) => x.id === ind.programme_indicator_id);
    if (!canLinkProgramme) return cur ? <span className="tag" title={`Feeds ${programmeName}: ${cur.name}`}>→ {cur.code}</span> : null;
    const options = programmeIndicators.filter((x) => x.id === ind.programme_indicator_id || sameUnit(x.unit, ind.unit));
    if (options.length === 0) return <small className="muted no-print" title="Programme indicators must use the same unit as this indicator">No programme indicator in {ind.unit || "this unit"}</small>;
    return (
      <label className="no-print" style={{ display: "inline-flex", gap: ".35rem", alignItems: "center", margin: 0 }}>
        <small>Feeds</small>
        <select value={ind.programme_indicator_id || ""} onChange={(e) => linkProgrammeIndicator(ind, e.target.value)} aria-label={`Programme indicator that ${ind.code || ind.name} feeds`}>
          <option value="">No programme indicator</option>
          {options.map((x) => <option key={x.id} value={x.id}>{x.code} {x.name.length > 50 ? x.name.slice(0, 50) + "…" : x.name}</option>)}
        </select>
      </label>
    );
  };
  const linkSelect = (value, onChange) => !canLink ? null : (
    <label>Contributes to ({programmeName} outcome)
      <select value={value.programme_outcome_id || ""} onChange={(e) => onChange({ ...value, programme_outcome_id: e.target.value })}>
        <option value="">Not linked</option>
        {programmeOutcomes.map((x) => <option key={x.id} value={x.id}>{x.code} {x.title.length > 70 ? x.title.slice(0, 70) + "…" : x.title}</option>)}
      </select>
    </label>
  );
  const linked = inds.filter((i) => i.framework_node_id).length;
  const hasImpact = count("impact") > 0;

  const toggle = (id) => setOpen((s) => { const t = new Set(s); t.has(id) ? t.delete(id) : t.add(id); return t; });

  function nextCode(level, parent) {
    const n = (byParent[parent?.id || "root"] || []).length + 1;
    if (level === "impact" || level === "outcome" || level === "output") return CODE[level] + (nodes.filter((x) => x.level === level).length + 1);
    return parent?.code ? parent.code + "." + n : String(n);
  }
  function startRowAdd(parent) {
    const level = CHILD[parent.level];
    setForm({ ...BLANK, level, parent_id: parent.id, code: nextCode(level, parent) });
    setFormAt(parent.id); setEditing(null);
  }
  function startTopAdd() {
    const level = hasImpact ? "outcome" : "impact";
    const parent = level === "impact" ? null : nodes.find((n) => n.level === PARENT[level]);
    setForm({ ...BLANK, level, parent_id: parent?.id || "", code: nextCode(level, parent) });
    setFormAt("top"); setEditing(null);
  }
  function changeLevel(level) {
    const parent = level === "impact" ? null : nodes.find((n) => n.level === PARENT[level]);
    setForm({ ...form, level, parent_id: parent?.id || "", code: nextCode(level, parent) });
  }
  function changeParent(id) {
    setForm({ ...form, parent_id: id, code: nextCode(form.level, nodes.find((n) => n.id === id)) });
  }

  async function saveNew() {
    setError("");
    if (form.level !== "impact" && !form.parent_id) return setError(`Choose which ${LABEL[PARENT[form.level]].toLowerCase()} this ${LABEL[form.level].toLowerCase()} belongs to.`);
    const { error } = await supabase.from("framework_nodes").insert({
      project_id: projectId, parent_id: form.level === "impact" ? null : form.parent_id, level: form.level, ...clean(form),
      ...(form.level === "outcome" && canLink ? { programme_outcome_id: form.programme_outcome_id || null } : {}),
    });
    if (error) return setError(explain(error));
    setForm(null); setFormAt(null); onChanged();
  }
  async function saveEdit() {
    setError("");
    const { error } = await supabase.from("framework_nodes").update({ ...clean(editing), ...(editing.level === "outcome" && canLink ? { programme_outcome_id: editing.programme_outcome_id || null } : {}) }).eq("id", editing.id);
    if (error) return setError(explain(error));
    setEditing(null); onChanged();
  }
  async function remove(n) {
    setError("");
    if ((byParent[n.id] || []).length) return setError(`"${n.title}" still has ${LABEL[CHILD[n.level]].toLowerCase()}s under it. Delete those first.`);
    const nInd = (indsByNode[n.id] || []).length;
    const ok = window.confirm(nInd ? `Delete "${n.title}"? Its ${nInd} indicator(s) stay in the project but will no longer be linked.` : `Delete "${n.title}"?`);
    if (!ok) return;
    const { error } = await supabase.from("framework_nodes").delete().eq("id", n.id);
    if (error) return setError(explain(error));
    onChanged();
  }

  const formCell = !form ? null : (
    <td colSpan={4}>
      <div className="row" style={{ alignItems: "end" }}>
        <label>Level
          <select value={form?.level} onChange={(e) => changeLevel(e.target.value)} disabled={formAt !== "top"}>
            {LEVELS.map((l) => <option key={l} value={l}>{LABEL[l]}</option>)}
          </select>
        </label>
        {form?.level !== "impact" && (
          <label>Belongs to
            <select value={form?.parent_id} onChange={(e) => changeParent(e.target.value)} disabled={formAt !== "top"}>
              <option value="">Choose a {LABEL[PARENT[form.level]].toLowerCase()}</option>
              {nodes.filter((n) => n.level === PARENT[form.level]).map((n) => <option key={n.id} value={n.id}>{n.code} {n.title.length > 70 ? n.title.slice(0, 70) + "…" : n.title}</option>)}
            </select>
          </label>
        )}
        <label>Code<input className="code" value={form?.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></label>
        {form?.level === "outcome" && linkSelect(form, setForm)}
      </div>
      <label>{LABEL[form?.level]} statement
        <textarea rows={2} value={form?.title} onChange={(e) => setForm({ ...form, title: e.target.value })} autoFocus />
      </label>
      <Fields value={form} onChange={setForm} level={form?.level} />
      <div className="row">
        <button onClick={saveNew} disabled={!form?.title?.trim()}>Add {LABEL[form?.level]?.toLowerCase()}</button>
        <button className="ghost" onClick={() => { setForm(null); setFormAt(null); }}>Cancel</button>
      </div>
    </td>
  );

  function rows(n, depth) {
    const isOpen = open.has(n.id);
    const mine = indsByNode[n.id] || [];
    const isEditing = editing?.id === n.id;
    const out = [];
    out.push(
      <tr key={n.id} className={"rh-row " + n.level}>
        <td style={{ paddingLeft: 10 + depth * 26 }}>
          <button className="ghost rh-arrow" aria-expanded={isOpen} aria-label={isOpen ? "Hide details" : "Show details"} onClick={() => toggle(n.id)}>{isOpen ? "▾" : "▸"}</button>
          <strong>{n.code}</strong> {n.title}
          {n.level === "outcome" && poOf(n) && <> <span className="tag" title={`Contributes to ${programmeName}: ${poOf(n).title}`}>→ {poOf(n).code}</span></>}
        </td>
        <td><span className={"lvl " + n.level}>{LABEL[n.level]}</span></td>
        <td className="num">{mine.length}</td>
        <td>
          {canEdit && (
            <span className="actions">
              {CHILD[n.level] && <button className="ghost" onClick={() => startRowAdd(n)}>+ {LABEL[CHILD[n.level]]}</button>}
              <button className="ghost" onClick={() => { setEditing({ id: n.id, level: n.level, code: n.code || "", title: n.title, assumptions: n.assumptions || "", means_of_verification: n.means_of_verification || "", programme_outcome_id: n.programme_outcome_id || "" }); setForm(null); setFormAt(null); setOpen((s) => new Set(s).add(n.id)); }}>Edit</button>
              <button className="ghost" onClick={() => remove(n)}>Delete</button>
            </span>
          )}
        </td>
      </tr>
    );
    if (isOpen) {
      out.push(
        <tr key={n.id + "-d"} className="rh-detail"><td colSpan={4} style={{ paddingLeft: 36 + depth * 26 }}>
          {isEditing ? (
            <>
              <div className="row">
                <label>Code<input className="code" value={editing.code} onChange={(e) => setEditing({ ...editing, code: e.target.value })} /></label>
                {n.level === "outcome" && linkSelect(editing, setEditing)}
              </div>
              <label>{LABEL[n.level]} statement
                <textarea rows={2} value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
              </label>
              <Fields value={editing} onChange={setEditing} level={n.level} />
              <div className="row">
                <button onClick={saveEdit} disabled={!editing.title.trim()}>Save</button>
                <button className="ghost" onClick={() => setEditing(null)}>Cancel</button>
              </div>
            </>
          ) : (
            <>
              <p className="rh-count"><strong>{LABEL[n.level]}</strong> | {mine.length} {mine.length === 1 ? "indicator" : "indicators"} linked</p>
              {n.level === "outcome" && poOf(n) && <p className="meta"><span><b>Contributes to {programmeName}:</b> {poOf(n).code} {poOf(n).title}</span></p>}
              {(n.means_of_verification || n.assumptions) && (
                <p className="meta">
                  {n.means_of_verification && <span><b>Means of verification:</b> {n.means_of_verification}</span>}
                  {n.assumptions && <span><b>Assumptions:</b> {n.assumptions}</span>}
                </p>
              )}
              {mine.length === 0 && <p className="empty" style={{ padding: 0 }}>No indicators linked to this result yet.</p>}
              {mine.map((ind) => (
                <div className="ind-wrap" key={ind.id}>
                  <div className="node ind-line" style={{ paddingLeft: 0 }}>
                    <span className="lvl indicator">Indicator</span>
                    <span className="grow">{ind.code && <strong>{ind.code} </strong>}{ind.name} <small>{cur[ind.id] ?? "no data"} of {ind.target} {ind.unit} · {ind.frequency}</small></span>
                    <button className="ghost" onClick={() => onSheet(ind)}>Reference sheet</button>
                    {piLink(ind)}
                    <div className="bar mini"><div style={{ width: percent(ind, cur[ind.id]) + "%" }} /></div>
                  </div>
                  <IndicatorMilestones indicator={ind} project={project} periodMonths={periodMonths} projectId={projectId} milestones={msByInd[ind.id] || []} canEdit={canEdit} onChanged={onChanged} />
                </div>
              ))}
              {canEdit && n.level !== "activity" && n.level !== "input" && (
                <button className="ghost" style={{ marginTop: ".4rem" }} onClick={() => onAddIndicator(n)}>+ Link an indicator</button>
              )}
            </>
          )}
        </td></tr>
      );
    }
    if (formAt === n.id && form) out.push(<tr key={n.id + "-f"} className="rh-form">{formCell}</tr>);
    (byParent[n.id] || []).forEach((k) => out.push(...rows(k, depth + 1)));
    return out;
  }

  const roots = byParent.root || [];
  return (
    <>
      <div className="summary-strip" role="group" aria-label="Results summary">
        {[["Impact", count("impact")], ["Outcome", count("outcome")], ["Output", count("output")], ["Activity", count("activity")], ["Input", count("input")], ["Indicators linked", linked]].map(([l, n]) => (
          <div key={l}><strong>{n}</strong><span>{l}</span></div>
        ))}
      </div>
      {programmeOutcomes && (
        <p><small>
          {canLink
            ? `${linkedOutcomes} of ${count("outcome")} outcomes contribute to a ${programmeName} outcome. Choose "Contributes to" when you add or edit an outcome.`
            : `${programmeName} has no programme outcomes yet, so outcomes cannot be linked upward. Choose the programme in the bar and open Frameworks to add them.`}
        </small></p>
      )}
      <p><small>Build the chain from impact down: link each outcome to an impact, each output to an outcome, each activity to an output and each input to an activity. Indicators measure the result they are linked to. A result can only be deleted once nothing sits under it.</small></p>
      {canEdit && !form && <button onClick={startTopAdd} style={{ marginBottom: ".75rem" }}>Add result</button>}
      <h3>Results of {project?.name || "this project"}, from impact down to activities</h3>
      <div className="scroll">
        <table className="rh-table">
          <thead><tr><th>Result</th><th>Level</th><th className="num">Indicators</th><th>Actions</th></tr></thead>
          <tbody>
            {formAt === "top" && form && <tr className="rh-form">{formCell}</tr>}
            {roots.flatMap((n) => rows(n, 0))}
            {roots.length === 0 && formAt !== "top" && <tr><td colSpan={4} className="empty">{canEdit ? "No results yet. Add an impact first." : "No results have been set up for this project yet."}</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
