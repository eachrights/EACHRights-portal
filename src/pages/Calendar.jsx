import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";
import { periodEnd } from "../lib/gcal";
import AddToCalendar from "../components/AddToCalendar.jsx";
import { useGoogle, refreshStatus, connectGoogle, disconnectGoogle, syncNow } from "../lib/googleSync";

// One list of everything with a date: leave, travel and project milestones, soonest first.
// Each row has an "Add to Google Calendar" button (manual, one event at a time).
// Staff see their own leave and travel and the milestones of projects they belong to.
// Reviewers can switch to the whole team and every project.
const KINDS = { leave: "Leave", travel: "Travel", milestone: "Milestone" };
const today = () => new Date().toLocaleDateString("en-CA");
const day = (s) => new Date(s + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const monthOf = (s) => new Date(s + "T00:00:00Z").toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const cap = (t) => t[0].toUpperCase() + t.slice(1);

const when_ = (iso) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// Connect / sync controls for the person's own Google Calendar.
function GooglePanel() {
  const g = useGoogle();
  const [msg, setMsg] = useState("");
  const [bad, setBad] = useState(false);
  const [busy, setBusy] = useState(false);
  const say = (text, isBad = false) => { setMsg(text); setBad(isBad); };

  async function run() {
    setBusy(true); say("Syncing…");
    const r = await syncNow();
    setBusy(false);
    if (r.error) return say(r.error, true);
    if (r.connected === false) return say(r.reason || "Not connected.", true);
    say(`Google Calendar is up to date: ${r.added} added, ${r.updated} updated, ${r.removed} removed${r.failed ? `, ${r.failed} could not be saved` : ""}.`, !!r.failed);
  }
  useEffect(() => {
    let result = "";
    try { result = sessionStorage.getItem("googleResult") || ""; sessionStorage.removeItem("googleResult"); } catch { /* ignore */ }
    (async () => {
      const s = await refreshStatus();
      if (result === "denied") say("Google access was not approved, so nothing was connected.", true);
      else if (result === "error") say("Connecting to Google did not work. Please try again.", true);
      if (s.connected) await run();   // bring Google up to date whenever the page opens
    })();
  }, []);

  return (
    <div className="card cal-google">
      {g.connected ? (
        <>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <div><strong>Google Calendar connected</strong>{g.email && <> as {g.email}</>}<br />
              <small>Your leave, travel and milestones are kept in your Google Calendar automatically.{g.lastSynced && <> Last synced {when_(g.lastSynced)}.</>}</small></div>
            <div className="row">
              <button className="ghost" disabled={busy} onClick={run}>Sync now</button>
              <button className="ghost" disabled={busy} onClick={async () => { const e = await disconnectGoogle(); say(e || "Disconnected. Events already in Google stay there.", !!e); }}>Disconnect</button>
            </div>
          </div>
        </>
      ) : (
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div><strong>Keep your Google Calendar up to date</strong><br />
            <small>Connect once and your leave, travel and milestones are added to your Google Calendar and kept current when they change. The portal only creates and edits its own events.</small></div>
          <button disabled={!g.loaded || busy} onClick={async () => { setBusy(true); const e = await connectGoogle(); if (e) { say(e, true); setBusy(false); } }}>Connect Google Calendar</button>
        </div>
      )}
      {msg && <p className={bad ? "error" : "cal-ok"}>{msg}</p>}
    </div>
  );
}

export default function Calendar({ profile, reviewer }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [team, setTeam] = useState(false);
  const [past, setPast] = useState(false);
  const [show, setShow] = useState({ leave: true, travel: true, milestone: true });
  const [skipped, setSkipped] = useState(0);   // milestones left out because the project has no start date

  useEffect(() => {
    let live = true;
    (async () => {
      setLoading(true); setError("");
      let lq = supabase.from("leave_requests").select("*, profiles!leave_requests_user_id_fkey(full_name)");
      let tq = supabase.from("travel_requests").select("*, profiles!travel_requests_user_id_fkey(full_name), projects(code)");
      if (!(reviewer && team)) { lq = lq.eq("user_id", profile.id); tq = tq.eq("user_id", profile.id); }
      const [l, t, p, d, mem, ms] = await Promise.all([
        lq, tq,
        supabase.from("projects").select("id, code, name, donor_id, start_date"),
        supabase.from("donors").select("id, period_months"),
        supabase.from("project_members").select("project_id").eq("user_id", profile.id),
        supabase.from("milestones").select("*").order("period"),
      ]);
      if (!live) return;
      const failed = [l, t, p, ms].find((x) => x.error);
      if (failed) { setError(failed.error.message); setLoading(false); return; }

      const mine = (r) => r.user_id === profile.id;
      const who = (r) => (mine(r) ? "" : (r.profiles?.full_name || "Staff") + ": ");
      const out = [];
      (l.data || []).filter((r) => r.status !== "rejected").forEach((r) => out.push({
        id: "l" + r.id, kind: "leave", start: r.start_date, end: r.end_date, status: r.status,
        title: `${who(r)}${cap(r.leave_type)} leave`, sub: r.reason || "",
        event: { title: `${who(r)}${cap(r.leave_type)} leave${r.status === "pending" ? " (pending)" : ""}`, start: r.start_date, end: r.end_date, details: r.reason || "" },
      }));
      (t.data || []).filter((r) => r.status !== "rejected").forEach((r) => out.push({
        id: "t" + r.id, kind: "travel", start: r.depart_date, end: r.return_date, status: r.status,
        title: `${who(r)}Travel to ${r.destination}`, sub: [r.purpose, r.projects?.code].filter(Boolean).join(" · "),
        event: {
          title: `${who(r)}Travel to ${r.destination}${r.status === "pending" ? " (pending)" : ""}`, start: r.depart_date, end: r.return_date, location: r.destination,
          details: [r.purpose, r.projects?.code && `Project: ${r.projects.code}`].filter(Boolean).join("\n"),
        },
      }));

      const months = Object.fromEntries((d.data || []).map((x) => [x.id, x.period_months]));
      const projects = Object.fromEntries((p.data || []).map((x) => [x.id, x]));
      const memberOf = new Set((mem.data || []).map((x) => x.project_id));
      let left = 0;
      (ms.data || []).filter((m) => (reviewer && team) || memberOf.has(m.project_id)).forEach((m) => {
        const pr = projects[m.project_id];
        const due = pr && periodEnd(pr.start_date, m.period, months[pr.donor_id] || 6);
        if (!due) { left++; return; }
        out.push({
          id: "m" + m.id, kind: "milestone", start: due, end: due, status: m.slot,
          title: `${pr.code} · ${m.indicator_code} · P${m.period}`, sub: m.milestone,
          event: {
            title: `Milestone P${m.period}: ${m.milestone}`.slice(0, 120), start: due,
            details: [`${m.indicator_code} (${pr.code})`, m.milestone, m.means_of_verification && `Means of verification: ${m.means_of_verification}`].filter(Boolean).join("\n\n"),
          },
        });
      });
      setSkipped(left);
      setItems(out);
      setLoading(false);
    })();
    return () => { live = false; };
  }, [team, profile.id, reviewer]);

  const groups = useMemo(() => {
    const t = today();
    const rows = items
      .filter((x) => show[x.kind] && (past || x.end >= t))
      .sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
    const g = [];
    rows.forEach((x) => {
      const k = monthOf(x.start);
      if (!g.length || g[g.length - 1][0] !== k) g.push([k, []]);
      g[g.length - 1][1].push(x);
    });
    return g;
  }, [items, show, past]);

  const toggle = (k) => setShow({ ...show, [k]: !show[k] });
  const when = (x) => (x.start === x.end ? day(x.start) : `${day(x.start)} to ${day(x.end)}`);

  return (
    <section>
      <h1>Calendar</h1>
      <GooglePanel />
      <p className="cal-note">Your leave, trips and project milestones in date order. Until you connect Google Calendar, each has an Add to Google Calendar button that opens Google with the event filled in.</p>
      <div className="card row cal-filters">
        {Object.entries(KINDS).map(([k, label]) => (
          <label className="check" key={k}><input type="checkbox" checked={show[k]} onChange={() => toggle(k)} /> {label}</label>
        ))}
        <label className="check"><input type="checkbox" checked={past} onChange={() => setPast(!past)} /> Show past</label>
        {reviewer && <label className="check"><input type="checkbox" checked={team} onChange={() => setTeam(!team)} /> Whole team and all projects</label>}
      </div>
      {error && <p className="error">{error}</p>}
      {loading ? <p className="loading">Loading…</p> : groups.length === 0 ? (
        <p className="empty">Nothing to show{past ? "" : " from today on"}.</p>
      ) : groups.map(([month, rows]) => (
        <div key={month} className="cal-month">
          <h3>{month}</h3>
          <table>
            <tbody>
              {rows.map((x) => (
                <tr key={x.id}>
                  <td className="cal-when">{when(x)}</td>
                  <td><span className={"tag cal-" + x.kind}>{KINDS[x.kind]}</span></td>
                  <td>{x.title}{x.sub && <><br /><small>{x.sub}</small></>}</td>
                  <td>{x.kind !== "milestone" && <span className={"tag " + x.status}>{x.status}</span>}</td>
                  <td className="cal-act"><AddToCalendar event={x.event} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {skipped > 0 && <p className="cal-note"><small>{skipped} milestone{skipped === 1 ? "" : "s"} not listed because the project has no start date.</small></p>}
    </section>
  );
}
