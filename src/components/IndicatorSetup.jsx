import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { removeRow, changeRow, ask, explain } from "../lib/crud";
import RowActions from "./RowActions.jsx";
import BreakdownConfig from "./BreakdownConfig.jsx";

const EMPTY_IND = { project_id: "", framework_node_id: "", code: "", name: "", means_of_verification: "", assumptions: "", unit: "", baseline: "", target: "", frequency: "quarterly", aggregation: "sum", data_source: "", disaggregation: "", disagg_config: [], evidence_required: false, min_value: "", max_value: "" };

// Add, edit and delete the indicators of a project. Framework editors can add and edit (donors that only accept
// their own library are enforced by the database); only IT can delete, because that deletes the indicator's data.
export default function IndicatorSetup({ canDelete, projectId }) {
  const [projects, setProjects] = useState([]);
  const [indicators, setIndicators] = useState([]);
  const [nodes, setNodes] = useState([]);
  const blank = () => ({ ...EMPTY_IND, project_id: projectId || "" });
  const [ind, setInd] = useState(blank);
  const [editInd, setEditInd] = useState(null);
  const [note, setNote] = useState(null);

  async function load() {
    const [b, c, d] = await Promise.all([
      supabase.from("projects").select("id, code").order("code"),
      supabase.from("indicators").select("*, projects(code), framework_nodes(code, title)").eq("project_id", projectId).order("name"),
      supabase.from("framework_nodes").select("id, project_id, level, code, title").order("code"),
    ]);
    setProjects(b.data || []); setIndicators(c.data || []); setNodes(d.data || []);
  }
  useEffect(() => { setInd(blank()); setEditInd(null); setNote(null); load(); }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  const done = (n) => { setNote(n); load(); };

  async function addIndicator() {
    const payload = { ...ind, code: ind.code.trim() || null, means_of_verification: ind.means_of_verification.trim() || null, assumptions: ind.assumptions.trim() || null, framework_node_id: ind.framework_node_id || null, disagg_config: (ind.disagg_config || []).map(({ _text, ...d }) => d).filter((d) => d.options.length > 0), baseline: ind.baseline === "" ? null : ind.baseline, target: ind.target === "" ? null : ind.target, min_value: ind.min_value === "" ? null : ind.min_value, max_value: ind.max_value === "" ? null : ind.max_value };
    if (editInd) {
      const err = await changeRow("indicators", editInd, payload);
      if (err) return setNote({ type: "error", text: err });
      setInd(blank()); setEditInd(null);
      return done({ type: "ok", text: "Indicator updated" });
    }
    const { error } = await supabase.from("indicators").insert(payload);
    if (error) return setNote({ type: "error", text: explain(error) });
    setInd(blank());
    done({ type: "ok", text: "Indicator added" });
  }
  function startEditInd(i) {
    setInd({ project_id: i.project_id, framework_node_id: i.framework_node_id || "", code: i.code || "", name: i.name, means_of_verification: i.means_of_verification || "", assumptions: i.assumptions || "", unit: i.unit || "", baseline: i.baseline ?? "", target: i.target ?? "", frequency: i.frequency, aggregation: i.aggregation, data_source: i.data_source || "", disaggregation: i.disaggregation || "", disagg_config: i.disagg_config || [], evidence_required: !!i.evidence_required, min_value: i.min_value ?? "", max_value: i.max_value ?? "" });
    setEditInd(i.id); setNote(null); window.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function deleteIndicator(i) {
    if (!ask(`Delete the indicator "${i.name}"?\n\nAll values entered for it (including approved ones) will be deleted too. This cannot be undone.`)) return;
    const err = await removeRow("indicators", i.id);
    if (editInd === i.id) { setInd(blank()); setEditInd(null); }
    done(err ? { type: "error", text: err } : { type: "ok", text: "Indicator deleted" });
  }

  return (
    <>
      {note && <p className={note.type === "ok" ? "notice" : "error"}>{note.text}</p>}
          <div className="card grid">
            {editInd && <div className="editing-bar wide">Editing an indicator <button className="ghost" onClick={() => { setInd(blank()); setEditInd(null); }}>Cancel editing</button></div>}
            <label>Project
              <select disabled value={ind.project_id} onChange={(e) => setInd({ ...ind, project_id: e.target.value, framework_node_id: "" })}>
                <option value="">Select project</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.code}</option>)}
              </select>
            </label>
            <label>Donor code (from the donor's library)<input value={ind.code} onChange={(e) => setInd({ ...ind, code: e.target.value })} /></label>
            <label>Indicator name<input value={ind.name} onChange={(e) => setInd({ ...ind, name: e.target.value })} /></label>
            <label>Unit<input value={ind.unit} onChange={(e) => setInd({ ...ind, unit: e.target.value })} /></label>
            <label>Baseline<input type="number" value={ind.baseline} onChange={(e) => setInd({ ...ind, baseline: e.target.value })} /></label>
            <label>Target<input type="number" value={ind.target} onChange={(e) => setInd({ ...ind, target: e.target.value })} /></label>
            <label>Lowest value allowed<small>Optional. A value below this is refused.</small><input type="number" value={ind.min_value} onChange={(e) => setInd({ ...ind, min_value: e.target.value })} /></label>
            <label>Highest value allowed<small>Optional. A value above this is refused. An indicator in % is held to 0-100.</small><input type="number" value={ind.max_value} onChange={(e) => setInd({ ...ind, max_value: e.target.value })} /></label>
            <label>Linked to framework item
              <select value={ind.framework_node_id} onChange={(e) => setInd({ ...ind, framework_node_id: e.target.value })}>
                <option value="">Not linked</option>
                {nodes.filter((n) => n.project_id === ind.project_id && n.level !== "activity").map((n) => <option key={n.id} value={n.id}>{n.code} {n.title}</option>)}
              </select>
            </label>
            <label>Collection frequency
              <select value={ind.frequency} onChange={(e) => setInd({ ...ind, frequency: e.target.value })}>
                {["monthly", "quarterly", "biannual", "annual", "one-off"].map((x) => <option key={x}>{x}</option>)}
              </select>
            </label>
            <label>Counts as
              <select value={ind.aggregation} onChange={(e) => setInd({ ...ind, aggregation: e.target.value })}>
                <option value="sum">Running total</option><option value="latest">Latest value</option><option value="average">Average</option>
              </select>
            </label>
            <label className="wide">Data source<input value={ind.data_source} onChange={(e) => setInd({ ...ind, data_source: e.target.value })} /></label>
            <label className="wide">Means of verification<input value={ind.means_of_verification} onChange={(e) => setInd({ ...ind, means_of_verification: e.target.value })} /></label>
            <label className="wide">Assumptions<input value={ind.assumptions} onChange={(e) => setInd({ ...ind, assumptions: e.target.value })} /></label>
            <label className="wide">Disaggregation (for example sex, age group, location)<input value={ind.disaggregation} onChange={(e) => setInd({ ...ind, disaggregation: e.target.value })} /></label>
            <label className="wide inline"><input type="checkbox" checked={!!ind.evidence_required} onChange={(e) => setInd({ ...ind, evidence_required: e.target.checked })} />Evidence required: every value entered for this indicator needs at least one attached file, and cannot be approved without it</label>
            <BreakdownConfig config={ind.disagg_config || []} onChange={(c) => setInd({ ...ind, disagg_config: c })} />
            <button onClick={addIndicator} disabled={!ind.project_id || !ind.name}>{editInd ? "Save changes" : "Add indicator"}</button>
          </div>
          <table>
            <thead><tr><th>Project</th><th>Indicator</th><th>Framework item</th><th>Frequency</th><th>Counts as</th><th>Baseline</th><th>Target</th><th></th></tr></thead>
            <tbody>
              {indicators.map((i) => (
                <tr key={i.id}><td>{i.projects?.code}</td><td>{i.code && <strong>{i.code} </strong>}{i.name} <small>{i.unit}</small>{i.evidence_required && <small> · evidence required</small>}</td><td>{i.framework_nodes ? `${i.framework_nodes.code} ${i.framework_nodes.title}` : <small>Not linked</small>}</td><td>{i.frequency}</td><td>{{ sum: "Running total", latest: "Latest value", average: "Average" }[i.aggregation]}</td><td>{i.baseline}</td><td>{i.target}</td><td><RowActions onEdit={() => startEditInd(i)} onDelete={canDelete ? () => deleteIndicator(i) : undefined} /></td></tr>
              ))}
            </tbody>
          </table>
    </>
  );
}
