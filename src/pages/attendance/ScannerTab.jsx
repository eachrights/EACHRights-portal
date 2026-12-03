import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../../supabaseClient";
import { zonedToIso } from "./attendanceUtils";

const DELIMS = [",", "\t", ";"];
function parseTable(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const delim = DELIMS.map((d) => [d, lines[0].split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  return lines.map((l) => l.split(delim).map((c) => c.trim().replace(/^"|"$/g, "")));
}
const pad = (v) => String(v).padStart(2, "0");
// 2026-10-31 08:02:11 or 31/10/2026 08:02 (day first) -> { date: "2026-10-31", time: "08:02" }, read as office time
function parseWhen(s) {
  let m = String(s).match(/^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})/);
  if (m) return { date: `${m[1]}-${pad(m[2])}-${pad(m[3])}`, time: `${pad(m[4])}:${m[5]}` };
  m = String(s).match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})[ T](\d{1,2}):(\d{2})/);
  if (m) return { date: `${m[3]}-${pad(m[2])}-${pad(m[1])}`, time: `${pad(m[4])}:${m[5]}` };
  return null;
}

// Which scanner ID belongs to which person
function ScannerMap({ people, map, reload }) {
  const [sid, setSid] = useState("");
  const [uid, setUid] = useState("");
  const [msg, setMsg] = useState(null);
  const name = (id) => people.find((p) => p.id === id)?.full_name || "Unknown";

  async function add(e) {
    e.preventDefault(); setMsg(null);
    const { error } = await supabase.from("attendance_scanner_map").upsert({ scanner_id: sid.trim(), user_id: uid });
    if (error) return setMsg(error.message);
    setSid(""); setUid(""); reload();
  }
  async function remove(m) {
    if (!window.confirm(`Remove scanner ID ${m.scanner_id} (${name(m.user_id)})?`)) return;
    const { error } = await supabase.from("attendance_scanner_map").delete().eq("scanner_id", m.scanner_id);
    if (error) return setMsg(error.message);
    reload();
  }
  return (
    <div className="card">
      <h3 className="att-h3" style={{ marginTop: 0 }}>Scanner IDs</h3>
      <small>Each person has an ID on the fingerprint scanner. Match it to their portal account so their punches land in their own attendance.</small>
      <form className="att-inline" onSubmit={add}>
        <label>Scanner ID<input value={sid} onChange={(e) => setSid(e.target.value)} required style={{ width: 130 }} /></label>
        <label>Staff member<select value={uid} onChange={(e) => setUid(e.target.value)} required><option value="">Choose…</option>{people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></label>
        <button>Save</button>
      </form>
      {msg && <p className="att-banner bad" role="alert">{msg}</p>}
      {map.length === 0 ? <p className="muted">No scanner IDs matched yet.</p> : (
        <table><thead><tr><th>Scanner ID</th><th>Staff member</th><th></th></tr></thead>
          <tbody>{map.map((m) => <tr key={m.scanner_id}><td>{m.scanner_id}</td><td>{name(m.user_id)}</td><td className="att-actions"><button className="ghost" onClick={() => remove(m)}>Remove</button></td></tr>)}</tbody></table>
      )}
    </div>
  );
}

function ImportFile({ people, map, tz, reload }) {
  const [rows, setRows] = useState([]);
  const [header, setHeader] = useState(true);
  const [idCol, setIdCol] = useState(0);
  const [timeCol, setTimeCol] = useState(1);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [quick, setQuick] = useState({}); // scanner id -> chosen person, for IDs not matched yet

  async function onFile(e) {
    const file = e.target.files?.[0]; if (!file) return;
    const t = parseTable(await file.text());
    setRows(t); setMsg(null);
    if (t.length) {
      const sample = t[Math.min(1, t.length - 1)];
      const i = sample.findIndex((c) => parseWhen(c));
      const tc = i >= 0 ? i : 1;
      setTimeCol(tc); setIdCol(tc === 0 ? 1 : 0); setHeader(!t[0].some((c) => parseWhen(c)));
    }
  }
  const body = header ? rows.slice(1) : rows;
  const labels = rows[0]?.map((c, i) => (header && c ? c : `Column ${i + 1}`)) || [];
  const punches = body.map((r) => ({ id: (r[idCol] || "").trim(), when: parseWhen(r[timeCol] || "") })).filter((p) => p.id && p.when);
  const unreadable = body.length - punches.length;

  // Per person per day: the earliest punch is the clock in and the latest is the clock out
  const days = useMemo(() => {
    const g = new Map();
    punches.forEach((p) => { const k = `${p.id}|${p.when.date}`; g.set(k, [...(g.get(k) || []), p.when.time]); });
    return [...g.entries()].map(([k, times]) => {
      const [id, date] = k.split("|"); times.sort();
      return { id, date, in: times[0], out: times.length > 1 ? times[times.length - 1] : null };
    });
  }, [rows, header, idCol, timeCol]);
  const complete = days.filter((d) => d.out && d.out > d.in);
  const single = days.length - complete.length;
  const unmapped = [...new Set(complete.map((d) => d.id))].filter((id) => !map.some((m) => m.scanner_id === id));

  async function saveQuick(id) {
    const uid = quick[id]; if (!uid) return;
    const { error } = await supabase.from("attendance_scanner_map").upsert({ scanner_id: id, user_id: uid });
    if (error) return setMsg({ ok: false, text: error.message });
    reload();
  }

  async function onImport() {
    setBusy(true); setMsg(null);
    const payload = complete.map((d) => ({ scanner_id: d.id, clock_in: zonedToIso(d.date, d.in, tz), clock_out: zonedToIso(d.date, d.out, tz) }));
    const total = { imported: 0, skipped: 0, unmapped: 0 };
    for (let i = 0; i < payload.length; i += 400) {
      const { data, error } = await supabase.rpc("import_scanner_punches", { p_rows: payload.slice(i, i + 400) });
      if (error) { setBusy(false); return setMsg({ ok: false, text: error.message }); }
      Object.keys(total).forEach((k) => (total[k] += data[k] || 0));
    }
    setBusy(false);
    setMsg({ ok: true, text: `Done. ${total.imported} daily records imported, ${total.skipped} skipped (the person already had attendance that day, or the times were not usable), ${total.unmapped} for scanner IDs not matched to anyone.` });
    setRows([]);
  }

  const options = labels.map((l, i) => <option key={i} value={i}>{l}</option>);
  return (
    <div className="card">
      <h3 className="att-h3" style={{ marginTop: 0 }}>Import from a scanner file</h3>
      <small>Use this as a backup, for example to load a USB export after the scanner was offline. Times are read as {tz} time. For each person and day the earliest punch becomes the clock in and the latest the clock out. Days where someone already has attendance (QR or manager entry) are left alone, so nothing is counted twice, and re-uploading a file is safe.</small>
      <div className="att-importbox" style={{ marginTop: ".9rem" }}>
        <input type="file" accept=".csv,.txt,.dat,.tsv" onChange={onFile} aria-label="Scanner export file" />
        <small>CSV, TSV, TXT or DAT</small>
      </div>
      {msg && <p className={msg.ok ? "att-banner ok" : "att-banner bad"} role={msg.ok ? "status" : "alert"} style={{ marginTop: ".9rem" }}>{msg.text}</p>}
      {rows.length > 0 && (
        <>
          <div className="att-inline">
            <label className="att-check"><input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} />First row is headings</label>
            <label>Scanner ID column<select value={idCol} onChange={(e) => setIdCol(Number(e.target.value))}>{options}</select></label>
            <label>Date and time column<select value={timeCol} onChange={(e) => setTimeCol(Number(e.target.value))}>{options}</select></label>
          </div>
          <table>
            <thead><tr><th>Scanner ID</th><th>Date and time</th><th>Check</th></tr></thead>
            <tbody>{body.slice(0, 5).map((r, i) => { const ok = !!parseWhen(r[timeCol] || ""); return (
              <tr key={i}><td>{r[idCol]}</td><td>{r[timeCol]}</td><td><span className={`att-state ${ok ? "s-present" : "s-absent"}`}>{ok ? "OK" : "Can't read this time"}</span></td></tr>); })}</tbody>
          </table>
          {unmapped.length > 0 && (
            <div className="att-banner bad" style={{ marginTop: ".9rem" }}>
              <b>{unmapped.length} scanner {unmapped.length === 1 ? "ID is" : "IDs are"} not matched to anyone yet.</b> Their punches will be skipped until you match them:
              {unmapped.map((id) => (
                <div className="row" key={id} style={{ marginTop: ".4rem" }}>
                  <span style={{ minWidth: 70 }}>ID {id}</span>
                  <select value={quick[id] || ""} onChange={(e) => setQuick({ ...quick, [id]: e.target.value })}><option value="">Choose staff member…</option>{people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select>
                  <button className="ghost" onClick={() => saveQuick(id)} disabled={!quick[id]}>Match</button>
                </div>
              ))}
            </div>
          )}
          <div className="row att-save">
            <small style={{ flex: 1 }}><b>{complete.length}</b> daily records ready from {punches.length} punches{single > 0 ? `; ${single} person-days with a single punch will be skipped (no clock-out)` : ""}{unreadable > 0 ? `; ${unreadable} rows can't be read` : ""}.</small>
            <button onClick={onImport} disabled={busy || !complete.length}>{busy ? "Importing…" : `Import ${complete.length} records`}</button>
          </div>
        </>
      )}
    </div>
  );
}

export default function ScannerTab() {
  const [tz, setTz] = useState("Africa/Nairobi");
  const [people, setPeople] = useState([]);
  const [map, setMap] = useState([]);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    const [c, p, m] = await Promise.all([
      supabase.from("attendance_settings").select("timezone").maybeSingle(),
      supabase.from("profiles").select("id, full_name").order("full_name"),
      supabase.from("attendance_scanner_map").select("*").order("scanner_id"),
    ]);
    if (p.error || m.error) return setError((p.error || m.error).message);
    if (c.data) setTz(c.data.timezone);
    setPeople(p.data || []); setMap(m.data || []);
  }, []);
  useEffect(() => { load(); }, [load]);
  return (
    <>
      {error && <p className="att-banner bad" role="alert">{error}</p>}
      <ScannerMap people={people} map={map} reload={load} />
      <ImportFile people={people} map={map} tz={tz} reload={load} />
    </>
  );
}
