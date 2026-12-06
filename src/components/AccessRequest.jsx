import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";

// Shown to people who can see no project: a short message to IT and the executive director asking to be added.
export default function AccessRequest() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [note, setNote] = useState(null);

  useEffect(() => {
    supabase.from("project_access_requests").select("id").eq("status", "pending").limit(1)
      .then(({ data }) => setWaiting((data || []).length > 0));
  }, []);

  async function send(e) {
    e.preventDefault();
    setBusy(true); setNote(null);
    const { error } = await supabase.rpc("request_project_access", { p_message: text });
    setBusy(false);
    if (error) return setNote({ type: "error", text: error.message });
    setWaiting(true); setOpen(false); setText("");
  }

  if (waiting) return <p className="access-note">Your request for project access is waiting. IT or the executive director will answer it, and you will get a notification.</p>;
  return (
    <div className="access-request">
      {!open ? <button type="button" onClick={() => setOpen(true)}>Request access</button> : (
        <form onSubmit={send} className="card">
          <label>Which project do you need, and why?
            <textarea rows={3} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. I joined the EACH-01 team as an M&E officer" autoFocus />
          </label>
          {note && <p className="error">{note.text}</p>}
          <div className="row">
            <button type="submit" disabled={busy || text.trim().length < 3}>{busy ? "Sending…" : "Send request"}</button>
            <button type="button" className="ghost" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}
