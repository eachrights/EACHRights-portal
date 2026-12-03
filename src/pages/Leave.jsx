import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { changeRow, removeRow, ask, explain } from "../lib/crud";
import RowActions from "../components/RowActions.jsx";
import AddToCalendar from "../components/AddToCalendar.jsx";
import { syncSoon } from "../lib/googleSync";

const empty = { leave_type: "annual", start_date: "", end_date: "", reason: "" };

export default function Leave({ profile, reviewer }) {
  const [rows, setRows] = useState([]);
  const [form, setForm] = useState(empty);
  const [editId, setEditId] = useState(null);
  const [error, setError] = useState("");
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function load() {
    let q = supabase.from("leave_requests")
      .select("*, profiles!leave_requests_user_id_fkey(full_name)").order("created_at", { ascending: false });
    if (!reviewer) q = q.eq("user_id", profile.id);
    const { data } = await q;
    setRows(data || []);
  }
  useEffect(() => { load(); }, []);

  const reset = () => { setForm(empty); setEditId(null); setError(""); };
  async function submit() {
    setError("");
    const err = editId
      ? await changeRow("leave_requests", editId, form)
      : explain((await supabase.from("leave_requests").insert(form)).error);
    if (err) return setError(err);
    reset(); load(); syncSoon();
  }
  function edit(r) {
    setForm({ leave_type: r.leave_type, start_date: r.start_date, end_date: r.end_date, reason: r.reason || "" });
    setEditId(r.id); setError(""); window.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function withdraw(r) {
    if (!ask(`Withdraw this ${r.leave_type} leave request (${r.start_date} to ${r.end_date})?`)) return;
    const err = await removeRow("leave_requests", r.id);
    if (err) return setError(err);
    if (editId === r.id) reset();
    load(); syncSoon();
  }
  async function decide(id, status) {
    await supabase.from("leave_requests")
      .update({ status, approver_id: profile.id, decided_at: new Date().toISOString() }).eq("id", id);
    load();
  }
  const days = (r) => Math.round((new Date(r.end_date) - new Date(r.start_date)) / 864e5) + 1;
  const badDates = form.start_date && form.end_date && form.end_date < form.start_date;

  return (
    <section>
      <h1>Leave</h1>
      <div className="card">
        {editId && <div className="editing-bar">Editing a pending request <button className="ghost" onClick={reset}>Cancel editing</button></div>}
        <div className="grid">
          <label>Type
            <select value={form.leave_type} onChange={set("leave_type")}>
              {["annual", "sick", "unpaid", "other"].map((t) => <option key={t}>{t}</option>)}
            </select>
          </label>
          <label>Reason (optional)<input value={form.reason} onChange={set("reason")} /></label>
          <label>From<input type="date" value={form.start_date} onChange={set("start_date")} /></label>
          <label>To<input type="date" value={form.end_date} onChange={set("end_date")} /></label>
          <button onClick={submit} disabled={!form.start_date || !form.end_date || badDates}>{editId ? "Save changes" : "Request leave"}</button>
        </div>
        {badDates && <p className="error">The end date is before the start date.</p>}
      </div>
      {error && <p className="error">{error}</p>}
      <table>
        <thead><tr>{reviewer && <th>Staff</th>}<th>Type</th><th>Dates</th><th>Days</th><th>Status</th><th></th></tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={6} className="empty">No leave requests yet.</td></tr>}
          {rows.map((r) => {
            const mine = r.user_id === profile.id;
            return (
              <tr key={r.id}>
                {reviewer && <td>{r.profiles?.full_name}</td>}
                <td>{r.leave_type}<br /><small>{r.reason}</small></td>
                <td>{r.start_date} to {r.end_date}</td>
                <td>{days(r)}</td>
                <td><span className={"tag " + r.status}>{r.status}</span></td>
                <td>
                  {r.status !== "rejected" && <AddToCalendar event={{
                    title: `${mine ? "" : (r.profiles?.full_name || "Staff") + ": "}${r.leave_type[0].toUpperCase() + r.leave_type.slice(1)} leave${r.status === "pending" ? " (pending)" : ""}`,
                    start: r.start_date, end: r.end_date, details: r.reason || "",
                  }} />}{" "}
                  {mine && r.status === "pending" && <RowActions onEdit={() => edit(r)} onDelete={() => withdraw(r)} deleteLabel="Withdraw" />}
                  {reviewer && r.status === "pending" && !mine && (
                    <>
                      <button onClick={() => decide(r.id, "approved")}>Approve</button>{" "}
                      <button className="ghost" onClick={() => decide(r.id, "rejected")}>Reject</button>
                    </>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
