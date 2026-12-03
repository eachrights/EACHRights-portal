import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { changeRow, removeRow, ask, explain } from "../lib/crud";
import RowActions from "../components/RowActions.jsx";
import IndicatorSetup from "../components/IndicatorSetup.jsx";

export default function Indicators({ reviewer, profile, canManage, canDelete }) {
  const [tab, setTab] = useState("data");
  const [indicators, setIndicators] = useState([]);
  const [values, setValues] = useState([]);
  const [form, setForm] = useState({ indicator_id: "", period: "", value: "" });
  const [error, setError] = useState("");
  const [editId, setEditId] = useState(null);

  async function load() {
    const [i, v] = await Promise.all([
      supabase.from("indicators").select("*, projects(code)").order("name"),
      supabase.from("indicator_values").select("*, indicators(name, unit, projects(code))").order("period", { ascending: false }).limit(100),
    ]);
    setIndicators(i.data || []); setValues(v.data || []);
  }
  useEffect(() => { load(); }, []);

  const reset = () => { setForm({ indicator_id: "", period: "", value: "" }); setEditId(null); setError(""); };
  async function submit() {
    setError("");
    if (editId) {
      const row = values.find((v) => v.id === editId);
      // a corrected draft or rejected value goes back to review; approvers' corrections keep the status
      const patch = { period: form.period, value: form.value, ...(row.status === "rejected" || row.status === "draft" ? { status: "submitted" } : {}) };
      const err = await changeRow("indicator_values", editId, patch);
      if (err) return setError(err);
    } else {
      const { error } = await supabase.from("indicator_values").insert({ ...form, status: "submitted" });
      if (error) return setError(explain(error));
    }
    reset(); load();
  }
  function edit(v) {
    setForm({ indicator_id: v.indicator_id, period: v.period, value: v.value });
    setEditId(v.id); setError(""); window.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function remove(v) {
    const warn = v.status === "approved" ? " It is approved, so the indicator's current value will change." : "";
    if (!ask(`Delete the value ${v.value} for ${v.indicators?.name || "this indicator"} (${v.period})?${warn}`)) return;
    const err = await removeRow("indicator_values", v.id);
    if (err) return setError(err);
    if (editId === v.id) reset();
    load();
  }
  async function decide(id, status) {
    await supabase.from("indicator_values").update({ status }).eq("id", id);
    load();
  }

  return (
    <section>
      <h1>Indicators</h1>
      {canManage && (
        <div className="tabs">
          <button className={tab === "data" ? "on" : ""} onClick={() => setTab("data")}>Enter and review data</button>
          <button className={tab === "setup" ? "on" : ""} onClick={() => setTab("setup")}>Manage indicators</button>
        </div>
      )}
      {tab === "setup" && canManage && <IndicatorSetup canDelete={canDelete} />}
      {tab === "data" && <>
      <div className="card">
        {editId && <div className="editing-bar">Editing a value <button className="ghost" onClick={reset}>Cancel editing</button></div>}
        <div className="grid">
        <label>Indicator
          <select disabled={!!editId} value={form.indicator_id} onChange={(e) => setForm({ ...form, indicator_id: e.target.value })}>
            <option value="">Select indicator</option>
            {indicators.map((i) => <option key={i.id} value={i.id}>{i.projects?.code}: {i.name}</option>)}
          </select>
        </label>
        <label>Reporting period (first day)<input type="date" value={form.period} onChange={(e) => setForm({ ...form, period: e.target.value })} /></label>
        <label>Value<input type="number" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} /></label>
        <button onClick={submit} disabled={!form.indicator_id || !form.period || form.value === ""}>{editId ? "Save changes" : "Submit for review"}</button>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      <table>
        <thead><tr><th>Project</th><th>Indicator</th><th>Period</th><th>Value</th><th>Status</th><th></th></tr></thead>
        <tbody>
          {values.map((v) => (
            <tr key={v.id}>
              <td>{v.indicators?.projects?.code}</td>
              <td>{v.indicators?.name}</td>
              <td>{v.period}</td>
              <td>{v.value} <small>{v.indicators?.unit}</small></td>
              <td><span className={"tag " + (v.status === "submitted" ? "pending" : v.status)}>{v.status}</span></td>
              {(
                <td>
                  {((v.entered_by === profile?.id && v.status !== "approved") || reviewer) && <RowActions onEdit={() => edit(v)} onDelete={() => remove(v)} />}{" "}
                  {reviewer && v.status === "submitted" && (
                    <>
                      <button onClick={() => decide(v.id, "approved")}>Approve</button>{" "}
                      <button className="ghost" onClick={() => decide(v.id, "rejected")}>Reject</button>
                    </>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      </>}
    </section>
  );
}
