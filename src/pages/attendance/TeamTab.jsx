import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../../supabaseClient";
import { removeRow } from "../../lib/crud";
import { RANGES, SOURCE, addDays, buildDays, dayKey, dayLabel, fullDate, hoursText, isoWeekday, rangeDays, timeInput, timeOf, zonedToIso } from "./attendanceUtils";

const DEFAULTS = { work_start: "09:00", work_end: "17:00", grace_minutes: 15, working_days: [1, 2, 3, 4, 5], timezone: "Africa/Nairobi" };
const csv = (head, lines, name) => {
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const blob = new Blob(["\uFEFF" + [head, ...lines].map((r) => r.map(esc).join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${name}.csv`; a.click(); URL.revokeObjectURL(a.href);
};

// Correct, add or delete one person's records for one day
function CorrectForm({ person, date, recs, projects, tz, onDone, onCancel }) {
  const [items, setItems] = useState(recs.map((r) => ({ id: r.id, in: timeInput(r.clock_in, tz), out: timeInput(r.clock_out, tz), project_id: r.project_id || "" })));
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (i, k) => (e) => setItems(items.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)));
  const add = () => setItems([...items, { id: null, in: "", out: "", project_id: "" }]);

  async function save() {
    setMsg("");
    for (const it of items) {
      if (!it.in) return setMsg("Every record needs a clock-in time.");
      if (it.out && it.out <= it.in) return setMsg("Clock-out must be after clock-in.");
    }
    setBusy(true);
    for (const it of items) {
      const row = { clock_in: zonedToIso(date, it.in, tz), clock_out: it.out ? zonedToIso(date, it.out, tz) : null, project_id: it.project_id || null };
      const { data, error } = it.id
        ? await supabase.from("attendance").update(row).eq("id", it.id).select("id")
        : await supabase.from("attendance").insert({ ...row, user_id: person.id, source: "manual" }).select("id");
      if (error || !data?.length) { setBusy(false); return setMsg(error?.message || "Nothing was saved. You may not have permission."); }
    }
    setBusy(false); onDone();
  }
  async function del(it, i) {
    if (!it.id) return setItems(items.filter((_, j) => j !== i));
    if (!window.confirm(`Delete this record for ${person.full_name}?`)) return;
    const err = await removeRow("attendance", it.id);
    if (err) return setMsg(err);
    onDone();
  }

  return (
    <div className="card">
      <h3 className="att-h3">{recs.length ? "Correct" : "Add a record for"} {person.full_name}, {fullDate(date)}</h3>
      <small>Times are in {tz}. Hours feed project reports, so only correct genuine mistakes. Leave clock-out empty if the person is still in.</small>
      {items.map((it, i) => (
        <div className="grid att-corr" key={it.id || `n${i}`}>
          <label>Clock in<input type="time" value={it.in} onChange={set(i, "in")} /></label>
          <label>Clock out<input type="time" value={it.out} onChange={set(i, "out")} /></label>
          <label>Project<select value={it.project_id} onChange={set(i, "project_id")}><option value="">No project</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.code}</option>)}</select></label>
          <button type="button" className="ghost" onClick={() => del(it, i)}>Delete</button>
        </div>
      ))}
      {msg && <p className="att-banner bad" role="alert">{msg}</p>}
      <div className="row att-save">
        <button type="button" className="ghost" onClick={add}>Add another record</button>
        <button type="button" className="ghost" onClick={onCancel}>Cancel</button>
        <button onClick={save} disabled={busy || !items.length}>{busy ? "Saving…" : "Save"}</button>
      </div>
    </div>
  );
}

// One person's days over a range
function PersonHistory({ person, cfg, onClose }) {
  const [range, setRange] = useState("month");
  const [rows, setRows] = useState(null);
  const [leave, setLeave] = useState([]);
  const tz = cfg.timezone;
  const now = new Date();
  const today = dayKey(now.toISOString(), tz);
  const { from, to } = rangeDays(range, today);

  useEffect(() => {
    setRows(null);
    Promise.all([
      supabase.from("attendance").select("*").eq("user_id", person.id).gte("clock_in", `${addDays(from, -1)}T00:00:00Z`).order("clock_in").limit(1000),
      supabase.from("leave_requests").select("start_date, end_date").eq("user_id", person.id).eq("status", "approved"),
    ]).then(([a, l]) => { setRows(a.data || []); setLeave(l.data || []); });
  }, [person.id, from]);

  const days = useMemo(() => buildDays({ rows: rows || [], leave, cfg, from, to, today, now }), [rows, leave, cfg, from, to, today]);
  const count = (f) => days.filter(f).length;
  return (
    <div className="card att-history">
      <div className="row att-head">
        <div><h3>{person.full_name}</h3><small>{count((d) => d.state === "present")} present, {count((d) => d.late)} late, {count((d) => d.state === "absent")} absent, {hoursText(days.reduce((h, d) => h + d.hours, 0))} worked</small></div>
        <div className="row">
          <select value={range} onChange={(e) => setRange(e.target.value)} aria-label="Date range">{RANGES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
          <button className="ghost" onClick={onClose}>Close</button>
        </div>
      </div>
      {!rows ? <p className="muted">Loading…</p> : (
        <table>
          <thead><tr><th>Date</th><th>Status</th><th>Clock in</th><th>Clock out</th><th>Hours</th></tr></thead>
          <tbody>{[...days].reverse().map((d) => (
            <tr key={d.date} className={d.state === "present" ? "" : "att-dim"}>
              <td>{dayLabel(d.date)}</td>
              <td><span className={`att-state s-${d.state}`}>{{ present: "Present", absent: "Absent", weekend: "Day off", leave: "On leave", upcoming: "Upcoming" }[d.state]}</span>{d.late && <span className="att-late">Late</span>}</td>
              <td>{d.in ? timeOf(d.in, tz) : "-"}</td><td>{d.out ? timeOf(d.out, tz) : d.in ? <span className="att-warn">{d.date === today ? "In progress" : "No clock-out"}</span> : "-"}</td><td>{hoursText(d.hours)}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </div>
  );
}

export default function TeamTab() {
  const [cfg, setCfg] = useState(DEFAULTS);
  const tz = cfg.timezone;
  const [date, setDate] = useState(null);
  const [q, setQ] = useState("");
  const [stat, setStat] = useState(null);
  const [people, setPeople] = useState([]);
  const [rows, setRows] = useState(null);
  const [leave, setLeave] = useState([]);
  const [projects, setProjects] = useState([]);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(null); // person being corrected
  const [adding, setAdding] = useState("");
  const [history, setHistory] = useState(null);
  const now = new Date();
  const today = dayKey(now.toISOString(), tz);
  const day = date || today;

  const load = useCallback(async () => {
    const [c, p, a, l, pr] = await Promise.all([
      supabase.from("attendance_settings").select("*").maybeSingle(),
      supabase.from("profiles").select("id, full_name").order("full_name"),
      supabase.from("attendance").select("*").gte("clock_in", `${addDays(day, -1)}T00:00:00Z`).lt("clock_in", `${addDays(day, 2)}T00:00:00Z`).order("clock_in").limit(2000),
      supabase.from("leave_requests").select("user_id, start_date, end_date").eq("status", "approved").lte("start_date", day).gte("end_date", day),
      supabase.from("projects").select("id, code"),
    ]);
    const err = c.error || p.error || a.error;
    if (err) return setError(err.message);
    setError("");
    if (c.data) setCfg({ ...DEFAULTS, ...c.data });
    setPeople(p.data || []); setLeave(l.data || []); setProjects(pr.data || []);
    setRows((a.data || []));
  }, [day]);
  useEffect(() => { setRows(null); load(); }, [load]);
  useEffect(() => { const t = setInterval(load, 60000); return () => clearInterval(t); }, [load]);

  const workingDay = cfg.working_days.includes(isoWeekday(day));
  const needle = q.trim().toLowerCase();

  // One entry per person who has records that day
  const present = useMemo(() => {
    const byUser = new Map();
    (rows || []).filter((r) => dayKey(r.clock_in, tz) === day).forEach((r) => byUser.set(r.user_id, [...(byUser.get(r.user_id) || []), r]));
    return [...byUser.entries()].map(([id, recs]) => {
      const person = people.find((p) => p.id === id) || { id, full_name: "Unknown" };
      const d = buildDays({ rows: recs, leave: [], cfg, from: day, to: day, today, now })[0];
      return { person, recs, d };
    }).sort((a, b) => a.person.full_name.localeCompare(b.person.full_name));
  }, [rows, people, cfg, day, tz]);

  const presentIds = new Set(present.map((p) => p.person.id));
  const leaveIds = new Set(leave.map((l) => l.user_id));
  const others = people.filter((p) => !presentIds.has(p.id)).map((p) => ({
    person: p, state: leaveIds.has(p.id) ? "leave" : !workingDay ? "weekend" : day < today ? "absent" : "notyet",
  })).filter((o) => o.state !== "weekend");
  const shown = present.filter((x) => (!needle || x.person.full_name.toLowerCase().includes(needle))
    && (stat === "late" ? x.d.late : stat === "stillIn" ? x.d.open : true));
  const shownOthers = stat ? [] : others.filter((o) => !needle || o.person.full_name.toLowerCase().includes(needle));
  const lateN = present.filter((x) => x.d.late).length;
  const inN = present.filter((x) => x.d.open).length;
  const notIn = others.filter((o) => o.state === "absent" || o.state === "leave").length;
  const label = { present: "Present", late: "Late", stillIn: day === today ? "In the office now" : "No clock-out" };
  const toggle = (k) => setStat(stat === k ? null : k);
  const done = () => { setEditing(null); setAdding(""); load(); };

  function exportDay() {
    csv(["Date", "Name", "Status", "Clock in", "Clock out", "Hours", "Late", "Source"], [
      ...present.map((x) => [day, x.person.full_name, "Present", x.d.in ? timeOf(x.d.in, tz) : "", x.d.out ? timeOf(x.d.out, tz) : "", x.d.hours.toFixed(2), x.d.late ? "Yes" : "", SOURCE[x.recs[0].source] || x.recs[0].source]),
      ...others.map((o) => [day, o.person.full_name, { leave: "On leave", absent: "Absent", notyet: "Not in yet" }[o.state], "", "", "", "", ""]),
    ], `team-attendance-${day}`);
  }

  return (
    <>
      {error && <p className="att-banner bad" role="alert">{error}</p>}
      <div className="att-tiles">
        <button className={`att-tile ${stat === "present" ? "on" : ""}`} onClick={() => toggle("present")}><small>Present</small><b>{present.length}</b></button>
        <button className={`att-tile ${stat === "late" ? "on" : ""}`} onClick={() => toggle("late")}><small>Late</small><b>{lateN}</b></button>
        <button className={`att-tile ${stat === "stillIn" ? "on" : ""}`} onClick={() => toggle("stillIn")}><small>{label.stillIn}</small><b>{inN}</b></button>
        <div className="att-tile static"><small>Absent or on leave</small><b>{notIn}</b></div>
      </div>

      <div className="card row att-toolbar">
        <button className="ghost" onClick={() => setDate(addDays(day, -1))}>Previous</button>
        <input type="date" value={day} max={today} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Date" />
        <button className="ghost" onClick={() => setDate(addDays(day, 1))} disabled={day >= today}>Next</button>
        <input type="search" placeholder="Search by name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search by name" />
        {stat && <span>Showing: <b>{label[stat]}</b> <button className="att-linkbtn" onClick={() => setStat(null)}>Clear</button></span>}
        <span className="att-grow" />
        <select value={adding} onChange={(e) => { setAdding(e.target.value); setEditing(null); }} aria-label="Add a record for">
          <option value="">Add a record for…</option>
          {people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
        </select>
        <button className="ghost" onClick={exportDay} disabled={!present.length && !others.length}>Download CSV</button>
      </div>

      {adding && <CorrectForm key={`add${adding}`} person={people.find((p) => p.id === adding)} date={day} recs={present.find((x) => x.person.id === adding)?.recs || []} projects={projects} tz={tz} onDone={done} onCancel={() => setAdding("")} />}
      {editing && <CorrectForm key={`ed${editing.person.id}`} person={editing.person} date={day} recs={editing.recs} projects={projects} tz={tz} onDone={done} onCancel={() => setEditing(null)} />}
      {history && <PersonHistory person={history} cfg={cfg} onClose={() => setHistory(null)} />}

      <div className="card att-history">
        <h3>{fullDate(day)}{!workingDay && <span className="att-late">Day off</span>}</h3>
        {!rows ? <p className="muted">Loading…</p> : !shown.length && !shownOthers.length ? (
          <p className="muted">{stat ? `Nobody matches "${label[stat]}" on this day. Click the tile again to show everyone.` : "No attendance recorded on this day. Pick another date, or add a record if someone forgot to clock in."}</p>
        ) : (
          <>
            {shown.length > 0 && (
              <table>
                <thead><tr><th>Name</th><th>Clock in</th><th>Clock out</th><th>Hours</th><th>How</th><th></th></tr></thead>
                <tbody>{shown.map(({ person, recs, d }) => (
                  <tr key={person.id}>
                    <td><b>{person.full_name}</b>{d.late && <span className="att-late">Late</span>}</td>
                    <td>{timeOf(d.in, tz)}</td>
                    <td>{d.out ? timeOf(d.out, tz) : <span className={day === today ? "att-live" : "att-warn"}>{day === today ? "In progress" : "No clock-out"}</span>}</td>
                    <td>{hoursText(d.hours)}</td>
                    <td>{SOURCE[recs[0].source] || recs[0].source}{recs.some((r) => r.edited_at) ? " (edited)" : ""}</td>
                    <td className="att-actions"><button className="ghost" onClick={() => { setAdding(""); setEditing({ person, recs }); }}>Correct</button><button className="ghost" onClick={() => setHistory(person)}>History</button></td>
                  </tr>
                ))}</tbody>
              </table>
            )}
            {shownOthers.length > 0 && (
              <>
                <h4 className="att-h3">Not clocked in</h4>
                <table>
                  <thead><tr><th>Name</th><th>Status</th><th></th></tr></thead>
                  <tbody>{shownOthers.map(({ person, state }) => (
                    <tr key={person.id} className="att-dim">
                      <td>{person.full_name}</td>
                      <td><span className={`att-state s-${state}`}>{{ leave: "On leave", absent: "Absent", notyet: "Not in yet" }[state]}</span></td>
                      <td className="att-actions"><button className="ghost" onClick={() => { setEditing(null); setAdding(person.id); }}>Add record</button><button className="ghost" onClick={() => setHistory(person)}>History</button></td>
                    </tr>
                  ))}</tbody>
                </table>
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}
