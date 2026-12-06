import { useCallback, useEffect, useState } from "react";
import { supabase } from "../supabaseClient";

// For IT and the executive director: people asking to be added to a project.
export default function AccessInbox({ projects, people, onChanged }) {
  const [rows, setRows] = useState([]);
  const [choice, setChoice] = useState({});
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState(null);

  const load = useCallback(async () => {
    const { data } = await supabase.from("project_access_requests").select("*").eq("status", "pending").order("created_at");
    setRows(data || []);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function answer(r, approve) {
    setBusy(r.id); setNote(null);
    const { error } = await supabase.rpc("decide_access_request", { p_id: r.id, p_project: approve ? choice[r.id] || null : null, p_approve: approve });
    setBusy("");
    if (error) return setNote({ type: "error", text: error.message });
    await load(); if (approve) onChanged?.();
  }

  if (rows.length === 0) return null;
  return (
    <div className="card access-inbox">
      <h3 style={{ marginTop: 0 }}>Access requests ({rows.length})</h3>
      {rows.map((r) => (
        <div key={r.id} className="access-row">
          <div><strong>{people.find((x) => x.id === r.user_id)?.full_name || "Someone"}</strong> <small>{new Date(r.created_at).toLocaleDateString()}</small><br />{r.message}</div>
          <div className="row">
            <select value={choice[r.id] || ""} onChange={(e) => setChoice({ ...choice, [r.id]: e.target.value })} aria-label="Project to add them to">
              <option value="">Choose project…</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
            </select>
            <button type="button" disabled={busy === r.id || !choice[r.id]} onClick={() => answer(r, true)}>Approve</button>
            <button type="button" className="ghost" disabled={busy === r.id} onClick={() => answer(r, false)}>Decline</button>
          </div>
        </div>
      ))}
      {note && <p className="error">{note.text}</p>}
    </div>
  );
}
