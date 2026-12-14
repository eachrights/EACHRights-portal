import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { FOCUS_AREAS } from "../lib/annualReport.js";
import { loadPlan, planStatus } from "../lib/planTargets.js";

const orNull = (v) => (v === "" || v == null ? null : Number(v));

export default function StrategicPlan({ canEdit }) {
  const [year, setYear] = useState(new Date().getFullYear());
  const [rows, setRows] = useState([]);
  const [message, setMessage] = useState("");
  const load = () => loadPlan(year).then(setRows).catch((e) => setMessage(e.message));
  useEffect(() => { setRows([]); setMessage(""); load(); }, [year]); // eslint-disable-line react-hooks/exhaustive-deps

  const edit = (id, key, value) => setRows((all) => all.map((x) => (x.id === id ? { ...x, [key]: value } : x)));

  async function save(x) {
    const a = await supabase.from("plan_commitments").update({ title: x.title, baseline: orNull(x.baseline), target: orNull(x.target) }).eq("id", x.id);
    const b = a.error ? a : await supabase.from("plan_progress").upsert({ commitment_id: x.id, year, achieved: orNull(x.achieved), evidence: x.evidence });
    setMessage(b.error ? b.error.message : `Saved: ${x.title}`);
  }
  // Adding reloads the list, so only the new row is appended here to keep unsaved typing in the other rows.
  async function add(area) {
    const { data, error } = await supabase.from("plan_commitments").insert({ focus_area: area, title: "New commitment" }).select().single();
    if (error) return setMessage(error.message);
    setRows((all) => [...all, { ...data, achieved: "", evidence: "" }]);
  }

  const field = (x, key, label, type = "number") => (
    <label>{label}<input type={type} value={x[key] ?? ""} disabled={!canEdit} onChange={(e) => edit(x.id, key, e.target.value)} /></label>
  );

  return (
    <section>
      <h1>Strategic plan</h1>
      <label>Reporting year<input type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} /></label>
      {message && <p className="notice">{message}</p>}
      {FOCUS_AREAS.map(([n, name]) => (
        <div key={n}>
          <h2>{n}. {name}</h2>
          {rows.filter((x) => x.focus_area === n).map((x) => (
            <div className="card" key={x.id}>
              {field(x, "title", "Commitment", "text")}
              {field(x, "baseline", "Baseline")}
              {field(x, "target", "Yearly target")}
              {field(x, "achieved", `Achieved in ${year}`)}
              {field(x, "evidence", "Evidence (notes or link)", "text")}
              <p><strong>{planStatus(x)}</strong></p>
              {canEdit && <button type="button" onClick={() => save(x)}>Save</button>}
            </div>
          ))}
          {canEdit && <button type="button" className="ghost" onClick={() => add(n)}>Add commitment</button>}
        </div>
      ))}
    </section>
  );
}
