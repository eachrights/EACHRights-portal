import { useProject } from "../lib/projectContext.jsx";
import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { explain } from "../lib/crud";
import { can, rolesOf } from "../roles";
import ComplaintDetail from "../components/cfm/ComplaintDetail.jsx";
import { CHANNELS, TYPES, CATEGORIES, SENSITIVE, STATUS, AGE_GROUPS, fmtDate, today, isDone, nextDeadline, summary } from "../lib/cfm.js";

function Bars({ title, data }) {
  const rows = Object.entries(data || {}).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return (
    <div className="card"><h3 style={{ marginTop: 0 }}>{title}</h3>
      {rows.length === 0 ? <small>No data for this selection.</small> : <div className="reg-bars">{rows.map(([k, n]) => <div className="reg-bar" key={k}><span>{TYPES[k] || STATUS[k] || k}</span><i style={{ width: `${(n / max) * 100}%` }} /><span>{n}</span></div>)}</div>}
    </div>
  );
}

function Summary() {
  const { projectId } = useProject();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [s, setS] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => { summary(projectId, from, to).then(({ data, error: err }) => { setError(err || ""); setS(err ? null : data); }); }, [projectId, from, to]);
  const pct = (v) => (v == null ? "—" : `${v}%`);
  const tile = (n, l) => <div className="stat" key={l}><span className="stat-n">{n ?? "…"}</span><span className="stat-l">{l}</span></div>;
  return (
    <div>
      <div className="data-toolbar">
        <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {error && <p className="error">{error}. Run supabase/schema_v34.sql in the SQL Editor.</p>}
      {s && (<>
        <p className="reg-note">Counts and timings only; the text of a complaint is never shown here. You see the cases you are allowed to open.</p>
        <div className="data-stats">
          {tile(s.total, "Received")}{tile(s.open, "Still open")}{tile(s.overdue_ack, "Not acknowledged in time")}{tile(s.overdue_resolution, "Overdue for resolution")}
          {tile(pct(s.acknowledged_on_time_pct), "Acknowledged on time")}{tile(pct(s.resolved_on_time_pct), "Resolved on time")}{tile(s.avg_days_to_resolve ?? "—", "Average days to resolve")}{tile(pct(s.satisfied_pct), "Satisfied with the outcome")}
          {tile(s.anonymous, "Anonymous")}{tile(s.confidential, "Confidential")}
        </div>
        <div className="reg-split"><Bars title="By type" data={s.by_type} /><Bars title="By category" data={s.by_category} /><Bars title="By channel" data={s.by_channel} /><Bars title="By status" data={s.by_status} /><Bars title="By sex of complainant" data={s.by_sex} /></div>
      </>)}
    </div>
  );
}

