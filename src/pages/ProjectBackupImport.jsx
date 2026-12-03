import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { readBackupFile, importBackup, BACKUP_PROJECT_FIELDS } from "../lib/projectBundle";

// Brings a whole project back from a backup file made with "Export backup": details, framework, indicators with
// reference sheets and approved values, workplan, budget and milestones.
export default function ProjectBackupImport({ canCreate, projects, onDone, onCancel }) {
  const [bundle, setBundle] = useState(null);
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [donors, setDonors] = useState([]);
  const [target, setTarget] = useState(canCreate ? "new" : "existing");
  const [f, setF] = useState({ code: "", name: "", existing: "", replace: true });

  useEffect(() => { supabase.from("donors").select("id, name").then(({ data }) => setDonors(data || [])); }, []);

  async function choose(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(""); setBundle(null); setFileName(file.name);
    try {
      const b = await readBackupFile(file);
      setBundle(b);
      setF((x) => ({ ...x, code: b.project.code || "", name: b.project.name || "" }));
    } catch (err) { setError(err.message); }
  }

  const count = (k) => (bundle?.[k] || []).length;
  const nValues = (bundle?.indicators || []).reduce((s, i) => s + (i.values || []).length, 0);
  const ready = bundle && (target === "new" ? f.code.trim() && f.name.trim() : f.existing);

  async function save() {
    setBusy(true); setError("");
    let createdId = null;
    try {
      let projectId = f.existing;
      if (target === "new") {
        const p = Object.fromEntries(BACKUP_PROJECT_FIELDS.map((k) => [k, bundle.project[k] ?? null]));
        const { data, error: e1 } = await supabase.from("projects").insert({
          ...p, code: f.code.trim(), name: f.name.trim(), currency: p.currency || "KES", status: p.status || "active",
          donor_id: donors.find((d) => d.name.toLowerCase() === String(p.donor || "").toLowerCase())?.id || null,
        }).select("id").single();
        if (e1) throw new Error(/duplicate/i.test(e1.message) ? "A project with that code already exists. Change the code, or add to the existing project instead." : e1.message);
        projectId = createdId = data.id;
      }
      const counts = await importBackup(projectId, bundle, target === "existing" && f.replace);
      onDone(projectId, counts);
    } catch (err) {
      if (createdId) await supabase.from("projects").delete().eq("id", createdId);   // all or nothing: do not leave an empty project behind
      setError(err.message); setBusy(false);
    }
  }

  return (
    <div className="card">
      <h2>Import a project backup</h2>
      <p><small>Choose a .json file made with “Export backup”. The file is read in your browser, and nothing is saved until you press Import.</small></p>
      <input type="file" accept=".json,application/json" onChange={choose} />
      {error && <p className="error">{error}</p>}
      {bundle && (
        <>
          <h3>{fileName}</h3>
          <p><small>{bundle.project.code}: {bundle.project.name}{bundle.exported ? ` · exported ${bundle.exported.slice(0, 10)}` : ""}</small></p>
          <ul className="plain">
            <li>Framework items: {count("nodes")}</li>
            <li>Indicators: {count("indicators")} ({nValues} approved values, {(bundle.indicators || []).filter((i) => i.sheet).length} reference sheets)</li>
            <li>Workplan items: {count("workplan")} · Budget lines: {count("budget")} · Milestones: {count("milestones")}</li>
          </ul>
          <h3>Where should it go?</h3>
          <div className="row">
            {canCreate && <label><input type="radio" checked={target === "new"} onChange={() => setTarget("new")} /> Create a new project</label>}
            <label><input type="radio" checked={target === "existing"} onChange={() => setTarget("existing")} /> Add to an existing project</label>
          </div>
          {target === "new" ? (
            <div className="grid">
              <label>Project code *<input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></label>
              <label>Project title *<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
            </div>
          ) : (
            <div className="grid">
              <label>Project
                <select value={f.existing} onChange={(e) => setF({ ...f, existing: e.target.value })}>
                  <option value="">Choose a project</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.code}: {p.name}</option>)}
                </select>
              </label>
              <label className="wide"><input type="checkbox" checked={f.replace} onChange={(e) => setF({ ...f, replace: e.target.checked })} /> Replace the project's framework, indicators (and their data), workplan, budget and milestones <small>(without this, the import only works on a project that has no framework or indicators yet)</small></label>
            </div>
          )}
        </>
      )}
      <div className="row" style={{ marginTop: "1rem" }}>
        <button onClick={save} disabled={busy || !ready}>{busy ? "Importing…" : "Import"}</button>
        <button className="ghost" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </div>
  );
}
