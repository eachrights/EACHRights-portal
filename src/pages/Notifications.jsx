import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { explain } from "../lib/crud";
import { useNotifications } from "../components/NotificationCenter.jsx";

// [tag, tone] per kind. Tones use the portal's existing colours: warn, bad, ok.
const KINDS = {
  access_request: ["Needs action", "warn"], access_granted: ["Access", "ok"], access_declined: ["Access", "bad"], requisition_waiting: ["Needs action", "warn"], submission_waiting: ["Needs action", "warn"], value_waiting: ["Needs action", "warn"],
  approvals_waiting: ["Needs action", "warn"], value_returned: ["Needs correction", "warn"], submission_returned: ["Needs correction", "warn"], report_due: ["Reminder", "warn"],
  report_overdue: ["Overdue", "bad"], data_overdue: ["Overdue", "bad"],
  risk_review_due: ["Reminder", "warn"], risk_review_overdue: ["Overdue", "bad"], risk_assigned: ["Risk owner", "ok"], risk_escalated: ["Attention", "bad"], learning_follow_up: ["Reminder", "warn"],
  requisition_rejected: ["Rejected", "bad"], submission_rejected: ["Rejected", "bad"], value_rejected: ["Rejected", "bad"], leave_rejected: ["Rejected", "bad"],
};
const kindOf = (k) => KINDS[k] || ["Update", "ok"];

function ago(iso) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export default function Notifications({ profile, go, isIT }) {
  const { items, unread, loaded, markRead, markAllRead, reload } = useNotifications();
  const [tab, setTab] = useState("all");
  const [emailOn, setEmailOn] = useState(true);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    supabase.from("notification_settings").select("email_enabled").eq("user_id", profile.id).maybeSingle()
      .then(({ data }) => { if (data) setEmailOn(data.email_enabled); });
  }, [profile.id]);

  async function saveEmail(on) {
    setError(""); setEmailOn(on);
    const { error: e } = await supabase.from("notification_settings").upsert({ user_id: profile.id, email_enabled: on, updated_at: new Date().toISOString() });
    if (e) { setEmailOn(!on); setError(explain(e)); }
  }

  async function runNow() {
    setError(""); setMsg(""); setBusy(true);
    const { data, error: e } = await supabase.rpc("run_reminders_now");
    setBusy(false);
    if (e) return setError(explain(e));
    setMsg(`${data} new reminder${data === 1 ? "" : "s"} created. Each person is only reminded once for the same thing.`);
    reload();
  }

  const open = (n) => { markRead(n.id); if (n.link) go(n.link); };
  const shown = tab === "unread" ? items.filter((n) => !n.read_at) : items;

  return (
    <section>
      <h1>Notifications</h1>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: ".75rem" }}>
        <div className="tabs" style={{ marginBottom: 0, borderBottom: 0 }}>
          <button className={tab === "all" ? "on" : ""} onClick={() => setTab("all")}>All</button>
          <button className={tab === "unread" ? "on" : ""} onClick={() => setTab("unread")}>Unread{unread ? ` (${unread})` : ""}</button>
        </div>
        <button className="ghost" onClick={markAllRead} disabled={!unread}>Mark all as read</button>
      </div>

      {error && <p className="error">{error}</p>}
      {msg && <p className="notice">{msg}</p>}

      {!loaded && <p className="empty">Loading…</p>}
      {loaded && shown.length === 0 && <p className="empty">{tab === "unread" ? "You are all caught up." : "Nothing yet. Requests waiting for you, decisions on your work and reminders will appear here."}</p>}

      <ul className="notif-list">
        {shown.map((n) => {
          const [tag, tone] = kindOf(n.kind);
          return (
            <li key={n.id} className={"notif" + (n.read_at ? "" : " unread")}>
              <div className="notif-body">
                <div className="notif-head"><span className={"notif-tag " + tone}>{tag}</span><strong>{n.title}</strong><small>{ago(n.created_at)}</small></div>
                {n.body && <p>{n.body}</p>}
              </div>
              <div className="row-actions">
                {n.link && <button onClick={() => open(n)}>Open</button>}
                {!n.read_at && <button className="ghost" onClick={() => markRead(n.id)}>Mark read</button>}
              </div>
            </li>
          );
        })}
      </ul>

      <h3>Email</h3>
      <div className="card">
        <label className="wide inline"><input type="checkbox" checked={emailOn} onChange={(e) => saveEmail(e.target.checked)} />Also email me my notifications{profile.email ? ` (${profile.email})` : ""}</label>
        <p><small>Emails are sent a few minutes after something happens, one message per person, and only for notifications you have not read yet. They always appear here as well.</small></p>
        {isIT && (
          <p style={{ marginBottom: 0 }}>
            <button className="ghost" onClick={runNow} disabled={busy}>{busy ? "Running…" : "Run reminders now"}</button>{" "}
            <small>IT only. Reminders also run by themselves every morning at 08:00 (Nairobi).</small>
          </p>
        )}
      </div>
    </section>
  );
}
