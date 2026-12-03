import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { explain } from "../lib/crud";
import { SHEET_FIELDS } from "../lib/frameworkFiles";

// The indicator reference sheet: the full definition of one indicator, in one place that can be printed.
export default function IndicatorSheet({ indicator, canEdit, onClose, onSaved }) {
  const [sheet, setSheet] = useState(null);       // null while loading
  const [extra, setExtra] = useState({ means_of_verification: indicator.means_of_verification || "", assumptions: indicator.assumptions || "" });
  const [libDef, setLibDef] = useState("");
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    (async () => {
      const [s, l] = await Promise.all([
        supabase.from("indicator_reference_sheets").select("*").eq("indicator_id", indicator.id).maybeSingle(),
        indicator.donor_indicator_id ? supabase.from("donor_indicators").select("definition").eq("id", indicator.donor_indicator_id).maybeSingle() : { data: null },
      ]);
      setLibDef(l.data?.definition || "");
      // first time: start from what we already know, so the person only fills the gaps
      setSheet(s.data || {
        definition: l.data?.definition || "", unit_of_measure: indicator.unit || "", data_source: indicator.data_source || "",
        disaggregation: indicator.disaggregation || "", reporting_frequency: indicator.frequency || "",
      });
      if (!s.data && canEdit) setEditing(true);
    })();
  }, [indicator.id]);

  if (!sheet) return <div className="card">Loading reference sheet…</div>;
  const set = (k) => (e) => setSheet({ ...sheet, [k]: e.target.value });
  const complete = SHEET_FIELDS.filter(([k]) => ["definition", "calculation", "data_source", "collection_method", "collected_by"].includes(k)).every(([k]) => (sheet[k] || "").trim());

  async function save() {
    setError(""); setSaved(false);
    const row = Object.fromEntries(SHEET_FIELDS.map(([k]) => [k, (sheet[k] || "").trim() || null]));
    const [a, b] = await Promise.all([
      supabase.from("indicator_reference_sheets").upsert({ indicator_id: indicator.id, ...row }),
      supabase.from("indicators").update({ means_of_verification: extra.means_of_verification.trim() || null, assumptions: extra.assumptions.trim() || null }).eq("id", indicator.id).select("id"),
    ]);
    const err = a.error || b.error;
    if (err) return setError(explain(err));
    if (!b.data?.length) return setError("The sheet was saved, but you don't have permission to change the means of verification and assumptions.");
    setSaved(true); setEditing(false); onSaved?.();
  }

  const title = `${indicator.code ? indicator.code + ": " : ""}${indicator.name}`;
  return (
    <div className="card sheet print-area">
      <div className="row no-print" style={{ justifyContent: "space-between" }}>
        <h3 style={{ margin: 0 }}>Indicator reference sheet</h3>
        <span className="row">
          {canEdit && !editing && <button className="ghost" onClick={() => setEditing(true)}>Edit</button>}
          <button className="ghost" onClick={() => window.print()}>Print or save as PDF</button>
          <button className="ghost" onClick={onClose}>Close</button>
        </span>
      </div>
      <h2 className="sheet-title">{title}</h2>
      <dl className="facts">
        <div><dt>Baseline</dt><dd>{indicator.baseline ?? "Not set"}</dd></div>
        <div><dt>Target</dt><dd>{indicator.target ?? "Not set"}</dd></div>
        <div><dt>Counts as</dt><dd>{{ sum: "Running total", latest: "Latest value", average: "Average" }[indicator.aggregation]}</dd></div>
      </dl>
      {!complete && !editing && <p className="notice warn-note">This sheet is missing its definition, calculation, data source, collection method or who collects it.</p>}
      {error && <p className="error">{error}</p>}
      {saved && <p className="notice no-print">Reference sheet saved</p>}
      {libDef && editing && sheet.definition !== libDef && <p><small>Donor library definition: {libDef} <button className="link" onClick={() => setSheet({ ...sheet, definition: libDef })}>Use it</button></small></p>}
      <div className="sheet-grid">
        {[...SHEET_FIELDS, ["_mov", "Means of verification", "The evidence that shows the result happened."], ["_ass", "Assumptions", "What must hold true for this indicator to be meaningful."]].map(([k, label, hint]) => {
          const val = k === "_mov" ? extra.means_of_verification : k === "_ass" ? extra.assumptions : sheet[k] || "";
          const onChange = (e) => (k === "_mov" ? setExtra({ ...extra, means_of_verification: e.target.value }) : k === "_ass" ? setExtra({ ...extra, assumptions: e.target.value }) : set(k)(e));
          const short = ["unit_of_measure", "collected_by", "reporting_frequency"].includes(k);
          return editing ? (
            <label key={k} className={short ? "" : "wide"}>{label}<small>{hint}</small>
              {short ? <input value={val} onChange={onChange} /> : <textarea rows={2} value={val} onChange={onChange} />}
            </label>
          ) : (
            <div key={k} className={"sheet-item" + (short ? "" : " wide")}><dt>{label}</dt><dd>{val || <small>Not filled in</small>}</dd></div>
          );
        })}
      </div>
      {editing && (
        <div className="row no-print" style={{ marginTop: "1rem" }}>
          <button onClick={save}>Save reference sheet</button>
          <button className="ghost" onClick={() => { setEditing(false); setError(""); }}>Cancel</button>
        </div>
      )}
    </div>
  );
}
