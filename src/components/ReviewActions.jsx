import { useState } from "react";

// Approve, return for correction, or reject, with one comment box.
//   onDecide(action, comment) returns an error sentence, or null when it worked.
//   blockApprove: a reason approval cannot happen (shown on the button)
//   warnApprove: a warning the reviewer must confirm before approving (possible duplicate, unusual value)
export default function ReviewActions({ onDecide, blockApprove = "", warnApprove = "", busyLabel = "" }) {
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function go(action) {
    setError("");
    if (action !== "approve" && !note.trim()) return setError("Write a comment first, so the person knows what to fix.");
    if (action === "approve" && warnApprove && !window.confirm(`${warnApprove}\n\nApprove it anyway?`)) return;
    if (action === "reject" && !window.confirm("Reject this for good? The person cannot send it again. Use \"Return for correction\" if it can be fixed.")) return;
    setBusy(true);
    const err = await onDecide(action, note);
    setBusy(false);
    if (err) setError(err); else setNote("");
  }

  return (
    <div className="rv-actions">
      <label>Comment <small>(needed to return or reject)</small>
        <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: the total looks too high, please check the attendance sheet." />
      </label>
      <div className="row">
        <button onClick={() => go("approve")} disabled={busy || !!blockApprove} title={blockApprove}>Approve</button>
        <button className="ghost" onClick={() => go("return")} disabled={busy}>Return for correction</button>
        <button className="danger" onClick={() => go("reject")} disabled={busy}>Reject</button>
        {busy && busyLabel && <small>{busyLabel}</small>}
      </div>
      {blockApprove && <small className="rv-block">{blockApprove}</small>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

export function Flags({ flags }) {
  if (!flags?.length) return null;
  return (
    <ul className="rv-flags">
      {flags.map((f, i) => <li key={i} className={f.level}><b>{f.level === "error" ? "Cannot be approved" : f.level === "warn" ? "Check" : "Note"}</b> {f.text}</li>)}
    </ul>
  );
}
