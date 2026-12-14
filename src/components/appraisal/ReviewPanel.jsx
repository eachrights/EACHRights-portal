import { useEffect, useState } from "react";
import { ANNUAL, SCORE_LABELS, STATUS_LABEL, STATUS_TAG, dueDate, overdue, quarterSpan, reviewName, finalRating, labelFor } from "../../lib/appraisal";

const day = (d) => new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

// What each side writes. Same columns, different wording for the person and the supervisor.
const FIELDS = {
  self: { quarter: [["highlights", "Your achievements this quarter", true], ["challenges", "Challenges you faced"], ["support", "Support you need"], ["summary", "Anything else you want to say"]],
          annual: [["summary", "Your summary of the year", true], ["highlights", "Your key achievements"], ["challenges", "Challenges"], ["support", "Support you need next year"]] },
  supervisor: { quarter: [["highlights", "Strengths shown"], ["challenges", "Areas to improve"], ["development", "Agreed development actions"], ["summary", "Overall comment", true]],
                annual: [["highlights", "Strengths over the year"], ["challenges", "Areas to improve"], ["development", "Development plan for next year"], ["summary", "Overall comment on the year", true]] },
};

const keyOf = (s) => (s.objective_id ? `o:${s.objective_id}` : `c:${s.competency_id}`);
const draftFrom = (notes, scores, side) => {
  const n = (notes || []).find((x) => x.side === side) || {};
  return {
    highlights: n.highlights || "", challenges: n.challenges || "", support: n.support || "", development: n.development || "", summary: n.summary || "",
    scores: Object.fromEntries((scores || []).filter((s) => s.side === side).map((s) => [keyOf(s), { score: String(s.score), note: s.note || "" }])),
  };
};

function ScoreSelect({ value, onChange }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Score">
      <option value="">Score…</option>
      {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} – {SCORE_LABELS[n]}</option>)}
    </select>
  );
}

