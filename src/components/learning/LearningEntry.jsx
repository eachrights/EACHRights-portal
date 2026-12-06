import { useState } from "react";
import { supabase } from "../../supabaseClient";
import { explain } from "../../lib/crud";
import { THEMES, KIND, LEARNING_STATUS, STATUS_BY_KIND, OUTCOME, today, addDays, fmtDate } from "../../lib/risks.js";

// A lesson learned or an adaptive-management decision: add one, change one, or read one.
// A decision records the evidence that prompted it, what was decided and why, who agreed it, and later whether it worked.
export default function LearningEntry({ kind, initial, projects, staff, nodes, indicators, risks, perms, onClose, onSaved }) {
  const editing = !!initial?.id;
  const k = initial?.kind || kind;
  const isDecision = k === "decision";
  const readOnly = editing && !perms.manage;
  const [f, setF] = useState({
    project_id: initial?.project_id || "", entry_date: initial?.entry_date || today(), title: initial?.title || "", theme: initial?.theme || THEMES[0],
    context: initial?.context || "", lesson: initial?.lesson || "", recommendation: initial?.recommendation || "",
    decision: initial?.decision || "", rationale: initial?.rationale || "", expected_effect: initial?.expected_effect || "",
    risk_id: initial?.risk_id || "", framework_node_id: initial?.framework_node_id || "", indicator_id: initial?.indicator_id || "",
    follow_up_due: initial?.follow_up_due || (isDecision ? addDays(today(), 90) : ""),
    status: initial?.status || (isDecision ? "proposed" : "recorded"), outcome: initial?.outcome || "", outcome_result: initial?.outcome_result || "",
    for_reports: initial?.for_reports ?? true,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (key, v) => setF((p) => ({ ...p, [key]: v, ...(key === "project_id" ? { risk_id: "", framework_node_id: "", indicator_id: "" } : {}) }));

  const agreedBy = initial?.decided_by ? staff.find((s) => s.id === initial.decided_by)?.full_name || "a colleague" : "";
  // Anyone who manages risks can propose a decision. Only decision-makers can agree one; after that, anyone can mark it implemented or reviewed.
  const allowed = !isDecision ? STATUS_BY_KIND.lesson : perms.decide ? STATUS_BY_KIND.decision : initial?.decided_by ? ["agreed", "implemented", "reviewed"] : ["proposed"];
  // The outcome can only be written on an entry that already exists, so a new entry cannot start as applied or reviewed.
  const statusChoices = editing ? allowed : allowed.filter((s) => s !== "applied" && s !== "reviewed");
  const myRisks = risks.filter((r) => r.project_id === f.project_id);
  const myNodes = nodes.filter((n) => n.project_id === f.project_id);
  const myInds = indicators.filter((i) => i.project_id === f.project_id);
  const linkOff = !f.project_id;

  async function save() {
    if (!f.title.trim()) return setError("Give the entry a short title.");
    if (!f.context.trim()) return setError(isDecision ? "Say what evidence or event prompted this decision." : "Say what happened.");
    if (!isDecision && !f.lesson.trim()) return setError("Write what was learned.");
    if (isDecision && (!f.decision.trim() || !f.rationale.trim())) return setError("Write what was decided and why.");
    if (f.status === "reviewed" && (!f.outcome.trim() || !f.outcome_result)) return setError("Say what happened afterwards and whether the decision worked.");
    setBusy(true); setError("");
    const row = {
      entry_date: f.entry_date, title: f.title.trim(), theme: f.theme, context: f.context.trim(),
      ...(isDecision
        ? { decision: f.decision.trim(), rationale: f.rationale.trim(), expected_effect: f.expected_effect.trim() || null }
        : { lesson: f.lesson.trim(), recommendation: f.recommendation.trim() || null }),
      risk_id: f.risk_id || null, framework_node_id: f.framework_node_id || null, indicator_id: f.indicator_id || null,
      follow_up_due: f.follow_up_due || null, status: f.status, for_reports: f.for_reports,
    };
    let res;
    if (editing) res = await supabase.from("learning_log").update({ ...row, outcome: f.outcome.trim() || null, outcome_result: f.outcome_result || null }).eq("id", initial.id).select("id");
    else res = await supabase.from("learning_log").insert({ ...row, kind: k, project_id: f.project_id || null }).select("id, ref_no");
    setBusy(false);
    if (res.error) return setError(explain(res.error));
    if (!res.data?.length) return setError("Nothing was saved. You may not have permission.");
    onSaved(editing ? "Entry updated." : `Recorded as ${res.data[0].ref_no}.`);
  }

  const label = KIND[k];
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label={label}>
        <div className="modal-head">
          <div>
            <h2>{editing ? `${initial.ref_no} · ${label}` : isDecision ? "Record a decision" : "Record a lesson"}</h2>
            <small>{isDecision ? "Adaptive management: when the evidence says change course, write down what you changed and why, so you can check later whether it worked." : "What did the team learn that others should know? Be specific enough that someone could act on it."}</small>
          </div>
          {editing && <span className="chip-soft">{LEARNING_STATUS[initial.status]}</span>}
        </div>
        <div className="modal-body">
          <fieldset disabled={readOnly || busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            {agreedBy && <p className="notice">Agreed by {agreedBy} on {fmtDate(initial.decided_on)}.</p>}
            <div className="reg-grid">
              <label>Project<select value={f.project_id} disabled={editing || readOnly} onChange={(e) => set("project_id", e.target.value)}><option value="">Whole organisation</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</select></label>
              <label>Theme<select value={f.theme} onChange={(e) => set("theme", e.target.value)}>{THEMES.map((t) => <option key={t}>{t}</option>)}</select></label>
              <label>Date<input type="date" max={today()} value={f.entry_date} onChange={(e) => set("entry_date", e.target.value)} /></label>
              <label className="wide">Title<input value={f.title} onChange={(e) => set("title", e.target.value)} placeholder={isDecision ? "For example: Move legal aid clinics to market days" : "For example: Radio announcements reached more women than posters"} autoFocus={!editing} /></label>
              <label className="wide">{isDecision ? "What evidence or event prompted this?" : "What happened?"}<textarea rows="3" value={f.context} onChange={(e) => set("context", e.target.value)} placeholder={isDecision ? "The indicator results, feedback, incident or risk that showed a change was needed." : "The situation, in a few sentences."} /></label>
              {isDecision ? (<>
                <label className="wide">What was decided or changed?<textarea rows="3" value={f.decision} onChange={(e) => set("decision", e.target.value)} /></label>
                <label className="wide">Why? <small>(what the evidence showed, and the options you did not choose)</small><textarea rows="3" value={f.rationale} onChange={(e) => set("rationale", e.target.value)} /></label>
                <label className="wide">What should be different as a result?<textarea rows="2" value={f.expected_effect} onChange={(e) => set("expected_effect", e.target.value)} placeholder="Say how you will know it worked, for example which indicator should move." /></label>
              </>) : (<>
                <label className="wide">What did we learn?<textarea rows="3" value={f.lesson} onChange={(e) => set("lesson", e.target.value)} /></label>
                <label className="wide">What should we do differently next time?<textarea rows="2" value={f.recommendation} onChange={(e) => set("recommendation", e.target.value)} /></label>
              </>)}
            </div>

            <div className="reg-section">
              <h3>Connect it to the rest of the project <small>(optional)</small></h3>
              <div className="reg-grid">
                <label>Risk<select value={f.risk_id} disabled={linkOff} onChange={(e) => set("risk_id", e.target.value)}><option value="">{linkOff ? "Choose a project first" : "Not linked"}</option>{myRisks.map((r) => <option key={r.id} value={r.id}>{r.ref_no} · {r.title}</option>)}</select></label>
                <label>Framework item<select value={f.framework_node_id} disabled={linkOff} onChange={(e) => set("framework_node_id", e.target.value)}><option value="">{linkOff ? "Choose a project first" : "Not linked"}</option>{myNodes.map((n) => <option key={n.id} value={n.id}>{[n.code, n.title].filter(Boolean).join(" · ")}</option>)}</select></label>
                <label>Indicator<select value={f.indicator_id} disabled={linkOff} onChange={(e) => set("indicator_id", e.target.value)}><option value="">{linkOff ? "Choose a project first" : "Not linked"}</option>{myInds.map((i) => <option key={i.id} value={i.id}>{[i.code, i.name].filter(Boolean).join(" · ")}</option>)}</select></label>
              </div>
            </div>

            <div className="reg-section">
              <h3>Follow-up</h3>
              <div className="reg-grid">
                <label>Status<select value={f.status} onChange={(e) => set("status", e.target.value)}>{statusChoices.map((s) => <option key={s} value={s}>{LEARNING_STATUS[s]}</option>)}</select></label>
                <label>{isDecision ? "Check whether it worked by" : "Check it was applied by"}<input type="date" value={f.follow_up_due} onChange={(e) => set("follow_up_due", e.target.value)} /></label>
                {isDecision && !perms.decide && !initial?.decided_by && <small className="wide">A project manager, M&E manager or the executive director agrees the decision. You can propose it.</small>}
                {(f.status === "reviewed" || f.status === "applied") && (<>
                  {isDecision && <label>Did it work?<select value={f.outcome_result} onChange={(e) => set("outcome_result", e.target.value)}><option value="">Choose…</option>{Object.entries(OUTCOME).map(([key, v]) => <option key={key} value={key}>{v}</option>)}</select></label>}
                  <label className="wide">{isDecision ? "What happened afterwards?" : "How was it applied?"}<textarea rows="3" value={f.outcome} onChange={(e) => set("outcome", e.target.value)} /></label>
                </>)}
                <label className="reg-consent wide"><input type="checkbox" checked={f.for_reports} onChange={(e) => set("for_reports", e.target.checked)} /><span>Include in the project narrative report<small>Untick to keep this entry internal. It stays in the log either way.</small></span></label>
              </div>
            </div>
          </fieldset>
          {error && <p className="error">{error}</p>}
        </div>
        <div className="modal-foot"><button type="button" className="ghost" onClick={onClose} disabled={busy}>{readOnly ? "Close" : "Cancel"}</button>{!readOnly && <button type="button" onClick={save} disabled={busy}>{busy ? "Saving…" : editing ? "Save changes" : "Save"}</button>}</div>
      </div>
    </div>
  );
}
