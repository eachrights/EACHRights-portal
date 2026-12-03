import { useState } from "react";
import { supabase } from "../../supabaseClient";
import { getDeviceId, guessPhoneName } from "../../lib/device";
import { ask } from "../../lib/crud";

// Up to two phones a person can clock in with. Shown on My attendance.
export default function MyPhones({ devices, required, onChange }) {
  const here = getDeviceId();
  const registeredHere = devices.some((d) => d.device_id === here);
  const [label, setLabel] = useState(guessPhoneName());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  async function add() {
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc("register_phone", { p_device: here, p_label: label });
    setBusy(false);
    if (error) return setMsg({ ok: false, text: error.message });
    setMsg({ ok: true, text: "This phone is registered." });
    onChange();
  }
  async function remove(d) {
    if (!ask(`Remove "${d.label}"? It will no longer be able to clock you in.`)) return;
    setMsg(null);
    const { error } = await supabase.rpc("remove_phone", { p_id: d.id });
    if (error) return setMsg({ ok: false, text: error.message });
    onChange();
  }

  return (
    <div className="card att-phones">
      <div className="row att-head">
        <div>
          <h3>My phones</h3>
          <small>{required ? "Only these phones can clock you in. You can register up to two." : "Register up to two phones you clock in with."}</small>
        </div>
        <span className="tag">{devices.length} of 2</span>
      </div>
      {msg && <p className={msg.ok ? "att-banner ok" : "att-banner bad"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
      <ul className="att-phone-list">
        {devices.map((d) => (
          <li key={d.id}>
            <div>
              <strong>{d.label}</strong>{d.device_id === here && <span className="tag you">This phone</span>}
              <small>Added {new Date(d.created_at).toLocaleDateString()}{d.last_used ? ` · last used ${new Date(d.last_used).toLocaleDateString()}` : ""}</small>
            </div>
            <button className="danger" onClick={() => remove(d)}>Remove</button>
          </li>
        ))}
        {devices.length === 0 && <li className="muted">No phone registered yet.</li>}
      </ul>
      {!registeredHere && devices.length < 2 && (
        <div className="row att-phone-add">
          <label className="grow">Name for this phone<input value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} /></label>
          <button onClick={add} disabled={busy || !label.trim()}>{busy ? "Registering…" : "Register this phone"}</button>
        </div>
      )}
      {!registeredHere && devices.length >= 2 && <small>Remove a phone to register this one.</small>}
    </div>
  );
}
