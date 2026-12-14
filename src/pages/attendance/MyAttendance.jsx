import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../../supabaseClient";
import MyPhones from "./MyPhones.jsx";
import { QuickClockSetup, quickClockIsOn, enableQuickClockHere } from "./QuickClock.jsx";
import { getDeviceId } from "../../lib/device";
import { RANGES, buildDays, dayKey, dayLabel, filterDays, hoursText, METRICS, rangeDays, timeOf, toMinutes, addDays } from "./attendanceUtils";

const DEFAULTS = { work_start: "09:00", work_end: "17:00", grace_minutes: 15, working_days: [1, 2, 3, 4, 5], timezone: "Africa/Nairobi", require_registered_device: false };
const readToken = () => { try { return sessionStorage.getItem("clockToken") || ""; } catch { return ""; } };
const clearToken = () => { try { sessionStorage.removeItem("clockToken"); } catch { /* ignore */ } };
const STATE = { present: "Present", absent: "Absent", weekend: "Day off", leave: "On leave", upcoming: "Upcoming" };

function useNow() {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  return now;
}

export default function MyAttendance({ profile }) {
  const [cfg, setCfg] = useState(DEFAULTS);
  const [rows, setRows] = useState(null);
  const [leave, setLeave] = useState([]);
  const [projects, setProjects] = useState([]);
  const [projectId, setProjectId] = useState("");
  const [range, setRange] = useState("week");
  const [card, setCard] = useState(null);
  const [token, setToken] = useState(readToken());
  const [devices, setDevices] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const now = useNow();
  const tz = cfg.timezone;
  const today = dayKey(now.toISOString(), tz);
  const { from, to } = rangeDays(range, today);

  const load = useCallback(async () => {
    const [c, a, l, p, dv] = await Promise.all([
      supabase.from("attendance_settings").select("*").maybeSingle(),
      supabase.from("attendance").select("*").eq("user_id", profile.id).gte("clock_in", `${addDays(from, -1)}T00:00:00Z`).order("clock_in").limit(1000),
      supabase.from("leave_requests").select("start_date, end_date").eq("user_id", profile.id).eq("status", "approved"),
      supabase.from("projects").select("id, code, name"),
      supabase.from("attendance_devices").select("*").eq("user_id", profile.id).order("created_at"),
    ]);
    if (c.data) setCfg({ ...DEFAULTS, ...c.data });
    setRows(a.data || []); setLeave(l.data || []); setProjects(p.data || []); setDevices(dv.data || []);
  }, [profile.id, from]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const t = setInterval(load, 60000); return () => clearInterval(t); }, [load]);

  const days = useMemo(() => buildDays({ rows: rows || [], leave, cfg, from, to, today, now: new Date(Math.floor(+now / 60000) * 60000) }),
    [rows, leave, cfg, from, to, today, Math.floor(+now / 60000)]);
  const todayDay = useMemo(() => buildDays({ rows: rows || [], leave, cfg, from: today, to: today, today, now })[0], [rows, leave, cfg, today, now]);
  const shown = filterDays(days, card);

  const clockedIn = todayDay.open;
  const finished = todayDay.state === "present" && !clockedIn;
  const expected = (toMinutes(cfg.work_end) - toMinutes(cfg.work_start)) / 60;
  const pct = expected > 0 ? Math.min(100, Math.round((todayDay.hours / expected) * 100)) : null;
  const openRow = (rows || []).find((r) => !r.clock_out);
  const phoneOk = !cfg.require_registered_device || devices.some((d) => d.device_id === getDeviceId());

  async function clock() {
    setBusy(true); setMsg(null);
    const { data, error } = await supabase.rpc("clock_action", { p_token: token, p_project: openRow ? null : (projectId || null), p_device: getDeviceId() });
    setBusy(false);
    if (error) {
      if (/QR code/i.test(error.message)) { clearToken(); setToken(""); }
      return setMsg({ ok: false, text: error.message });
    }
    const fromQr = !!token;
    clearToken(); setToken("");
    const at = timeOf(data.at, tz);
    let text = data.action === "clocked_out" ? `Clocked out at ${at}.` : `Clocked in at ${at}.`;
    // First clock-in from the QR code on this phone: set it up so the next scan needs no sign-in.
    if (fromQr && !quickClockIsOn(profile.id)) {
      try { await enableQuickClockHere(profile.id); text += " Next time, scanning the QR code will not ask you to sign in on this phone."; }
      catch { /* the switch below still lets the person try again */ }
    }
    setMsg({ ok: true, text });
    load();
  }

  const present = days.filter(METRICS.present.test).length;
  const lateN = days.filter(METRICS.late.test).length;
  const absent = days.filter(METRICS.absent.test).length;
  const total = days.reduce((h, d) => h + d.hours, 0);
  const tiles = [["present", present], ["late", lateN], ["absent", absent]];

  return (
    <>
      {msg && <p className={msg.ok ? "att-banner ok" : "att-banner bad"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
      <div className="att-top">
        <section className="att-clock" aria-label="Clock in and out">
          <div>
            <p className="att-date">{now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: tz })}</p>
            <p className="att-time">{now.toLocaleTimeString("en-GB", { timeZone: tz })}</p>
            <p className="att-pill">
              {clockedIn ? `Clocked in since ${timeOf(todayDay.in, tz)} (${hoursText(todayDay.hours)})`
                : finished ? `Clocked out at ${timeOf(todayDay.out, tz)} after ${hoursText(todayDay.hours)}`
                : "Not clocked in"}
              {todayDay.late && <span className="att-late">Late</span>}
            </p>
            {!clockedIn && token && (
              <select className="att-project" value={projectId} onChange={(e) => setProjectId(e.target.value)} aria-label="Project">
                <option value="">No project</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.code}: {p.name}</option>)}
              </select>
            )}
          </div>
          <button className={`att-round ${clockedIn ? "out" : ""}`} onClick={clock} disabled={busy || !token || !phoneOk}>
            {busy ? "Checking…" : clockedIn ? "Clock out" : finished ? "Clock in again" : "Clock in"}
          </button>
          {!phoneOk && <p className="att-hint bad-hint">This phone is not registered for clocking in. Register it under My phones below (up to two phones).</p>}
          {!token && <p className="att-hint">Scan the QR code at the office with your phone camera (on the office Wi-Fi). It opens this page ready to {clockedIn ? "clock out" : "clock in"}.</p>}
        </section>
        <section className="card att-today" aria-label="Today">
          <h3>Hours today</h3>
          <p className="att-big">{hoursText(todayDay.hours)}</p>
          {pct !== null && <>
            <div className="att-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><i style={{ width: `${pct}%` }} /></div>
            <small>{pct}% of the working day</small>
          </>}
          <ul>
            {!todayDay.in && <li className="muted">No clock in yet.</li>}
            {todayDay.in && <li><span>Clocked in</span><b>{timeOf(todayDay.in, tz)}</b></li>}
            {todayDay.out && <li><span>Clocked out</span><b>{timeOf(todayDay.out, tz)}</b></li>}
            <li className="muted"><span>Working hours</span><span>{cfg.work_start.slice(0, 5)} to {cfg.work_end.slice(0, 5)}</span></li>
          </ul>
        </section>
      </div>

      <QuickClockSetup userId={profile.id} onChange={load} />
      <MyPhones devices={devices} required={cfg.require_registered_device} onChange={load} />

      <div className="att-tiles">
        {tiles.map(([k, n]) => (
          <button key={k} className={`att-tile ${card === k ? "on" : ""}`} onClick={() => setCard(card === k ? null : k)}>
            <small>{METRICS[k].label}</small><b>{n}</b>
          </button>
        ))}
        <div className="att-tile static"><small>Hours worked</small><b>{hoursText(total)}</b></div>
      </div>

      <div className="card att-history">
        <div className="row att-head">
          <div>
            <h3>My history</h3>
            <small>{card ? <>Showing only: <b>{METRICS[card].label}</b>. <button className="att-linkbtn" onClick={() => setCard(null)}>Show every day</button></> : "Every day in the period, newest first."}</small>
          </div>
          <select value={range} onChange={(e) => setRange(e.target.value)} aria-label="Date range">
            {RANGES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          </select>
        </div>
        {!rows ? <p className="muted">Loading…</p> : (
          <table>
            <thead><tr><th>Date</th><th>Status</th><th>Clock in</th><th>Clock out</th><th>Hours</th></tr></thead>
            <tbody>
              {[...shown].reverse().map((d) => (
                <tr key={d.date} className={d.state === "present" ? "" : "att-dim"}>
                  <td>{dayLabel(d.date)}</td>
                  <td><span className={`att-state s-${d.state}`}>{STATE[d.state]}</span>{d.late && <span className="att-late">Late</span>}</td>
                  <td>{d.in ? timeOf(d.in, tz) : "-"}</td>
                  <td>{d.out ? timeOf(d.out, tz) : d.in ? (d.date === today ? <b className="att-live">In progress</b> : <span className="att-warn">No clock-out</span>) : "-"}</td>
                  <td>{hoursText(d.hours)}</td>
                </tr>
              ))}
              {!shown.length && <tr><td colSpan="5" className="muted">No days to show. Clear the card filter or pick a longer range.</td></tr>}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
