import { useEffect, useMemo, useState } from "react";
import { supabase } from "../../supabaseClient";
import { ask } from "../../lib/crud";

// Managers: every registered phone, so a lost or replaced phone can be removed.
export default function PhonesTab() {
  const [rows, setRows] = useState(null);
  const [search, setSearch] = useState("");
  const [msg, setMsg] = useState(null);
  const load = () => supabase.from("attendance_devices").select("*, profiles(full_name, email)").order("created_at", { ascending: false })
    .then(({ data, error }) => { if (error) setMsg({ ok: false, text: error.message }); setRows(data || []); });
  useEffect(() => { load(); }, []);

  async function remove(d) {
    if (!ask(`Remove "${d.label}" for ${d.profiles?.full_name || "this person"}? They will need to register a phone again.`)) return;
    const { error } = await supabase.rpc("remove_phone", { p_id: d.id });
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: "Phone removed." });
    load();
  }
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (rows || []).filter((d) => !q || `${d.profiles?.full_name} ${d.profiles?.email} ${d.label}`.toLowerCase().includes(q));
  }, [rows, search]);

  return (
    <div className="card">
      <div className="row att-head">
        <div><h3>Registered phones</h3><small>Each person can register up to two. Turn the check on or off under Settings.</small></div>
        <input type="search" placeholder="Search name or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {msg && <p className={msg.ok ? "att-banner ok" : "att-banner bad"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
      {!rows ? <p className="muted">Loading…</p> : (
        <div className="scroll">
          <table>
            <thead><tr><th>Person</th><th>Phone</th><th>Added</th><th>Last used</th><th></th></tr></thead>
            <tbody>
              {shown.map((d) => (
                <tr key={d.id}>
                  <td>{d.profiles?.full_name}<small style={{ display: "block" }}>{d.profiles?.email}</small></td>
                  <td>{d.label}</td>
                  <td>{new Date(d.created_at).toLocaleDateString()}</td>
                  <td>{d.last_used ? new Date(d.last_used).toLocaleString() : "Never"}</td>
                  <td><button className="danger" onClick={() => remove(d)}>Remove</button></td>
                </tr>
              ))}
              {!shown.length && <tr><td colSpan="5" className="muted">No phones registered yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