function LogForm({ projects, onClose, onSaved }) {
  const { projectId: currentProject } = useProject();
  const [f, setF] = useState({ received_on: today(), channel: CHANNELS[0], type: "complaint", category: CATEGORIES[0], project_id: currentProject || "", description: "", anonymous: false, complainant_name: "", contact: "", follow_up_ok: true, sex: "", age_group: "", confidential: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const sensitive = SENSITIVE.includes(f.category) || f.confidential;
  async function save() {
    if (!f.description.trim()) return setError("Describe what was said or reported.");
    setBusy(true); setError("");
    const row = { ...f, project_id: f.project_id || null, sex: f.sex || null, age_group: f.age_group || null, complainant_name: f.anonymous ? null : f.complainant_name || null, contact: f.anonymous ? null : f.contact || null };
    const { data, error: err } = await supabase.from("complaints").insert(row).select("id, ref_no").single();
    setBusy(false);
    if (err) return setError(explain(err));
    onSaved(data);
  }
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label="Log a complaint or feedback">
        <div className="modal-head"><div><h2>Log a complaint or feedback</h2><small>Write down what the person said as closely as you can. Tell them they will hear back, and how.</small></div></div>
        <div className="modal-body">
          <div className="reg-grid">
            <label>Type<select value={f.type} onChange={(e) => set("type", e.target.value)}>{Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label>Category<select value={f.category} onChange={(e) => set("category", e.target.value)}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
            <label>How it reached us<select value={f.channel} onChange={(e) => set("channel", e.target.value)}>{CHANNELS.map((c) => <option key={c}>{c}</option>)}</select></label>
            <label>Date received<input type="date" max={today()} value={f.received_on} onChange={(e) => set("received_on", e.target.value)} /></label>
            <label>Project <small>(if known)</small><select value={f.project_id} onChange={(e) => set("project_id", e.target.value)}><option value="">Not known</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</select></label>
            <label className="wide">What was said or reported<textarea rows="5" value={f.description} onChange={(e) => set("description", e.target.value)} /></label>
          </div>
          <div className="reg-section">
            <h3>Who raised it</h3>
            <label className="reg-consent"><input type="checkbox" checked={f.anonymous} onChange={(e) => set("anonymous", e.target.checked)} /><span>Anonymous<small>No name or contact is saved. Nobody can follow up with the person.</small></span></label>
            {!f.anonymous && (
              <div className="reg-grid">
                <label>Name <small>(optional)</small><input value={f.complainant_name} onChange={(e) => set("complainant_name", e.target.value)} autoComplete="off" /></label>
                <label>Phone or other contact<input value={f.contact} onChange={(e) => set("contact", e.target.value)} autoComplete="off" /></label>
                <label className="reg-consent wide"><input type="checkbox" checked={f.follow_up_ok} onChange={(e) => set("follow_up_ok", e.target.checked)} /><span>They agree to be contacted about the outcome</span></label>
              </div>
            )}
            <div className="reg-grid">
              <label>Sex <small>(optional)</small><select value={f.sex} onChange={(e) => set("sex", e.target.value)}><option value="">Not stated</option><option>Female</option><option>Male</option><option>Other</option></select></label>
              <label>Age group <small>(optional)</small><select value={f.age_group} onChange={(e) => set("age_group", e.target.value)}><option value="">Not stated</option>{AGE_GROUPS.map((a) => <option key={a}>{a}</option>)}</select></label>
            </div>
          </div>
          <label className="reg-consent"><input type="checkbox" checked={sensitive} disabled={SENSITIVE.includes(f.category)} onChange={(e) => set("confidential", e.target.checked)} />
            <span>Confidential<small>{SENSITIVE.includes(f.category) ? "This category is always confidential." : "Only the executive director, M&E manager and the person it is assigned to can open it."}</small></span></label>
          {error && <p className="error">{error}</p>}
        </div>
        <div className="modal-foot"><button type="button" className="ghost" onClick={onClose} disabled={busy}>Cancel</button><button type="button" onClick={save} disabled={busy}>{busy ? "Saving…" : "Log it"}</button></div>
      </div>
    </div>
  );
}

// Complaints and feedback: log, assign, resolve and report. Sensitive cases are hidden from everyone except those who need them (schema_v34.sql).
export default function Complaints({ profile }) {
  const { projectId } = useProject();
  const r = rolesOf(profile);
  const viewer = can.viewCfm(r);
  const perms = { edit: viewer, assign: can.assignCfm(r), me: profile.id };
  const [tab, setTab] = useState("open");
  const [rows, setRows] = useState([]);
  const [projects, setProjects] = useState([]);
  const [staff, setStaff] = useState([]);
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [category, setCategory] = useState("");
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(true);

  async function load() {
    const [c, p, s] = await Promise.all([
      supabase.from("complaints").select("id, ref_no, received_on, channel, type, category, project_id, status, confidential, anonymous, assigned_to, created_by, ack_due, resolve_due, acknowledged_on, follow_up_ok").order("received_on", { ascending: false }).limit(2000),
      supabase.from("projects").select("id, code, name").order("code"),
      supabase.from("profiles").select("id, full_name, role, roles").order("full_name"),
    ]);
    setError(c.error ? (/does not exist|permission denied/i.test(c.error.message) ? `${c.error.message}. Run supabase/schema_v34.sql in the SQL Editor.` : explain(c.error)) : "");
    setRows(c.data || []); setProjects(p.data || []); setStaff(s.data || []); setLoading(false);
  }
  useEffect(() => { load(); }, []);

  const proj = (id) => projects.find((p) => p.id === id)?.code || "—";
  const who = (id) => staff.find((p) => p.id === id)?.full_name || "—";
  const ql = q.trim().toLowerCase();
  const list = rows.filter((c) => (!projectId || c.project_id === projectId) && (tab !== "open" || !isDone(c)) && (!type || c.type === type) && (!category || c.category === category) && (!ql || `${c.ref_no} ${c.category} ${c.channel}`.toLowerCase().includes(ql)));
  const late = rows.filter((c) => !projectId || c.project_id === projectId).filter((c) => nextDeadline(c)?.late).length;
  const handlers = staff.filter((p) => can.viewCfm(rolesOf(p)));

  return (
    <section>
      <div className="data-head">
        <div><h1>Complaints and feedback</h1><p className="data-sub">Log what communities and partners tell us, handle it by a deadline, and tell them what happened.</p></div>
        <button type="button" onClick={() => setAdding(true)}>Log a complaint or feedback</button>
      </div>
      <p className="reg-note">Sensitive reports (safeguarding, fraud, staff conduct, privacy) are confidential automatically. You only see cases you logged, cases assigned to you, and those your role allows. Opening a case is logged.</p>
      {note && <p className="notice">{note}</p>}{error && <p className="error">{error}</p>}
      <div className="tabs">
        <button type="button" className={tab === "open" ? "on" : ""} onClick={() => setTab("open")}>{viewer ? "Needs action" : "My open"}{late ? ` (${late} overdue)` : ""}</button>
        <button type="button" className={tab === "all" ? "on" : ""} onClick={() => setTab("all")}>{viewer ? "All" : "All I logged"} ({rows.length})</button>
        {viewer && <button type="button" className={tab === "summary" ? "on" : ""} onClick={() => setTab("summary")}>Summary</button>}
      </div>
      {tab === "summary" ? <Summary projects={projects} /> : (<>
        <div className="data-toolbar">
          <label className="grow">Search<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Reference (CF-2026-0001), category or channel" /></label>
          <label>Type<select value={type} onChange={(e) => setType(e.target.value)}><option value="">All</option>{Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>Category<select value={category} onChange={(e) => setCategory(e.target.value)}><option value="">All</option>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        </div>
        {loading ? <p className="loading">Loading…</p> : (
          <div className="data-card"><div className="data-scroll"><table className="data-table">
            <thead><tr><th>Ref</th><th>Received</th><th>Type</th><th>Category</th><th>Project</th><th>Status</th><th>Next deadline</th><th>Handled by</th><th></th></tr></thead>
            <tbody>
              {list.length === 0 && <tr><td colSpan="9" className="empty">{rows.length ? "Nothing matches." : "Nothing logged yet."}</td></tr>}
              {list.map((c) => { const dl = nextDeadline(c); return (
                <tr key={c.id}><td className="nowrap">{c.ref_no}{c.confidential && <><br /><small>Confidential</small></>}</td><td className="nowrap">{fmtDate(c.received_on)}</td><td>{TYPES[c.type]}</td><td>{c.category}</td><td>{proj(c.project_id)}</td>
                  <td><span className="chip-soft">{STATUS[c.status]}</span></td>
                  <td className={"nowrap" + (dl?.late ? " overdue" : "")}>{dl ? `${dl.label} ${fmtDate(dl.date)}${dl.late ? " (overdue)" : ""}` : "—"}</td><td>{c.assigned_to ? who(c.assigned_to) : <small>Not assigned</small>}</td>
                  <td className="act"><button type="button" className="ghost" onClick={() => setOpen(c.id)}>Open</button></td></tr>
              ); })}
            </tbody></table></div></div>
        )}
      </>)}
      {adding && <LogForm projects={projects} onClose={() => setAdding(false)} onSaved={(row) => { setAdding(false); setNote(`Logged as ${row.ref_no}.`); load(); }} />}
      {open && <ComplaintDetail key={open} id={open} projects={projects} staff={handlers.length ? [...handlers, ...staff.filter((s) => !handlers.some((h) => h.id === s.id))] : staff} perms={perms} onClose={() => setOpen(null)} onChanged={load} />}
    </section>
  );
}