// One review (a quarter, or the annual one). Shows the person's side and the supervisor's side, editable by the right
// person at the right time (the database enforces the same rules). `role` is "staff", "supervisor" or "viewer".
export default function ReviewPanel({ review, appraisal, cycle, objectives, competencies, notes, scores, role, isED, quarterSummary, busy, error, onSave, onAct }) {
  const q = review.quarter;
  const annual = q === ANNUAL;
  const open = cycle.status === "open";
  const selfEditable = open && role === "staff" && review.status === "open" && (annual || appraisal.objectives_status === "agreed");
  const supEditable = open && role === "supervisor" && review.status === "submitted";
  const [self, setSelf] = useState(() => draftFrom(notes, scores, "self"));
  const [sup, setSup] = useState(() => draftFrom(notes, scores, "supervisor"));
  const [ack, setAck] = useState("");
  // start again from what is saved whenever another review is opened or this one moves on a step
  useEffect(() => { setSelf(draftFrom(notes, scores, "self")); setSup(draftFrom(notes, scores, "supervisor")); setAck(""); }, [review.id, review.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const selfSeen = (notes || []).some((n) => n.side === "self") || (scores || []).some((s) => s.side === "self") || role === "staff";
  const supSeen = review.status === "reviewed" || review.status === "acknowledged" || role === "supervisor" || isED;
  const span = annual ? { start: cycle.start_date, end: cycle.end_date } : quarterSpan(cycle, q);
  const late = overdue(review, cycle);
  const rows = [
    ...objectives.map((o) => ({ key: `o:${o.id}`, title: o.title, sub: `${o.weight}% · ${o.measure || "no measure set"}` })),
    ...competencies.map((c) => ({ key: `c:${c.id}`, title: c.name, sub: c.description || "Competency" })),
  ];
  const shown = (side, key) => (scores || []).find((s) => s.side === side && keyOf(s) === key);
  const setScore = (setter, key, patch) => setter((d) => ({ ...d, scores: { ...d.scores, [key]: { score: "", note: "", ...(d.scores[key] || {}), ...patch } } }));
  const setText = (setter, k) => (e) => setter((d) => ({ ...d, [k]: e.target.value }));

  const fieldsFor = (side) => FIELDS[side][annual ? "annual" : "quarter"];
  const textBlock = (side, draft, setter, editable) => fieldsFor(side).map(([k, label, required]) => (
    <label key={k} className="appr-field">{label}{required && editable && <small> (required)</small>}
      {editable ? <textarea rows={k === "summary" ? 3 : 4} value={draft[k]} onChange={setText(setter, k)} />
                : <span className="appr-text">{(side === "self" ? (notes || []).find((n) => n.side === "self") : (notes || []).find((n) => n.side === "supervisor"))?.[k] || <small>Nothing written</small>}</span>}
    </label>
  ));

  return (
    <div className="appr-panel">
      <p className="row">
        <span className={"tag " + STATUS_TAG[review.status]}>{STATUS_LABEL[review.status]}</span>
        <small>{reviewName(q)} review · {day(span.start)} to {day(span.end)} · due {day(dueDate(cycle, q))}</small>
        {late && <span className="tag rejected">Overdue</span>}
      </p>
      {review.status === "open" && review.return_note && role === "staff" && <p className="notice"><strong>Sent back by your supervisor:</strong> {review.return_note}</p>}
      {!annual && appraisal.objectives_status !== "agreed" && role === "staff" && <p className="notice">Your objectives must be agreed by your supervisor before you can submit a quarterly review.</p>}
      {error && <p className="error" role="alert">{error}</p>}

      {annual && (
        <div className="appr-annual">
          <table className="plan-table">
            <thead><tr><th>Quarter</th><th>Status</th><th className="pc">Score</th></tr></thead>
            <tbody>
              {quarterSummary.quarters.map((x) => <tr key={x.q}><td>Q{x.q}</td><td>{STATUS_LABEL[x.status]}</td><td className="pc">{x.score == null ? "–" : <>{x.score.toFixed(2)} <small>{labelFor(x.score)}</small></>}</td></tr>)}
              <tr className="grp"><td colSpan={2}>Annual score {quarterSummary.annual.quarters ? `(average of ${quarterSummary.annual.quarters} quarter${quarterSummary.annual.quarters === 1 ? "" : "s"})` : ""}</td><td className="pc">{appraisal.final_score != null ? Number(appraisal.final_score).toFixed(2) : quarterSummary.annual.score != null ? quarterSummary.annual.score.toFixed(2) : "–"}</td></tr>
            </tbody>
          </table>
          {finalRating(appraisal) && <p><strong>Rating: {finalRating(appraisal)}</strong>{appraisal.moderated_label && <small> (moderated by the executive director from {appraisal.final_label})</small>}</p>}
          {appraisal.ed_comment && <p><strong>Executive director's comment:</strong> {appraisal.ed_comment}</p>}
        </div>
      )}

      {!annual && (
        <div className="scroll">
          <table className="plan-table appr-scores">
            <thead><tr><th>Objective or competency</th><th>Self-assessment</th><th>Supervisor</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const s = self.scores[r.key] || { score: "", note: "" }, v = sup.scores[r.key] || { score: "", note: "" };
                const selfRow = shown("self", r.key), supRow = shown("supervisor", r.key);
                return (
                  <tr key={r.key}>
                    <td><strong>{r.title}</strong><br /><small>{r.sub}</small></td>
                    <td>{selfEditable ? <><ScoreSelect value={s.score} onChange={(x) => setScore(setSelf, r.key, { score: x })} /><input placeholder="Evidence or comment" value={s.note} onChange={(e) => setScore(setSelf, r.key, { note: e.target.value })} /></>
                      : selfRow ? <>{selfRow.score} <small>{SCORE_LABELS[selfRow.score]}</small>{selfRow.note && <><br /><small>{selfRow.note}</small></>}</> : <small>{selfSeen ? "Not scored" : "Not submitted yet"}</small>}</td>
                    <td>{supEditable ? <><ScoreSelect value={v.score} onChange={(x) => setScore(setSup, r.key, { score: x })} /><input placeholder="Comment" value={v.note} onChange={(e) => setScore(setSup, r.key, { note: e.target.value })} /></>
                      : supRow ? <>{supRow.score} <small>{SCORE_LABELS[supRow.score]}</small>{supRow.note && <><br /><small>{supRow.note}</small></>}</> : <small>{supSeen ? "Not scored yet" : "Hidden until your supervisor completes the review"}</small>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="appr-sides">
        <section>
          <h4>{role === "staff" ? "Your side" : `${appraisal.staff_name || "Staff member"}'s side`}</h4>
          {selfEditable || (notes || []).some((n) => n.side === "self") ? textBlock("self", self, setSelf, selfEditable) : <p><small>{role === "staff" ? "Nothing written yet." : "Not submitted yet."}</small></p>}
          {selfEditable && (
            <p className="row">
              <button type="button" className="ghost" disabled={busy} onClick={() => onSave("self", self)}>Save draft</button>
              <button type="button" disabled={busy} onClick={() => onAct("submit", { side: "self", draft: self })}>Submit to {appraisal.supervisor_name || "supervisor"}</button>
            </p>
          )}
        </section>
        <section>
          <h4>{role === "supervisor" ? "Your assessment" : `${appraisal.supervisor_name || "Supervisor"}'s assessment`}</h4>
          {supEditable || ((notes || []).some((n) => n.side === "supervisor")) ? textBlock("supervisor", sup, setSup, supEditable) : <p><small>{supSeen ? (review.status === "open" ? "Waiting for the staff member to submit." : "Not written yet.") : "Hidden until your supervisor completes the review."}</small></p>}
          {supEditable && (
            <p className="row">
              <button type="button" className="ghost" disabled={busy} onClick={() => onSave("supervisor", sup)}>Save draft</button>
              <button type="button" disabled={busy} onClick={() => onAct("complete", { side: "supervisor", draft: sup })}>Complete review</button>
              <button type="button" className="ghost" disabled={busy} onClick={() => onAct("return")}>Send back</button>
            </p>
          )}
        </section>
      </div>

      {role === "staff" && review.status === "reviewed" && (!annual || appraisal.endorsed_at) && (
        <div className="card">
          <h4>Acknowledge this review</h4>
          <p><small>Acknowledging means you have read it. It does not mean you agree with everything; add your own comment if you want.</small></p>
          <label className="appr-field">Your comment <small>(optional)</small><textarea rows={3} value={ack} onChange={(e) => setAck(e.target.value)} /></label>
          <p><button type="button" disabled={busy} onClick={() => onAct("acknowledge", { comment: ack })}>Acknowledge</button></p>
        </div>
      )}
      {role === "staff" && annual && review.status === "reviewed" && !appraisal.endorsed_at && <p className="notice">Waiting for the executive director to endorse your annual appraisal.</p>}
      {review.status === "acknowledged" && review.ack_comment && <p><strong>Staff comment:</strong> {review.ack_comment}</p>}
      {annual && isED && role !== "staff" && review.status === "reviewed" && !appraisal.endorsed_at && (
        <EndorseBox appraisal={appraisal} busy={busy} onAct={onAct} />
      )}
      {isED && (review.status === "reviewed" || review.status === "acknowledged") && (
        <p><button type="button" className="ghost" disabled={busy} onClick={() => onAct("reopen")}>Reopen this review</button> <small>Sends it back to the supervisor, with a reason on record.</small></p>
      )}
    </div>
  );
}

function EndorseBox({ appraisal, busy, onAct }) {
  const calc = appraisal.final_label || "";
  const [label, setLabel] = useState(calc);
  const [comment, setComment] = useState("");
  return (
    <div className="card">
      <h4>Endorse the annual appraisal</h4>
      <p><small>Calculated rating: <strong>{calc || "–"}</strong>{appraisal.final_score != null ? ` (${Number(appraisal.final_score).toFixed(2)})` : ""}. Change it only if you are moderating the supervisor's result.</small></p>
      <label className="appr-field">Rating
        <select value={label} onChange={(e) => setLabel(e.target.value)}>
          {Object.values(SCORE_LABELS).reverse().map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
      </label>
      <label className="appr-field">Comment <small>(optional)</small><textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} /></label>
      <p><button type="button" disabled={busy} onClick={() => onAct("endorse", { label, comment })}>Endorse</button></p>
    </div>
  );
}
