import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { changeRow, removeRow, ask, explain } from "../lib/crud";
import RowActions from "../components/RowActions.jsx";
import AddToCalendar from "../components/AddToCalendar.jsx";
import { syncSoon } from "../lib/googleSync";
import SignDialog from "../components/SignDialog.jsx";
import SignOffMark from "../components/SignOffMark.jsx";
import { loadSignOffs, recordSignOff } from "../lib/signatures.js";

const empty = { project_id: "", destination: "", purpose: "", depart_date: "", return_date: "", est_cost: "" };

export default function Travel({ profile, reviewer, approver }) {
  const [rows, setRows] = useState([]);
  const [projects, setProjects] = useState([]);
  const [form, setForm] = useState(empty);
  const [editId, setEditId] = useState(null);
  const [error, setError] = useState("");
  const [signing, setSigning] = useState(null);   // the request waiting for the approver's signature
  const [signs, setSigns] = useState({});          // recorded signatures, "<id>|approver" -> row
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function load() {
    let q = supabase.from("travel_requests")
      .select("*, profiles!travel_requests_user_id_fkey(full_name), projects(code)")
      .order("created_at", { ascending: false });
    if (!reviewer) q = q.eq("user_id", profile.id);
    const { data } = await q;
    setRows(data || []);
    loadSignOffs("travel", (data || []).map((x) => x.id)).then(setSigns).catch(() => setSigns({}));
    const p = await supabase.from("projects").select("id, code, name");
    setProjects(p.data || []);
  }
  useEffect(() => { load(); }, []);

  const reset = () => { setForm(empty); setEditId(null); setError(""); };
  async function submit() {
    setError("");
    const payload = { ...form, project_id: form.project_id || null, est_cost: form.est_cost === "" ? null : form.est_cost };
    const err = editId
      ? await changeRow("travel_requests", editId, payload)
      : explain((await supabase.from("travel_requests").insert(payload)).error);
    if (err) return setError(err);
    reset(); load(); syncSoon();
  }
  function edit(r) {
    setForm({ project_id: r.project_id || "", destination: r.destination, purpose: r.purpose, depart_date: r.depart_date, return_date: r.return_date, est_cost: r.est_cost ?? "" });
    setEditId(r.id); setError(""); window.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function withdraw(r) {
    if (!ask(`Withdraw the travel request to ${r.destination}?`)) return;
    const err = await removeRow("travel_requests", r.id);
    if (err) return setError(err);
    if (editId === r.id) reset();
    load(); syncSoon();
  }
  async function decideRow(id, status) {
    const { data, error: e } = await supabase.from("travel_requests")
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
    try { await recordSignOff({ type: "travel", id: row.id, step: "approver", ...sig }); }
    catch (e) { setError(`The request is approved, but your signature was not saved: ${e.message} Press "Add signature" on its row to try again.`); }
    setSigning(null); load();
  }
  const badDates = form.depart_date && form.return_date && form.return_date < form.depart_date;

  return (
    <section>
      <h1>Travel</h1>
      <div className="card">
        {editId && <div className="editing-bar">Editing a pending request <button className="ghost" onClick={reset}>Cancel editing</button></div>}
        <div className="grid">
          <label>Destination<input value={form.destination} onChange={set("destination")} /></label>
          <label>Project
            <select value={form.project_id} onChange={set("project_id")}>
              <option value="">Select project</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.code}: {p.name}</option>)}
            </select>
          </label>
          <label>Departure<input type="date" value={form.depart_date} onChange={set("depart_date")} /></label>
          <label>Return<input type="date" value={form.return_date} onChange={set("return_date")} /></label>
          <label>Estimated cost<input type="number" min="0" value={form.est_cost} onChange={set("est_cost")} /></label>
          <label className="wide">Purpose<input value={form.purpose} onChange={set("purpose")} /></label>
          <button onClick={submit} disabled={!form.destination || !form.purpose || !form.depart_date || !form.return_date || badDates}>{editId ? "Save changes" : "Request travel"}</button>
        </div>
        {badDates && <p className="error">The return date is before the departure date.</p>}
      </div>
      {error && <p className="error">{error}</p>}
      <table>
        <thead><tr>{reviewer && <th>Staff</th>}<th>Destination</th><th>Dates</th><th>Project</th><th>Cost</th><th>Status</th><th></th></tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={7} className="empty">No travel requests yet.</td></tr>}
          {rows.map((r) => {
            const mine = r.user_id === profile.id;
            return (
              <tr key={r.id}>
                {reviewer && <td>{r.profiles?.full_name}</td>}
                <td>{r.destination}<br /><small>{r.purpose}</small></td>
                <td>{r.depart_date} to {r.return_date}</td>
                <td>{r.projects?.code}</td>
                <td>{r.est_cost}</td>
                <td><span className={"tag " + r.status}>{r.status}</span>{signs[`${r.id}|approver`] && <SignOffMark s={signs[`${r.id}|approver`]} />}</td>
                <td>
                  {r.status !== "rejected" && <AddToCalendar event={{
                    title: `${mine ? "" : (r.profiles?.full_name || "Staff") + ": "}Travel to ${r.destination}${r.status === "pending" ? " (pending)" : ""}`,
                    start: r.depart_date, end: r.return_date, location: r.destination,
                    details: [r.purpose, r.projects?.code && `Project: ${r.projects.code}`].filter(Boolean).join("\n"),
                  }} />}{" "}
                  {r.status === "approved" && r.approver_id === profile.id && !signs[`${r.id}|approver`] && <button className="ghost" onClick={() => setSigning(r)}>Add signature</button>}{" "}
                  {mine && r.status === "pending" && <RowActions onEdit={() => edit(r)} onDelete={() => withdraw(r)} deleteLabel="Withdraw" />}
                  {approver && r.status === "pending" && !mine && (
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
          title="Approve and sign this travel request"
          intro={`${signing.profiles?.full_name || "Staff member"}: travel to ${signing.destination}, ${signing.depart_date} to ${signing.return_date}`}
          confirmLabel={signing.status === "pending" ? "Approve and sign" : "Add signature"}
          onCancel={() => setSigning(null)}
          onConfirm={confirmSign}
        />
      )}
    </section>
  );
}
