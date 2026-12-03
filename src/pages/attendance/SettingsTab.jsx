import { useEffect, useState } from "react";
import { supabase } from "../../supabaseClient";
import ResetAttendance from "./ResetAttendance.jsx";

const DAYS = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [7, "Sun"]];
// A plain address (41.90.10.25 or 2001:db8::1) or a range (41.90.10.0/24)
const NET = /^([0-9]{1,3}(\.[0-9]{1,3}){3}|[0-9a-fA-F:]+:[0-9a-fA-F:]*)(\/[0-9]{1,3})?$/;

export default function SettingsTab() {
  const [f, setF] = useState(null);
  const [mine, setMine] = useState("");
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const [s, sec, ip] = await Promise.all([
        supabase.from("attendance_settings").select("*").maybeSingle(),
        supabase.from("attendance_security").select("allowed_networks, require_network").maybeSingle(),
        supabase.rpc("my_network_address"),
      ]);
      if (s.error || sec.error) return setMsg({ ok: false, text: (s.error || sec.error).message });
      setMine(ip.data || "");
      setF({
        work_start: s.data.work_start.slice(0, 5), work_end: s.data.work_end.slice(0, 5),
        grace_minutes: String(s.data.grace_minutes), working_days: s.data.working_days, timezone: s.data.timezone, require_device: !!s.data.require_registered_device,
        networks: (sec.data.allowed_networks || []).join("\n"), require_network: sec.data.require_network,
      });
    })();
  }, []);

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const toggleDay = (n) => setF({ ...f, working_days: f.working_days.includes(n) ? f.working_days.filter((x) => x !== n) : [...f.working_days, n].sort() });
  const list = () => (f.networks || "").split(/[\s,]+/).filter(Boolean);
  const addMine = () => { if (mine && !list().includes(mine)) setF({ ...f, networks: [...list(), mine].join("\n") }); };

  async function save(e) {
    e.preventDefault(); setMsg(null);
    const nets = list();
    const bad = nets.find((n) => !NET.test(n));
    if (bad) return setMsg({ ok: false, text: `"${bad}" is not a valid network address. Use an address like 41.90.10.25 or a range like 41.90.10.0/24.` });
    if (f.require_network && !nets.length) return setMsg({ ok: false, text: "Add at least one office network address, or switch off the office network check. Until then nobody can clock in." });
    if (f.work_end <= f.work_start) return setMsg({ ok: false, text: "Work must end after it starts." });
    if (!f.working_days.length) return setMsg({ ok: false, text: "Choose at least one working day." });
    setBusy(true);
    const a = await supabase.from("attendance_settings").update({
      work_start: f.work_start, work_end: f.work_end, grace_minutes: Number(f.grace_minutes) || 0,
      working_days: f.working_days, timezone: f.timezone.trim() || "Africa/Nairobi", require_registered_device: f.require_device,
    }).eq("id", true).select("id");
    const b = await supabase.from("attendance_security").update({ allowed_networks: nets, require_network: f.require_network }).eq("id", true).select("id");
    setBusy(false);
    const err = a.error || b.error;
    if (err) return setMsg({ ok: false, text: err.message });
    if (!a.data?.length || !b.data?.length) return setMsg({ ok: false, text: "Nothing was saved. You may not have permission." });
    setMsg({ ok: true, text: "Settings saved." });
  }

  if (!f) return <p className="muted">{msg ? msg.text : "Loading…"}</p>;
  return (
    <>
    <form className="card att-settings" onSubmit={save}>
      <h3>Working hours</h3>
      <div className="grid">
        <label>Work starts<input type="time" value={f.work_start} onChange={set("work_start")} required /></label>
        <label>Work ends<input type="time" value={f.work_end} onChange={set("work_end")} required /></label>
        <label>Grace period (minutes)<input type="number" min="0" max="120" value={f.grace_minutes} onChange={set("grace_minutes")} /></label>
        <label>Time zone<input value={f.timezone} onChange={set("timezone")} /></label>
      </div>
      <p className="att-days">{DAYS.map(([n, t]) => (
        <label key={n} className="att-check"><input type="checkbox" checked={f.working_days.includes(n)} onChange={() => toggleDay(n)} />{t}</label>
      ))}</p>
      <small>People arriving after work starts plus the grace period are marked Late. Days that are not ticked count as days off.</small>

      <h3 className="att-sub">Registered phones</h3>
      <label className="att-check"><input type="checkbox" checked={f.require_device} onChange={(e) => setF({ ...f, require_device: e.target.checked })} />
        Only allow clocking in from a registered phone (each person registers up to two)</label>
      <small>Turn this on after staff have registered their phones under My attendance, My phones. Until then, leave it off or nobody can clock in.</small>

      <h3 className="att-sub">Office network</h3>
      <label className="att-check"><input type="checkbox" checked={f.require_network} onChange={(e) => setF({ ...f, require_network: e.target.checked })} />
        Only allow clocking in from the office network</label>
      <label>Office network addresses (one per line)
        <textarea rows="4" value={f.networks} onChange={set("networks")} placeholder={"41.90.10.25\n41.90.10.0/24"} />
      </label>
      <div className="row">
        <button type="button" className="ghost" onClick={addMine} disabled={!mine}>Add the network I am on now{mine ? ` (${mine})` : ""}</button>
      </div>
      <small>Open this page from the office Wi-Fi and use the button above, so you add exactly the address the server sees. If the office has an IPv6 address as well, add it too. If your provider changes the address, update it here.</small>

      {msg && <p className={msg.ok ? "att-banner ok" : "att-banner bad"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
      <div className="row att-save"><button disabled={busy}>{busy ? "Saving…" : "Save settings"}</button></div>
    </form>
    <ResetAttendance />
    </>
  );
}
