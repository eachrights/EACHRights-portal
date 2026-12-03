import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { changeRow, removeRow, ask, explain } from "../lib/crud";
import RowActions from "../components/RowActions.jsx";
import AddToCalendar from "../components/AddToCalendar.jsx";
import { syncSoon } from "../lib/googleSync";

const empty = { project_id: "", destination: "", purpose: "", depart_date: "", return_date: "", est_cost: "" };

export default function Travel({ profile, reviewer, approver }) {
  const [rows, setRows] = useState([]);
  const [projects, setProjects] = useState([]);
  const [form, setForm] = useState(empty);
  const [editId, setEditId] = useState(null);
  const [error, setError] = useState("");
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function load() {
    let q = supabase.from("travel_requests")
      .select("*, profiles!travel_requests_user_id_fkey(full_name), projects(code)")
      .order("created_at", { ascending: false });
    if (!reviewer) q = q.eq("user_id", profile.id);
    const { data } = await q;
    setRows(data || []);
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
  async function decide(id, status) {
    await supabase.from("travel_requests")
      .update({ status, approver_id: profile.id, decided_at: new Date().toISOString() }).eq("id", id);
    load();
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
                <td><span className={"tag " + r.status}>{r.status}</span></td>
                <td>
                  {r.status !== "rejected" && <AddToCalendar event={{
                    title: `${mine ? "" : (r.profiles?.full_name || "Staff") + ": "}Travel to ${r.destination}${r.status === "pending" ? " (pending)" : ""}`,
                    start: r.depart_date, end: r.return_date, location: r.destination,
                    details: [r.purpose, r.projects?.code && `Project: ${r.projects.code}`].filter(Boolean).join("\n"),
                  }} />}{" "}
                  {mine && r.status === "pending" && <RowActions onEdit={() => edit(r)} onDelete={() => withdraw(r)} deleteLabel="Withdraw" />}
                  {approver && r.status === "pending" && !mine && (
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
