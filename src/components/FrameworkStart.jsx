import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { explain } from "../lib/crud";
import { readFrameworkWorkbook, downloadBlankTemplate, LEVEL_LABEL } from "../lib/frameworkFiles";
import IndicatorMatrixImport from "./IndicatorMatrixImport.jsx";

// Shown on a project with no framework: start from the donor's document instead of a blank page.
export default function FrameworkStart({ project, onDone, onBlank }) {
  const [donor, setDonor] = useState(null);
  const [library, setLibrary] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [parsed, setParsed] = useState(null);       // { nodes, checks, sheet, source }
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [matrix, setMatrix] = useState(false);

  useEffect(() => {
    (async () => {
      const [d, t] = await Promise.all([
        project.donor_id ? supabase.from("donors").select("*").eq("id", project.donor_id).maybeSingle() : { data: null },
        supabase.from("framework_templates").select("id, name, description, donor_id, structure").order("name"),
      ]);
      setDonor(d.data || null);
      setTemplates((t.data || []).filter((x) => !project.donor_id || !x.donor_id || x.donor_id === project.donor_id));
      if (d.data) {
        const l = await supabase.from("donor_indicators").select("code, is_core").eq("donor_id", d.data.id);
        setLibrary(l.data || []);
      }
    })();
  }, [project.id]);

  async function chooseFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(""); setParsed(null); setFileName(file.name);
    try { setParsed({ ...(await readFrameworkWorkbook(file, { donor, library })), source: "file" }); }
    catch (err) { setError("That file could not be read as an Excel workbook: " + err.message); }
  }
  function useTemplate(t) {
    const nodes = t.structure?.nodes || [];
    setFileName(t.name);
    setParsed({ nodes, sheet: t.name, source: "template", checks: [{ level: "ok", text: `Template "${t.name}": ${nodes.length} items and ${nodes.reduce((s, n) => s + (n.indicators?.length || 0), 0)} indicators.` }] });
  }

  async function apply() {
    setBusy(true); setError("");
    const { data, error } = await supabase.rpc("apply_framework_structure", { p_project: project.id, p_structure: { nodes: parsed.nodes }, p_replace: false });
    setBusy(false);
    if (error) return setError(explain(error));
    onDone(`Framework created: ${data.nodes} items and ${data.indicators} indicators. Review it, add assumptions and means of verification, then submit it for sign-off.`);
  }

  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Start from the donor's framework</h3>
      <p><small>Most projects already have an approved logframe, results framework or theory of change. Import it here instead of typing it again, then adapt it for how you will actually run the project.{donor ? ` ${donor.name}'s indicator library is used to check the indicators.` : ""}</small></p>
      <div className="row">
        <label className="file-btn">Import from Excel
          <input type="file" accept=".xlsx,.xlsm,.xls" onChange={chooseFile} />
        </label>
        <button className="ghost" onClick={() => setMatrix(true)}>Import indicator matrix (Excel)</button>
        <button className="ghost" onClick={downloadBlankTemplate}>Download blank template</button>
        <button className="ghost" onClick={onBlank}>Start from a blank page</button>
      </div>
      {matrix && <IndicatorMatrixImport project={project} nodes={[]} onCancel={() => setMatrix(false)} onDone={(m) => { setMatrix(false); onDone(m); }} />}
      {templates.length > 0 && (
        <>
          <h4>Or copy a saved template</h4>
          <ul className="plain">
            {templates.map((t) => (
              <li key={t.id} className="row"><span className="grow"><strong>{t.name}</strong>{t.description && <small> · {t.description}</small>}</span><button className="ghost" onClick={() => useTemplate(t)}>Preview</button></li>
            ))}
          </ul>
        </>
      )}
      {error && <p className="error">{error}</p>}
      {parsed && (
        <>
          <h4>{fileName}</h4>
          <ul className="checks">{parsed.checks.map((c, i) => <li key={i} className={c.level}>{c.text}</li>)}</ul>
          {parsed.nodes.length > 0 && (
            <>
              <div className="tree" style={{ maxHeight: 280, overflowY: "auto" }}>
                {parsed.nodes.map((n) => {
                  const depth = ["impact", "outcome", "output", "activity", "input"].indexOf(n.level);
                  return (
                    <div className="node" key={n.key} style={{ paddingLeft: 12 + depth * 24 }}>
                      <span className={"lvl " + n.level}>{LEVEL_LABEL[n.level]}</span>
                      <span className="grow"><strong>{n.code}</strong> {n.title}{n.indicators?.length > 0 && <small> · {n.indicators.map((i) => i.code || i.name).join(", ")}</small>}</span>
                    </div>
                  );
                })}
              </div>
              <p className="row" style={{ marginTop: "1rem" }}>
                <button disabled={busy} onClick={apply}>Create framework from this</button>
                <button className="ghost" onClick={() => { setParsed(null); setFileName(""); }}>Cancel</button>
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}
