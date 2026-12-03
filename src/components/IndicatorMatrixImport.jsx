import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { explain } from "../lib/crud";
import { readIndicatorMatrix, resolveLinkedResult, stubStructure } from "../lib/frameworkFiles";

// Imports the donor's indicator matrix: code, definition, type, linked result, baseline, and a milestone per period.
export default function IndicatorMatrixImport({ project, nodes, onDone, onCancel }) {
  const [donor, setDonor] = useState(null);
  const [library, setLibrary] = useState([]);
  const [parsed, setParsed] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      if (!project.donor_id) return;
      const [d, l] = await Promise.all([
        supabase.from("donors").select("*").eq("id", project.donor_id).maybeSingle(),
        supabase.from("donor_indicators").select("code, is_core").eq("donor_id", project.donor_id),
      ]);
      setDonor(d.data); setLibrary(l.data || []);
    })();
  }, [project.id]);

  async function choose(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(""); setParsed(null);
    try { setParsed(await readIndicatorMatrix(file, { donor, library })); }
    catch (err) { setError("That file could not be read as an Excel workbook: " + err.message); }
  }

  const hasFramework = nodes.length > 0;
  // what each linked result will attach to
  const links = parsed ? parsed.items.map((x) => ({ x, node: hasFramework ? resolveLinkedResult(x.linked, nodes) : null })) : [];
  const unmatched = hasFramework ? links.filter((l) => l.x.linked && !l.node) : [];

  async function apply() {
    setBusy(true); setError("");
    try {
      let tree = nodes;
      if (!hasFramework) {
        const r = await supabase.rpc("apply_framework_structure", { p_project: project.id, p_structure: stubStructure(parsed.items), p_replace: false });
        if (r.error) throw r.error;
        tree = (await supabase.from("framework_nodes").select("id, level, code").eq("project_id", project.id)).data || [];
      }
      const unique = [...new Map(parsed.items.map((x) => [x.code, x])).values()];   // last row wins for repeated codes
      const payload = unique.map((x) => ({ code: x.code, definition: x.definition, type: x.type, baseline: x.baseline, node_id: resolveLinkedResult(x.linked, tree)?.id || null, milestones: x.milestones }));
      const { data, error: e } = await supabase.rpc("import_indicator_matrix", { p_project: project.id, p_items: payload });
      if (e) throw e;
      onDone(`Imported ${data.indicators} indicators and ${data.milestones} milestones.${hasFramework ? "" : " Placeholder outcomes were created for the linked results. Replace their statements with the real ones."}`);
    } catch (err) { setError(explain(err)); }
    setBusy(false);
  }

  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Import indicator matrix</h3>
      <p><small>Columns: Indicator code, Indicator definition, Type, Linked result, Baseline, then one column per period (P1, P2, …). Each indicator is linked to the framework item named in Linked result (for example Outcome 1). Baselines written as text are kept as notes on the reference sheet.{!hasFramework && " This project has no framework yet, so placeholder outcomes will be created for you to fill in."}</small></p>
      <label className="file-btn">Choose Excel file<input type="file" accept=".xlsx,.xlsm,.xls" onChange={choose} /></label>
      {error && <p className="error">{error}</p>}
      {parsed && (
        <>
          <ul className="checks">
            {parsed.checks.map((c, i) => <li key={i} className={c.level}>{c.text}</li>)}
            {unmatched.length > 0 && <li className="warn">No matching framework item for: {[...new Set(unmatched.map((l) => l.x.linked))].join(", ")}. Those indicators will be imported unlinked.</li>}
          </ul>
          {parsed.items.length > 0 && (
            <div className="scroll"><table>
              <thead><tr><th>Code</th><th>Type</th><th>Linked result</th><th>Attaches to</th><th>Baseline</th><th>Milestones</th></tr></thead>
              <tbody>{links.map(({ x, node }) => (
                <tr key={x.code}><td><strong>{x.code}</strong></td><td>{x.type}</td><td>{x.linked}</td>
                  <td>{hasFramework ? (node ? `${node.code} ${node.title}` : <small>Unlinked</small>) : <small>New placeholder</small>}</td>
                  <td><small>{x.baseline.slice(0, 50)}</small></td><td>{x.milestones.length}</td></tr>
              ))}</tbody>
            </table></div>
          )}
          <p className="row" style={{ marginTop: "1rem" }}>
            {parsed.items.length > 0 && <button disabled={busy} onClick={apply}>Import {parsed.items.length} indicators</button>}
            <button className="ghost" onClick={onCancel}>Cancel</button>
          </p>
        </>
      )}
      {!parsed && <p className="row" style={{ marginTop: "1rem" }}><button className="ghost" onClick={onCancel}>Cancel</button></p>}
    </div>
  );
}
