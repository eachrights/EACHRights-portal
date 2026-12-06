import { useEffect, useState } from "react";
import { supabase } from "../../supabaseClient";
import { explain } from "../../lib/crud";
import { TYPES, STATUS, FEEDBACK, fmtDate, nextDeadline, logComplaintView } from "../../lib/cfm.js";

// One case: what was reported, who handles it, its history, the resolution and the complainant's feedback on it.
export default function ComplaintDetail({ id, projects, staff, perms, onClose, onChanged }) {
  const [c, setC] = useState(null);
  const [events, setEvents] = useState([]);
  const [d, setD] = useState(null); // editable fields
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const [a, b] = await Promise.all([
      supabase.from("complaints").select("*").eq("id", id).single(),
      supabase.from("complaint_events").select("*").eq("complaint_id", id).order("at", { ascending: true }),
    ]);
    if (a.error) return setError(explain(a.error));
    setC(a.data); setEvents(b.data || []);
    setD({ status: a.data.status, assigned_to: a.data.assigned_to || "", resolution: a.data.resolution || "", complainant_feedback: a.data.complainant_feedback || "" });
  }
  useEffect(() => { load(); logComplaintView(id); }, [id]);

  const who = (uid) => staff.find((p) => p.id === uid)?.full_name || (uid ? "Staff member" : "System");
  async function save() {
    setBusy(true); setError(""); setMsg("");
    const patch = { status: d.status, resolution: d.resolution || null, complainant_feedback: d.complainant_feedback || null };
    if (perms.assign) patch.assigned_to = d.assigned_to || null;
    const { data, error: err } = await supabase.from("complaints").update(patch).eq("id", id).select("id");
    setBusy(false);
    if (err) return setError(explain(err));
    if (!data || !data.length) return setError("Nothing was changed. You may not have permission.");
    setMsg("Saved."); load(); onChanged();
  }
  async function addNote(kind) {
    if (!note.trim()) return;
    setBusy(true);
    const { error: err } = await supabase.from("complaint_events").insert({ complaint_id: id, kind, note: note.trim() });
    setBusy(false);
    if (err) return setError(explain(err));
    setNote(""); load();
  }

  if (!c || !d) return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal wide">{error ? <p className="error">{error}</p> : <p>Opening case…</p>}<div className="modal-foot"><button type="button" className="ghost" onClick={onClose}>Close</button></div></div>
    </div>
  );
  const dl = nextDeadline(c);
  const proj = projects.find((p) => p.id === c.project_id);
  const needsFeedback = d.status === "closed" && !c.anonymous && c.follow_up_ok;
  const canEdit = perms.edit || c.assigned_to === perms.me;

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label="Complaint or feedback">
        <div className="modal-head">
          <div><h2>{c.ref_no} · {TYPES[c.type]}</h2><small>{c.category} · received {fmtDate(c.received_on)} by {c.channel}{proj ? ` · ${proj.code}` : ""}</small></div>
          <span className="row">{c.confidential && <span className="chip-soft">Confidential</span>}<span className="chip-soft">{STATUS[c.status]}</span></span>
        </div>
        <div className="modal-body">
          {error && <p className="error">{error}</p>}{msg && <p className="notice">{msg}</p>}
          {dl && <p className={"notice" + (dl.late ? " warn-note" : "")}>{dl.label} {fmtDate(dl.date)}{dl.late ? " (overdue)" : ""}</p>}
          {c.confidential && <p className="reg-note">Confidential case. Only the executive director, the M&E manager, the person it is assigned to and the person who logged it can open it. Every opening is logged. Do not discuss it outside those people.</p>}
          <div className="reg-section" style={{ borderTop: 0, marginTop: 0, paddingTop: 0 }}>
            <h3>What was reported</h3>
            <p style={{ whiteSpace: "pre-wrap", margin: 0 }}>{c.description}</p>
            <div className="reg-grid" style={{ marginTop: ".8rem" }}>
              <div><small>From</small><br />{c.anonymous ? "Anonymous" : c.complainant_name || "Not given"}</div>
              {!c.anonymous && <div><small>Contact</small><br />{c.contact || "—"}{!c.follow_up_ok && <small> (do not contact)</small>}</div>}
              <div><small>Sex · age group</small><br />{[c.sex, c.age_group].filter(Boolean).join(" · ") || "Not stated"}</div>
              <div><small>Handled by</small><br />{who(c.assigned_to) === "System" ? "Not assigned" : who(c.assigned_to)}</div>
            </div>
          </div>

          {canEdit && (
            <div className="reg-section">
              <h3>Handle this case</h3>
              <div className="reg-grid">
                <label>Status<select value={d.status} onChange={(e) => setD({ ...d, status: e.target.value })}>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                {perms.assign && <label>Assigned to<select value={d.assigned_to} onChange={(e) => setD({ ...d, assigned_to: e.target.value })}><option value="">Not assigned</option>{staff.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></label>}
                <label className="wide">Resolution <small>(what was done; needed to resolve or close)</small><textarea rows="3" value={d.resolution} onChange={(e) => setD({ ...d, resolution: e.target.value })} /></label>
                <label>Complainant's feedback on the outcome{needsFeedback ? " *" : ""}<select value={d.complainant_feedback} onChange={(e) => setD({ ...d, complainant_feedback: e.target.value })}><option value="">Not recorded</option>{Object.entries(FEEDBACK).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                <div className="row wide"><button type="button" disabled={busy} onClick={save}>Save changes</button></div>
              </div>
            </div>
          )}

          <div className="reg-section">
            <h3>History</h3>
            {events.length === 0 && <small>Nothing yet.</small>}
            {events.map((e) => <p key={e.id} style={{ margin: ".2rem 0" }}><small>{new Date(e.at).toLocaleString()} · {who(e.actor)} ·</small> {e.kind === "contact" ? "Contacted complainant: " : ""}{e.note}</p>)}
            <div className="row" style={{ marginTop: ".6rem" }}>
              <input style={{ flex: 1, minWidth: 220 }} placeholder="Add a note (or what was said when you contacted the complainant)" value={note} onChange={(e) => setNote(e.target.value)} />
              <button type="button" className="ghost" disabled={busy || !note.trim()} onClick={() => addNote("note")}>Add note</button>
              {!c.anonymous && <button type="button" className="ghost" disabled={busy || !note.trim()} onClick={() => addNote("contact")}>Log contact</button>}
            </div>
          </div>
        </div>
        <div className="modal-foot"><button type="button" className="ghost" onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}
