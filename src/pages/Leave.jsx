import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { changeRow, removeRow, ask, explain } from "../lib/crud";
import RowActions from "../components/RowActions.jsx";
import AddToCalendar from "../components/AddToCalendar.jsx";
import { syncSoon } from "../lib/googleSync";
import SignDialog from "../components/SignDialog.jsx";
import SignOffMark from "../components/SignOffMark.jsx";
import { loadSignOffs, recordSignOff } from "../lib/signatures.js";

const empty = { leave_type: "annual", start_date: "", end_date: "", reason: "" };

export default function Leave({ profile, reviewer }) {
  const [rows, setRows] = useState([]);
  const [form, setForm] = useState(empty);
  const [editId, setEditId] = useState(null);
  const [error, setError] = useState("");
  const [signing, setSigning] = useState(null);   // the request waiting for the approver's signature
  const [signs, setSigns] = useState({});          // recorded signatures, "<id>|approver" -> row
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function load() {
    let q = supabase.from("leave_requests")
      .select("*, profiles!leave_requests_user_id_fkey(full_name)").order("created_at", { ascending: false });
    if (!reviewer) q = q.eq("user_id", profile.id);
    const { data } = await q;
    setRows(data || []);
    loadSignOffs("leave", (data || []).map((x) => x.id)).then(setSigns).catch(() => setSigns({}));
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
  async function decideRow(id, status) {
    const { data, error: e } = await supabase.from("leave_requests")
      .update({ status, approver_id: profile.id, decided_at: new Date().toISOString() }).eq("id", id).eq("status", "pending").select("id");
    if (e) throw new Error(explain(e));
    if (!data || data.length === 0) throw new Error("Nothing was changed. You may not have permission, or it is no longer pending.");
  }
  async function reject(id) {
    setError("");
    try { await decideRow(id, "rejected"); } catch (e) { setError(e.message); }
    load();
  }
  // Approving asks for a signature (and a stamp, if the approver's role has one). The decision is saved first, then signed;
  // if the signature fails the request stays approved and the row offers "Add signature" to try again.
  async function confirmSign(sig) {
    const row = signing;
    setError("");
    if (row.status === "pending") await decideRow(row.id, "approved");
    try { await recordSignOff({ type: "leave", id: row.id, step: "approver", ...sig }); }
    catch (e) { setError(`The request is approved, but your signature was not saved: ${e.message} Press "Add signature" on its row to try again.`); }
    setSigning(null); load();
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
                <td><span className={"tag " + r.status}>{r.status}</span>{signs[`${r.id}|approver`] && <SignOffMark s={signs[`${r.id}|approver`]} />}</td>
                <td>
                  {r.status !== "rejected" && <AddToCalendar event={{
                    title: `${mine ? "" : (r.profiles?.full_name || "Staff") + ": "}${r.leave_type[0].toUpperCase() + r.leave_type.slice(1)} leave${r.status === "pending" ? " (pending)" : ""}`,
                    start: r.start_date, end: r.end_date, details: r.reason || "",
                  }} />}{" "}
                  {r.status === "approved" && r.approver_id === profile.id && !signs[`${r.id}|approver`] && <button className="ghost" onClick={() => setSigning(r)}>Add signature</button>}{" "}
                  {mine && r.status === "pending" && <RowActions onEdit={() => edit(r)} onDelete={() => withdraw(r)} deleteLabel="Withdraw" />}
                  {reviewer && r.status === "pending" && !mine && (
                    <>
                      <button onClick={() => setSigning(r)}>Approve</button>{" "}
                      <button className="ghost" onClick={() => reject(r.id)}>Reject</button>
                    </>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {signing && (
        <SignDialog
          profile={profile}
          title="Approve and sign this leave request"
          intro={`${signing.profiles?.full_name || "Staff member"}: ${signing.leave_type} leave, ${signing.start_date} to ${signing.end_date}`}
          confirmLabel={signing.status === "pending" ? "Approve and sign" : "Add signature"}
          onCancel={() => setSigning(null)}
          onConfirm={confirmSign}
        />
      )}
    </section>
  );
}
