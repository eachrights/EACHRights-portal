import { useEffect, useState } from "react";
import { supabase } from "../../supabaseClient";
import { explain } from "../../lib/crud";
import { STATUS, LIKELIHOOD, IMPACT, BAND_LABEL, KIND, LEARNING_STATUS, bandOf, scoreOf, trendOf, TREND_TEXT, reviewState, reviewRisk, fmtDate, today, addDays } from "../../lib/risks.js";

// Days until the next review, by rating: the more serious the risk, the sooner we look again.
const NEXT_REVIEW_DAYS = { critical: 30, high: 60, medium: 90, low: 180 };

// One risk: what it is, who owns it, how it has changed, a review form, its history and the lessons and decisions linked to it.
export default function RiskDetail({ id, projects, staff, nodes, learning, perms, onClose, onChanged, onEdit, onLog, onOpenEntry }) {
  const [r, setR] = useState(null);
  const [events, setEvents] = useState([]);
  const [rev, setRev] = useState(null);       // review form: { likelihood, impact, nextReview, note }
  const [touched, setTouched] = useState(false); // has the person picked the next review date themselves?
  const [st, setSt] = useState({ status: "open", reason: "" });
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const [a, b] = await Promise.all([
      supabase.from("risks").select("*").eq("id", id).single(),
      supabase.from("risk_events").select("*").eq("risk_id", id).order("at", { ascending: true }),
    ]);
    if (a.error) return setError(explain(a.error));
    setR(a.data); setEvents(b.data || []);
    setRev({ likelihood: a.data.likelihood, impact: a.data.impact, nextReview: addDays(today(), NEXT_REVIEW_DAYS[bandOf(scoreOf(a.data))]), note: "" });
    setTouched(false);
    setSt({ status: a.data.status, reason: a.data.close_reason || "" });
  }
  useEffect(() => { load(); }, [id]);

  const who = (uid) => staff.find((p) => p.id === uid)?.full_name || (uid ? "Staff member" : "System");
  const done = (text) => { setMsg(text); setError(""); load(); onChanged(); };

  function pick(k, v) {
    const next = { ...rev, [k]: v };
    if (!touched && (k === "likelihood" || k === "impact")) next.nextReview = addDays(today(), NEXT_REVIEW_DAYS[bandOf(Number(next.likelihood) * Number(next.impact))]);
    setRev(next);
  }
  async function saveReview() {
    setBusy(true); setError(""); setMsg("");
    const err = await reviewRisk(id, rev);
    setBusy(false);
    if (err) return setError(err);
    done("Review recorded.");
  }
  async function saveStatus() {
    if (st.status === "closed" && !st.reason.trim()) return setError("Say why the risk is closed.");
    setBusy(true); setError(""); setMsg("");
    const patch = { status: st.status, ...(st.status === "closed" ? { close_reason: st.reason.trim() } : {}) };
    const { data, error: err } = await supabase.from("risks").update(patch).eq("id", id).select("id");
    setBusy(false);
    if (err) return setError(explain(err));
    if (!data?.length) return setError("Nothing was changed. You may not have permission.");
    done("Status saved.");
  }
  async function addNote() {
    if (!note.trim()) return;
    setBusy(true);
    const { error: err } = await supabase.from("risk_events").insert({ risk_id: id, kind: "note", note: note.trim() });
    setBusy(false);
    if (err) return setError(explain(err));
    setNote(""); load();
  }

  if (!r || !rev) return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal wide">{error ? <p className="error">{error}</p> : <p>Opening risk…</p>}<div className="modal-foot"><button type="button" className="ghost" onClick={onClose}>Close</button></div></div>
    </div>
  );

  const score = scoreOf(r);
  const band = bandOf(score);
  const trend = trendOf(r);
  const rs = reviewState(r);
  const project = projects.find((p) => p.id === r.project_id);
  const node = nodes.find((n) => n.id === r.framework_node_id);
  const canEdit = perms.manage || r.owner_id === perms.me;
  const closed = r.status === "closed";
  const related = learning.filter((e) => e.risk_id === id);
  const newScore = Number(rev.likelihood) * Number(rev.impact);

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label="Risk">
        <div className="modal-head">
          <div><h2>{r.ref_no} · {r.title}</h2><small>{r.category}{project ? ` · ${project.code} ${project.name}` : ""}</small></div>
          <span className="row"><span className="chip-soft">{STATUS[r.status]}</span><span className={"rk-chip " + band}>{BAND_LABEL[band]} · {score}</span></span>
        </div>
        <div className="modal-body">
          {error && <p className="error">{error}</p>}{msg && <p className="notice">{msg}</p>}
          {rs.late && <p className="notice warn-note">The review was due on {fmtDate(r.review_due)}. Record a review below, even if nothing has changed.</p>}
          {r.status === "occurred" && <p className="notice warn-note">This risk has happened. Check the fallback plan, and record what you learned in the learning log.</p>}

          <div className="reg-grid">
            <div><small>Owner</small><br />{who(r.owner_id)}{staff.find((s) => s.id === r.owner_id)?.active === false && <small> (inactive: choose a new owner)</small>}</div>
            <div><small>Rating when first logged → now</small><br />{r.initial_score ?? "—"} → {score} <span className={"rk-trend " + trend}>{TREND_TEXT[trend]}</span></div>
            <div><small>Last reviewed</small><br />{fmtDate(r.last_reviewed_on) || "—"}</div>
            <div><small>Next review</small><br /><span className={rs.late ? "overdue" : ""}>{closed ? "—" : fmtDate(r.review_due) || "—"}{rs.late ? " (overdue)" : ""}</span></div>
          </div>

          <div className="reg-section" style={{ borderTop: 0, marginTop: ".8rem", paddingTop: 0 }}>
            {r.description && <><h3>What could happen</h3><p style={{ whiteSpace: "pre-wrap", margin: 0 }}>{r.description}</p></>}
            {node && <><h3 style={{ marginTop: "1rem" }}>Result it puts at risk</h3><p style={{ margin: 0 }}>{[node.code, node.title].filter(Boolean).join(" · ")}</p>{node.assumptions && <p className="rk-assumption"><b>Assumption on the framework:</b> {node.assumptions}</p>}</>}
            {(r.mitigation || r.contingency) && <div className="reg-grid" style={{ marginTop: "1rem" }}>
              {r.mitigation && <div><h3 style={{ margin: "0 0 .3rem" }}>Mitigation</h3><p style={{ whiteSpace: "pre-wrap", margin: 0 }}>{r.mitigation}</p></div>}
              {r.contingency && <div><h3 style={{ margin: "0 0 .3rem" }}>If it happens</h3><p style={{ whiteSpace: "pre-wrap", margin: 0 }}>{r.contingency}</p></div>}
            </div>}
            {closed && r.close_reason && <p className="reg-note" style={{ marginTop: "1rem" }}>Closed on {fmtDate(r.closed_on)}: {r.close_reason}</p>}
          </div>

          {canEdit && !closed && (
            <div className="reg-section">
              <h3>Record a review</h3>
              <div className="reg-grid">
                <label>Likelihood now<select value={rev.likelihood} onChange={(e) => pick("likelihood", e.target.value)}>{Object.entries(LIKELIHOOD).map(([k, v]) => <option key={k} value={k}>{k} · {v}</option>)}</select></label>
                <label>Impact now<select value={rev.impact} onChange={(e) => pick("impact", e.target.value)}>{Object.entries(IMPACT).map(([k, v]) => <option key={k} value={k}>{k} · {v}</option>)}</select></label>
                <div><small>New rating</small><br /><span className={"rk-chip " + bandOf(newScore)}>{BAND_LABEL[bandOf(newScore)]} · {newScore}</span></div>
                <label>Next review<input type="date" min={addDays(today(), 1)} value={rev.nextReview} onChange={(e) => { setTouched(true); setRev({ ...rev, nextReview: e.target.value }); }} /></label>
                <label className="wide">What has changed? Is the mitigation working?<textarea rows="2" value={rev.note} onChange={(e) => setRev({ ...rev, note: e.target.value })} /></label>
                <div className="row wide"><button type="button" disabled={busy} onClick={saveReview}>Save review</button></div>
              </div>
            </div>
          )}

          {canEdit && (
            <div className="reg-section">
              <h3>Status</h3>
              <div className="reg-grid">
                <label>Status<select value={st.status} onChange={(e) => setSt({ ...st, status: e.target.value })}>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                {st.status === "closed" && <label className="wide">Why is it closed? <small>(no longer relevant, fully mitigated, project ended…)</small><input value={st.reason} onChange={(e) => setSt({ ...st, reason: e.target.value })} /></label>}
                <div className="row wide">
                  <button type="button" className="ghost" disabled={busy || (st.status === r.status && (st.status !== "closed" || st.reason === (r.close_reason || "")))} onClick={saveStatus}>Save status</button>
                  <button type="button" className="ghost" disabled={busy} onClick={() => onEdit(r)}>Edit details</button>
                </div>
              </div>
            </div>
          )}

          <div className="reg-section">
            <h3>Lessons and decisions linked to this risk</h3>
            {related.length === 0 && <small>None yet. When a risk happens, or you change course because of it, record it so the next project benefits.</small>}
            {related.map((e) => <div className="rk-row" key={e.id}><div><b>{e.ref_no}</b> · {e.title}<p><small>{KIND[e.kind]} · {LEARNING_STATUS[e.status]} · {fmtDate(e.entry_date)}</small></p></div><button type="button" className="ghost" onClick={() => onOpenEntry(e)}>Open</button></div>)}
            {perms.manage && <div className="row" style={{ marginTop: ".6rem" }}>
              <button type="button" className="ghost" onClick={() => onLog("lesson", r)}>Record a lesson</button>
              <button type="button" className="ghost" onClick={() => onLog("decision", r)}>Record a decision</button>
            </div>}
          </div>

          <div className="reg-section rk-history">
            <h3>History</h3>
            {events.length === 0 && <small>Nothing yet.</small>}
            {events.map((e) => <p key={e.id}><small>{new Date(e.at).toLocaleString()} · {who(e.actor)} ·</small> {e.note}</p>)}
            {canEdit && <div className="row" style={{ marginTop: ".6rem" }}>
              <input style={{ flex: 1, minWidth: 220 }} placeholder="Add a note" value={note} onChange={(e) => setNote(e.target.value)} />
              <button type="button" className="ghost" disabled={busy || !note.trim()} onClick={addNote}>Add note</button>
            </div>}
          </div>
        </div>
        <div className="modal-foot"><button type="button" className="ghost" onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}
