import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { readDonorWorkbook, checkImport, SECTION_LABELS } from "../lib/donorImport";

const FREQ_BY_MONTHS = { 1: "monthly", 3: "quarterly", 6: "biannual", 12: "annual" };
const fmt = (n) => Number(n).toLocaleString("en-GB", { maximumFractionDigits: 2 });

export default function ProjectImport({ canCreate, projects, onDone, onCancel }) {
  const [donors, setDonors] = useState([]);
  const [library, setLibrary] = useState([]);
  const [parsed, setParsed] = useState(null);
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState(canCreate ? "new" : "existing");
  const [f, setF] = useState({ code: "", name: "", start_date: "", existing: "", replace: true });

  useEffect(() => {
    supabase.from("donors").select("*").order("name").then(({ data }) => setDonors(data || []));
    supabase.from("donor_indicators").select("donor_id, code, is_core").then(({ data }) => setLibrary(data || []));
  }, []);

  const donor = parsed && donors.find((d) => d.name.toLowerCase() === parsed.donorHint.toLowerCase());
  const lib = donor ? library.filter((x) => x.donor_id === donor.id) : [];
  const checks = parsed ? checkImport(parsed, donor, lib) : [];
  if (parsed && !donor) checks.push({ level: "warn", text: "The donor was not recognised, so it will be imported without the donor's rules. Add the donor under donors first if you want them checked." });
  const nothing = parsed && !parsed.workplan.items.length && !parsed.budget.lines.length && !parsed.milestones.length;

  async function choose(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(""); setParsed(null); setFileName(file.name);
    try {
      const p = await readDonorWorkbook(file);
      setParsed(p);
      setF((x) => ({ ...x, code: p.grant.reference || "", name: p.grant.title || "" }));
    } catch (err) {
      setError("That file could not be read as an Excel workbook: " + err.message);
    }
  }

  const total = parsed ? parsed.budget.lines.reduce((s, l) => s + l.amounts.reduce((a, b) => a + b, 0), 0) : 0;
  const ready = parsed && !nothing && (target === "new" ? f.code.trim() && f.name.trim() : f.existing);

  async function save() {
    setBusy(true); setError("");
    try {
      let projectId = f.existing;
      if (target === "new") {
        const { data, error: e1 } = await supabase.from("projects").insert({
          code: f.code.trim(), name: f.name.trim(), donor: donor?.name || null, donor_id: donor?.id || null,
          grant_number: parsed.grant.reference || null, currency: donor?.currency || "GBP",
          budget: parsed.budget.lines.length ? Math.round(total * 100) / 100 : null, status: "active",
          start_date: f.start_date || null, reporting_frequency: FREQ_BY_MONTHS[donor?.period_months] || null,
        }).select().single();
        if (e1) throw new Error(/duplicate/i.test(e1.message) ? "A project with that code already exists. Choose it under 'Add to an existing project' instead." : e1.message);
        projectId = data.id;
      } else if (canCreate && donor) {
        const cur = projects.find((p) => p.id === projectId);
        const patch = {};
        if (!cur.donor_id) patch.donor_id = donor.id;
        if (!cur.donor) patch.donor = donor.name;
        if (!cur.grant_number && parsed.grant.reference) patch.grant_number = parsed.grant.reference;
        if (Object.keys(patch).length) await supabase.from("projects").update(patch).eq("id", projectId);
      }
      const plan = {
        workplan: parsed.workplan.items,
        budget: parsed.budget.lines,
        milestones: parsed.milestones,
      };
      const { data: counts, error: e2 } = await supabase.rpc("import_project_plan", { p_project: projectId, p_plan: plan, p_replace: target === "existing" && f.replace });
      if (e2) throw new Error(e2.message + (target === "new" ? " The project was created but is empty. Import again into it with 'Add to an existing project'." : ""));
      onDone(projectId, counts);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <h2>Import from a donor workbook</h2>
      <p><small>Choose the donor's planning workbook (for AmplifyChange, the Project Planning Worksheet). The file is read in your browser, and nothing is saved until you press Import.</small></p>
      <input type="file" accept=".xlsx,.xlsm" onChange={choose} />
      {error && <p className="error">{error}</p>}

      {parsed && (
        <>
          <h3>{fileName}</h3>
          <p><small>{parsed.grant.organisation}{parsed.grant.reference ? ` · grant ${parsed.grant.reference}` : ""}{donor ? ` · ${donor.name}, ${donor.period_months}-month periods, ${donor.currency}` : ""}</small></p>
          <ul className="checks">
            {checks.map((c, i) => <li key={i} className={c.level}>{c.text}</li>)}
          </ul>

          {nothing ? <p className="error">Nothing was found to import. Check that this is the donor's planning workbook with the Workplan, budget and IndicatorMilestones tabs filled in.</p> : (
            <>
              <details>
                <summary>What will be imported</summary>
                <ul className="plain">
                  {Object.entries(SECTION_LABELS).map(([k, label]) => <li key={k}>{label}: {parsed.workplan.items.filter((x) => x.section === k).length} workplan items</li>)}
                  <li>Budget: {parsed.budget.lines.length} lines, {fmt(total)} {donor?.currency || ""}</li>
                  <li>Indicators: {parsed.indicators.map((x) => x.code).join(", ") || "none"} ({parsed.milestones.length} milestones)</li>
                </ul>
              </details>

              <h3>Where should it go?</h3>
              <div className="row">
                {canCreate && <label><input type="radio" checked={target === "new"} onChange={() => setTarget("new")} /> Create a new project</label>}
                <label><input type="radio" checked={target === "existing"} onChange={() => setTarget("existing")} /> Add to an existing project</label>
              </div>

              {target === "new" ? (
                <div className="grid">
                  <label>Project code *<input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></label>
                  <label>Project title *<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="The workbook has no title, so enter it here" /></label>
                  <label>Start date<input type="date" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} /></label>
                </div>
              ) : (
                <div className="grid">
                  <label>Project
                    <select value={f.existing} onChange={(e) => setF({ ...f, existing: e.target.value })}>
                      <option value="">Choose a project</option>
                      {projects.map((p) => <option key={p.id} value={p.id}>{p.code}: {p.name}</option>)}
                    </select>
                  </label>
                  <label className="wide"><input type="checkbox" checked={f.replace} onChange={(e) => setF({ ...f, replace: e.target.checked })} /> Replace the project's existing workplan, budget lines and milestones <small>(indicator data already entered is kept)</small></label>
                </div>
              )}
            </>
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
