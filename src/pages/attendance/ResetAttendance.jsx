import { useState } from "react";
import { supabase } from "../../supabaseClient";

// Managers: delete every attendance record. Settings, QR code, networks, scanner IDs and phones are kept.
export default function ResetAttendance() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  async function reset() {
    setBusy(true); setMsg(null);
    const { data, error } = await supabase.rpc("reset_attendance", { p_confirm: text });
    setBusy(false);
    if (error) return setMsg({ ok: false, text: error.message });
    setOpen(false); setText("");
    setMsg({ ok: true, text: `Attendance reset. ${data} record(s) deleted.` });
  }

  return (
    <div className="card att-danger">
      <h3>Reset attendance</h3>
      <p className="muted">Deletes every clock-in and clock-out record for everyone, so attendance starts again from zero. Working hours, the QR code, office networks, scanner IDs and registered phones are kept. This cannot be undone. Export the Reports first if you need a copy.</p>
      {msg && <p className={msg.ok ? "att-banner ok" : "att-banner bad"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
      {!open ? <button className="danger" onClick={() => { setOpen(true); setMsg(null); }}>Reset attendance to zero…</button> : (
        <div className="row">
          <label className="grow">Type RESET to confirm<input value={text} onChange={(e) => setText(e.target.value)} autoFocus /></label>
          <button className="ghost" onClick={() => { setOpen(false); setText(""); }} disabled={busy}>Cancel</button>
          <button className="danger" onClick={reset} disabled={busy || text !== "RESET"}>{busy ? "Deleting…" : "Delete all attendance"}</button>
        </div>
      )}
    </div>
  );
}
