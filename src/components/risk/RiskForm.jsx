import { useState } from "react";
import { supabase } from "../../supabaseClient";
import { explain } from "../../lib/crud";
import { CATEGORIES, LIKELIHOOD, IMPACT, SCALE_HELP, BAND_LABEL, bandOf, today, addDays } from "../../lib/risks.js";

// Add a risk, or change one. The rating is likelihood x impact. The owner is one named person who watches the risk.
// Linking a risk to a framework item shows that item's assumption, so the two are read together.
export default function RiskForm({ initial, projects, staff, nodes, me, onClose, onSaved }) {
  const editing = !!initial?.id;
  const [f, setF] = useState({
    project_id: initial?.project_id || "", title: initial?.title || "", category: initial?.category || CATEGORIES[0],
    framework_node_id: initial?.framework_node_id || "", description: initial?.description || "",
    likelihood: initial?.likelihood || 3, impact: initial?.impact || 3, mitigation: initial?.mitigation || "", contingency: initial?.contingency || "",
    owner_id: initial?.owner_id || me, review_due: initial?.review_due || addDays(today(), 90),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k, v) => setF((p) => ({ ...p, [k]: v, ...(k === "project_id" ? { framework_node_id: "" } : {}) }));

  const score = Number(f.likelihood) * Number(f.impact);
  const band = bandOf(score);
  const owners = staff.filter((s) => s.active !== false || s.id === f.owner_id);
  const projectNodes = nodes.filter((n) => n.project_id === f.project_id);
  const linked = nodes.find((n) => n.id === f.framework_node_id);

  async function save() {
    if (!f.project_id) return setError("Choose the project this risk belongs to.");
    if (!f.title.trim()) return setError("Give the risk a short title.");
    if (!f.owner_id) return setError("Choose who owns this risk.");
    setBusy(true); setError("");
    const row = {
      title: f.title.trim(), description: f.description.trim() || null, category: f.category, framework_node_id: f.framework_node_id || null,
      owner_id: f.owner_id, likelihood: Number(f.likelihood), impact: Number(f.impact),
      mitigation: f.mitigation.trim() || null, contingency: f.contingency.trim() || null, review_due: f.review_due || null,
    };
    let res;
    if (editing) res = await supabase.from("risks").update(row).eq("id", initial.id).select("id");
    else res = await supabase.from("risks").insert({ ...row, project_id: f.project_id }).select("id, ref_no");
    setBusy(false);
    if (res.error) return setError(explain(res.error));
    if (!res.data?.length) return setError("Nothing was saved. You may not have permission.");
    onSaved(editing ? "Risk updated." : `Risk logged as ${res.data[0].ref_no}.`, res.data[0].id);
  }

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label={editing ? "Edit risk" : "Log a risk"}>
        <div className="modal-head"><div><h2>{editing ? `Edit ${initial.ref_no}` : "Log a risk"}</h2><small>Describe the risk, not a person. Say what could go wrong, why, and what it would mean for the project.</small></div></div>
        <div className="modal-body">
          <div className="reg-grid">
            <label>Project<select value={f.project_id} disabled={editing} onChange={(e) => set("project_id", e.target.value)}><option value="">Choose a project…</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</select></label>
            <label>Category<select value={f.category} onChange={(e) => set("category", e.target.value)}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
            <label className="wide">Risk (short title)<input value={f.title} onChange={(e) => set("title", e.target.value)} placeholder="For example: Partner clinics close during the election period" autoFocus={!editing} /></label>
            <label className="wide">What could happen, and why
              <textarea rows="3" value={f.description} onChange={(e) => set("description", e.target.value)} placeholder="The cause, what would happen, and what it would mean for the results." />
            </label>
            <label className="wide">Result it puts at risk <small>(optional)</small>
              <select value={f.framework_node_id} disabled={!f.project_id} onChange={(e) => set("framework_node_id", e.target.value)}>
                <option value="">{f.project_id ? "Not linked to a framework item" : "Choose a project first"}</option>
                {projectNodes.map((n) => <option key={n.id} value={n.id}>{[n.code, n.title].filter(Boolean).join(" · ")}</option>)}
              </select>
              {linked?.assumptions && <span className="rk-assumption"><b>Assumption on the framework:</b> {linked.assumptions}</span>}
            </label>
          </div>

          <div className="reg-section">
            <h3>How serious is it?</h3>
            <div className="reg-grid">
              <label>Likelihood<select value={f.likelihood} onChange={(e) => set("likelihood", e.target.value)}>{Object.entries(LIKELIHOOD).map(([k, v]) => <option key={k} value={k}>{k} · {v}</option>)}</select></label>
              <label>Impact if it happens<select value={f.impact} onChange={(e) => set("impact", e.target.value)}>{Object.entries(IMPACT).map(([k, v]) => <option key={k} value={k}>{k} · {v}</option>)}</select></label>
              <div><small>Rating</small><br /><span className={"rk-chip " + band}>{BAND_LABEL[band]} · {score} of 25</span></div>
            </div>
            <details className="rk-help"><summary>How to score</summary>
              <ul>{SCALE_HELP.likelihood.map((t, i) => <li key={t}><b>Likelihood {i + 1}.</b> {t}</li>)}{SCALE_HELP.impact.map((t, i) => <li key={t}><b>Impact {i + 1}.</b> {t}</li>)}</ul>
            </details>
          </div>

          <div className="reg-section">
            <h3>What we are doing about it</h3>
            <div className="reg-grid">
              <label className="wide">Mitigation <small>(how we make it less likely or less harmful)</small><textarea rows="3" value={f.mitigation} onChange={(e) => set("mitigation", e.target.value)} /></label>
              <label className="wide">If it happens <small>(our fallback plan)</small><textarea rows="2" value={f.contingency} onChange={(e) => set("contingency", e.target.value)} /></label>
              <label>Owner<select value={f.owner_id} onChange={(e) => set("owner_id", e.target.value)}>{owners.map((s) => <option key={s.id} value={s.id}>{s.full_name}{s.active === false ? " (inactive)" : ""}</option>)}</select></label>
              <label>Next review<input type="date" value={f.review_due} onChange={(e) => set("review_due", e.target.value)} /></label>
            </div>
          </div>
          {error && <p className="error">{error}</p>}
        </div>
        <div className="modal-foot"><button type="button" className="ghost" onClick={onClose} disabled={busy}>Cancel</button><button type="button" onClick={save} disabled={busy}>{busy ? "Saving…" : editing ? "Save changes" : "Log risk"}</button></div>
      </div>
    </div>
  );
}
