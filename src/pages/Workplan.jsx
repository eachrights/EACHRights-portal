import { Fragment, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";
import { SECTION_LABELS } from "../lib/donorImport";
import { changeRow, removeRow, ask, explain } from "../lib/crud";
import RowActions from "../components/RowActions.jsx";

const SHOW_FIRST = 8;
const EMPTY_ITEM = { section: "activity", activity: "", ref: "", description: "", person: "", organisation: "", periods: [], risk: "", mitigation: "" };

export default function Workplan({ canEdit, initialProjectId }) {
  const [projects, setProjects] = useState([]);
  const [projectId, setProjectId] = useState("");
  const [d, setD] = useState(null);
  const [tab, setTab] = useState("activities");
  const [showAll, setShowAll] = useState(false);
  const [note, setNote] = useState(null);
  const [extra, setExtra] = useState(0);
  // activities
  const [addAct, setAddAct] = useState(null);   // { parent_id, code, title }
  const [editAct, setEditAct] = useState(null); // { id, code, title }
  // workplan items
  const [item, setItem] = useState(null);       // null | { id?, ...fields }

  useEffect(() => {
    supabase.from("projects").select("id, code, name, donor_id").order("code").then(({ data }) => {
      setProjects(data || []);
      if (data?.length) setProjectId(data.find((x) => x.id === initialProjectId)?.id || data[0].id);
    });
  }, []);

  async function load() {
    if (!projectId) return;
    const proj = projects.find((x) => x.id === projectId);
    const [n, i, w, dn] = await Promise.all([
      supabase.from("framework_nodes").select("*").eq("project_id", projectId).order("code"),
      supabase.from("indicators").select("id, framework_node_id").eq("project_id", projectId),
      supabase.from("workplan_items").select("*").eq("project_id", projectId).order("sort"),
      proj?.donor_id ? supabase.from("donors").select("period_months").eq("id", proj.donor_id).maybeSingle() : { data: null },
    ]);
    setD({ nodes: n.data || [], inds: i.data || [], items: w.data || [], months: dn.data?.period_months || 6 });
  }
  useEffect(() => { setD(null); setAddAct(null); setEditAct(null); setItem(null); setNote(null); setShowAll(false); setExtra(0); load(); }, [projectId, projects.length]);

  const byId = useMemo(() => Object.fromEntries((d?.nodes || []).map((x) => [x.id, x])), [d]);
  if (!d) return <section><h1>Workplan</h1><p className="loading">{projects.length === 0 ? "No projects yet." : "Loading…"}</p></section>;

  const count = (lvl) => d.nodes.filter((x) => x.level === lvl).length;
  const linked = d.inds.filter((x) => x.framework_node_id).length;
  const activities = d.nodes.filter((x) => x.level === "activity");
  const outputs = d.nodes.filter((x) => x.level === "output");
  const shown = showAll ? activities : activities.slice(0, SHOW_FIRST);
  const done = (n) => { setNote(n); load(); };

  // ---------- activities ----------
  function startAddActivity() {
    const parent = outputs[0];
    setAddAct({ parent_id: parent?.id || "", code: parent ? nextCode(parent.id) : "", title: "" });
    setEditAct(null);
  }
  const nextCode = (parentId) => `${byId[parentId]?.code || ""}${byId[parentId]?.code ? "." : ""}${activities.filter((x) => x.parent_id === parentId).length + 1}`;
  async function saveActivity() {
    const { error } = await supabase.from("framework_nodes").insert({ project_id: projectId, parent_id: addAct.parent_id, level: "activity", code: addAct.code, title: addAct.title });
    if (error) return setNote({ type: "error", text: explain(error) });
    setAddAct(null); done({ type: "ok", text: "Activity added" });
  }
  async function saveActivityEdit() {
    const err = await changeRow("framework_nodes", editAct.id, { code: editAct.code, title: editAct.title });
    setEditAct(null); done(err ? { type: "error", text: err } : { type: "ok", text: "Activity updated" });
  }
  async function deleteActivity(a) {
    if (!ask(`Delete the activity "${a.title}"? Indicators linked to it will be kept but unlinked.`)) return;
    const err = await removeRow("framework_nodes", a.id);
    done(err ? { type: "error", text: err } : { type: "ok", text: "Activity deleted" });
  }

  // ---------- workplan items ----------
  const nPeriods = Math.max(2, extra, ...d.items.map((x) => Math.max(0, ...x.periods, ...x.reallocated)));
  const periods = Array.from({ length: nPeriods }, (_, i) => i + 1);
  const groups = [];
  d.items.forEach((x) => {
    const key = x.section + "|" + (x.activity || "");
    let g = groups.find((y) => y.key === key);
    if (!g) groups.push((g = { key, title: x.activity || SECTION_LABELS[x.section], items: [] }));
    g.items.push(x);
  });
  const groupNames = [...new Set(d.items.map((x) => x.activity).filter(Boolean))];

  async function saveItem() {
    const payload = {
      section: item.section, activity: item.activity.trim() || null, ref: item.ref.trim() || null, description: item.description.trim(),
      person: item.person.trim() || null, organisation: item.organisation.trim() || null,
      periods: [...item.periods].sort((a, b) => a - b), risk: item.risk.trim() || null, mitigation: item.mitigation.trim() || null,
    };
    if (item.id) {
      const err = await changeRow("workplan_items", item.id, payload);
      if (err) return setNote({ type: "error", text: err });
    } else {
      const sort = Math.max(0, ...d.items.map((x) => x.sort || 0)) + 1;
      const { error } = await supabase.from("workplan_items").insert({ ...payload, project_id: projectId, sort });
      if (error) return setNote({ type: "error", text: explain(error) });
    }
    setItem(null); done({ type: "ok", text: item.id ? "Workplan item updated" : "Workplan item added" });
  }
  async function deleteItem(x) {
    if (!ask(`Delete "${x.description}" from the workplan?`)) return;
    const err = await removeRow("workplan_items", x.id);
    done(err ? { type: "error", text: err } : { type: "ok", text: "Workplan item deleted" });
  }
  // click a period cell to plan or unplan that period
  async function togglePeriod(x, p) {
    if (!canEdit) return;
    const next = x.periods.includes(p) ? x.periods.filter((n) => n !== p) : [...x.periods, p].sort((a, b) => a - b);
    const err = await changeRow("workplan_items", x.id, { periods: next, reallocated: x.reallocated.filter((n) => n !== p) });
    if (err) return setNote({ type: "error", text: err });
    load();
  }
  const setI = (k) => (e) => setItem({ ...item, [k]: e.target.value });
  const head = (p) => <th key={p} className="pc" title={`Months ${(p - 1) * d.months + 1} to ${p * d.months}`}>P{p}</th>;

  return (
    <section>
      <h1>Workplan</h1>
      <div className="card row">
        <label>Project
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.code}: {p.name}</option>)}
          </select>
        </label>
      </div>

      <div className="summary-strip" role="group" aria-label="Framework summary">
        {[["Impact", count("impact")], ["Outcome", count("outcome")], ["Output", count("output")], ["Activity", count("activity")], ["Indicators linked", linked]].map(([l, n]) => (
          <div key={l}><strong>{n}</strong><span>{l}</span></div>
        ))}
        {activities.length > SHOW_FIRST && tab === "activities" && <button className="ghost" onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : "Show all"}</button>}
      </div>

      {note && <p className={note.type === "ok" ? "notice" : "error"}>{note.text}</p>}
      <div className="tabs">
        <button className={tab === "activities" ? "on" : ""} onClick={() => setTab("activities")}>Activities ({activities.length})</button>
        <button className={tab === "workplan" ? "on" : ""} onClick={() => setTab("workplan")}>Workplan ({d.items.length})</button>
      </div>

      {tab === "activities" && (
        <>
          {canEdit && !addAct && (outputs.length > 0
            ? <p><button onClick={startAddActivity}>Add activity</button></p>
            : <p><small>Activities sit under outputs. Add an impact, outcome and output first under M&E, Frameworks.</small></p>)}
          {addAct && (
            <div className="card grid">
              <label>Under output
                <select value={addAct.parent_id} onChange={(e) => setAddAct({ ...addAct, parent_id: e.target.value, code: nextCode(e.target.value) })}>
                  {outputs.map((o) => <option key={o.id} value={o.id}>{o.code} {o.title}</option>)}
                </select>
              </label>
              <label>Code<input value={addAct.code} onChange={(e) => setAddAct({ ...addAct, code: e.target.value })} /></label>
              <label className="wide">Activity<input value={addAct.title} onChange={(e) => setAddAct({ ...addAct, title: e.target.value })} autoFocus /></label>
              <div className="row"><button onClick={saveActivity} disabled={!addAct.title || !addAct.parent_id}>Add activity</button><button className="ghost" onClick={() => setAddAct(null)}>Cancel</button></div>
            </div>
          )}
          <div className="scroll">
            <table>
              <thead><tr><th>Code</th><th>Activity</th><th>Output</th><th>Outcome</th>{canEdit && <th></th>}</tr></thead>
              <tbody>
                {activities.length === 0 && <tr><td colSpan={5} className="empty">No activities yet.</td></tr>}
                {shown.map((a) => {
                  const out = byId[a.parent_id], oc = out && byId[out.parent_id];
                  const editing = editAct?.id === a.id;
                  return (
                    <tr key={a.id}>
                      <td>{editing ? <input value={editAct.code || ""} onChange={(e) => setEditAct({ ...editAct, code: e.target.value })} /> : a.code}</td>
                      <td>{editing ? <input value={editAct.title} onChange={(e) => setEditAct({ ...editAct, title: e.target.value })} /> : a.title}</td>
                      <td><small>{out ? `${out.code} ${out.title}` : ""}</small></td>
                      <td><small>{oc ? `${oc.code} ${oc.title}` : ""}</small></td>
                      {canEdit && <td>{editing
                        ? <span className="row-actions"><button onClick={saveActivityEdit} disabled={!editAct.title}>Save</button><button className="ghost" onClick={() => setEditAct(null)}>Cancel</button></span>
                        : <RowActions onEdit={() => { setEditAct({ id: a.id, code: a.code, title: a.title }); setAddAct(null); }} onDelete={() => deleteActivity(a)} />}</td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!showAll && activities.length > SHOW_FIRST && <p><small>Showing {SHOW_FIRST} of {activities.length}.</small></p>}
        </>
      )}

      {tab === "workplan" && (
        <>
          {canEdit && !item && <p className="row"><button onClick={() => setItem({ ...EMPTY_ITEM })}>Add workplan item</button><button className="ghost" onClick={() => setExtra(nPeriods + 1)}>Add period (P{nPeriods + 1})</button></p>}
          {item && (
            <div className="card">
              <div className="grid">
                <label>Section
                  <select value={item.section} onChange={setI("section")}>{Object.entries(SECTION_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                </label>
                <label>Activity group (optional)<input list="wp-groups" value={item.activity} onChange={setI("activity")} /></label>
                <datalist id="wp-groups">{groupNames.map((g) => <option key={g} value={g} />)}</datalist>
                <label>Ref<input value={item.ref} onChange={setI("ref")} placeholder="e.g. 1.1" /></label>
                <label className="wide">Sub-activity<input value={item.description} onChange={setI("description")} autoFocus /></label>
                <label>Responsible person<input value={item.person} onChange={setI("person")} /></label>
                <label>Organisation<input value={item.organisation} onChange={setI("organisation")} /></label>
                <label className="wide">Risk<input value={item.risk} onChange={setI("risk")} /></label>
                <label className="wide">Mitigation<input value={item.mitigation} onChange={setI("mitigation")} /></label>
              </div>
              <p className="row"><strong>Planned in:</strong>
                {periods.map((p) => (
                  <label className="inline" key={p}><input type="checkbox" checked={item.periods.includes(p)} onChange={(e) => setItem({ ...item, periods: e.target.checked ? [...item.periods, p] : item.periods.filter((n) => n !== p) })} />P{p}</label>
                ))}
              </p>
              <p className="row"><button onClick={saveItem} disabled={!item.description.trim()}>{item.id ? "Save changes" : "Add item"}</button><button className="ghost" onClick={() => setItem(null)}>Cancel</button></p>
            </div>
          )}
          <div className="scroll">
            <table className="plan-table">
              <thead><tr><th>Ref</th><th>Sub-activity</th><th>Responsible</th>{periods.map(head)}<th>Risks</th>{canEdit && <th></th>}</tr></thead>
              <tbody>
                {d.items.length === 0 && <tr><td colSpan={5 + periods.length} className="empty">No workplan yet. {canEdit ? "Add an item, or import a donor workbook under Projects." : ""}</td></tr>}
                {groups.map((g) => (
                  <Fragment key={g.key}>
                    <tr className="grp"><td colSpan={4 + periods.length + (canEdit ? 1 : 0)}>{g.title}</td></tr>
                    {g.items.map((x) => (
                      <tr key={x.id}>
                        <td>{x.ref}</td><td>{x.description}</td>
                        <td><small>{[x.person, x.organisation].filter(Boolean).join(", ")}</small></td>
                        {periods.map((p) => (
                          <td key={p} className={"pc" + (x.periods.includes(p) ? " on" : x.reallocated.includes(p) ? " re" : "") + (canEdit ? " tap" : "")}
                            onClick={() => togglePeriod(x, p)} title={canEdit ? "Click to plan or unplan this period" : ""}>
                            {x.periods.includes(p) ? "✓" : x.reallocated.includes(p) ? "R" : ""}
                          </td>
                        ))}
                        <td>{(x.risk || x.mitigation) && <details><summary>View</summary><small><strong>Risk:</strong> {x.risk}<br /><strong>Mitigation:</strong> {x.mitigation}</small></details>}</td>
                        {canEdit && <td><RowActions onEdit={() => setItem({ id: x.id, section: x.section, activity: x.activity || "", ref: x.ref || "", description: x.description, person: x.person || "", organisation: x.organisation || "", periods: x.periods, risk: x.risk || "", mitigation: x.mitigation || "" })} onDelete={() => deleteItem(x)} /></td>}
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <p><small>✓ planned in that period · R reallocated{canEdit ? " · click a period to change it" : ""}</small></p>
        </>
      )}
    </section>
  );
}
