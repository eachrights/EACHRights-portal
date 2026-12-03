import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { changeRow, removeRow, ask, explain } from "../lib/crud";
import RowActions from "../components/RowActions.jsx";

const empty = { project_id: "", category: "transport", amount: "", expense_date: "", description: "" };

export default function Expenses({ profile, reviewer, approver }) {
  const [rows, setRows] = useState([]);
  const [projects, setProjects] = useState([]);
  const [form, setForm] = useState(empty);
  const [editId, setEditId] = useState(null);
  const [error, setError] = useState("");
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function load() {
    let q = supabase.from("expense_claims")
      .select("*, profiles!expense_claims_user_id_fkey(full_name), projects(code)").order("created_at", { ascending: false });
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
    const payload = { ...form, project_id: form.project_id || null };
    const err = editId
      ? await changeRow("expense_claims", editId, payload)
      : explain((await supabase.from("expense_claims").insert(payload)).error);
    if (err) return setError(err);
    reset(); load();
  }
  function edit(r) {
    setForm({ project_id: r.project_id || "", category: r.category, amount: r.amount, expense_date: r.expense_date, description: r.description || "" });
    setEditId(r.id); setError(""); window.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function withdraw(r) {
    if (!ask(`Withdraw this ${r.category} claim for ${r.amount}?`)) return;
    const err = await removeRow("expense_claims", r.id);
    if (err) return setError(err);
    if (editId === r.id) reset();
    load();
  }
  async function decide(id, status) {
    await supabase.from("expense_claims")
      .update({ status, approver_id: profile.id, decided_at: new Date().toISOString() }).eq("id", id);
    load();
  }

  return (
    <section>
      <h1>Expense claims</h1>
      <div className="card">
        {editId && <div className="editing-bar">Editing a pending claim <button className="ghost" onClick={reset}>Cancel editing</button></div>}
        <div className="grid">
          <label>Project
            <select value={form.project_id} onChange={set("project_id")}>
              <option value="">Select project</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.code}: {p.name}</option>)}
            </select>
          </label>
          <label>Category
            <select value={form.category} onChange={set("category")}>
              {["transport", "accommodation", "meals", "supplies", "other"].map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label>Amount<input type="number" min="0" value={form.amount} onChange={set("amount")} /></label>
          <label>Date<input type="date" value={form.expense_date} onChange={set("expense_date")} /></label>
          <label className="wide">Description<input value={form.description} onChange={set("description")} /></label>
          <button onClick={submit} disabled={!(Number(form.amount) > 0) || !form.expense_date}>{editId ? "Save changes" : "Submit claim"}</button>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      <table>
        <thead><tr>{reviewer && <th>Staff</th>}<th>Date</th><th>Category</th><th>Project</th><th>Amount</th><th>Status</th><th></th></tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={7} className="empty">No expense claims yet.</td></tr>}
          {rows.map((r) => {
            const mine = r.user_id === profile.id;
            return (
              <tr key={r.id}>
                {reviewer && <td>{r.profiles?.full_name}</td>}
                <td>{r.expense_date}</td>
                <td>{r.category}<br /><small>{r.description}</small></td>
                <td>{r.projects?.code}</td>
                <td>{r.amount}</td>
                <td><span className={"tag " + r.status}>{r.status}</span></td>
                <td>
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
