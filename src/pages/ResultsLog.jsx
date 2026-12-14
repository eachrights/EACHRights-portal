import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { FOCUS_AREAS } from "../lib/annualReport.js";

const blank = () => ({ happened_on: new Date().toISOString().slice(0, 10), focus_area: 1, project_id: "", what: "", place: "", why: "", our_role: "", evidence: "" });
const TEXT = [["what", "What changed"], ["place", "Where"], ["why", "Why it matters"], ["our_role", "Our contribution"], ["evidence", "Evidence (link or note)"]];

export default function ResultsLog({ profile, canEdit }) {
  const [entry, setEntry] = useState(blank);
  const [rows, setRows] = useState([]);
  const [projects, setProjects] = useState([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function load() {
    const { data, error } = await supabase.from("result_log").select("*").order("happened_on", { ascending: false }).limit(100);
    if (error) setMessage("Run supabase/schema_v60.sql in Supabase first."); else setRows(data);
  }
  useEffect(() => { load(); supabase.from("projects").select("id, code, name").order("code").then(({ data }) => setProjects(data || [])); }, []);
  const set = (key) => (e) => setEntry({ ...entry, [key]: e.target.value });

  async function add() {
    if (!entry.what.trim()) return setMessage("Say what changed.");
    setBusy(true);
    const { error } = await supabase.from("result_log").insert({ ...entry, focus_area: Number(entry.focus_area), project_id: entry.project_id || null });
    setBusy(false);
    if (error) return setMessage(error.message);
    setEntry(blank()); setMessage("Result recorded."); load();
  }
  async function remove(id) {
    const { error } = await supabase.from("result_log").delete().eq("id", id);
    if (error) return setMessage(error.message);
    load();
  }

  return (
    <section>
      <h1>Results log</h1>
      <div className="card">
        <p><small>Do not include names or details that identify a child, beneficiary or complainant.</small></p>
        <label>Date<input type="date" value={entry.happened_on} onChange={set("happened_on")} /></label>
        <label>Focus area<select value={entry.focus_area} onChange={set("focus_area")}>{FOCUS_AREAS.map(([n, name]) => <option key={n} value={n}>{n}. {name}</option>)}</select></label>
        <label>Project<select value={entry.project_id} onChange={set("project_id")}><option value="">Organisation-wide</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.code} {p.name}</option>)}</select></label>
        {TEXT.map(([key, label]) => <label key={key}>{label}<textarea rows={key === "what" ? 3 : 2} value={entry[key]} onChange={set(key)} /></label>)}
        <button type="button" onClick={add} disabled={busy}>Record result</button>
        {message && <p className="notice">{message}</p>}
      </div>
      {rows.map((r) => (
        <div className="card" key={r.id}>
          <strong>{r.happened_on} · {FOCUS_AREAS[r.focus_area - 1][1]}</strong>
          <p>{r.what}{r.place ? ` (${r.place})` : ""}</p>
          {(canEdit || r.created_by === profile.id) && <button type="button" className="ghost" onClick={() => remove(r.id)}>Delete</button>}
        </div>
      ))}
    </section>
  );
}
