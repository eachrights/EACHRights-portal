import { useState } from "react";
import { OBJECTIVES_LABEL, totalWeight } from "../../lib/appraisal";

const EMPTY = { id: null, title: "", description: "", measure: "", weight: "" };

// The objectives agreed at the start of the year. The person drafts them (weights add up to 100) and sends them to their
// supervisor, who agrees them or sends them back with a note. The supervisor may also revise them later in the year.
// `role` is "staff", "supervisor" or "viewer". Everything it changes goes through the callbacks.
export default function ObjectivesPanel({ appraisal, cycle, objectives, role, busy, error, onSave, onDelete, onAct }) {
  const [form, setForm] = useState(null);
  const [formErr, setFormErr] = useState("");
  const total = totalWeight(objectives);
  const open = cycle.status === "open";
  const canEdit = open && ((role === "staff" && appraisal.objectives_status === "draft") || role === "supervisor");
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function save(e) {
    e.preventDefault();
    setFormErr("");
    const weight = Number(form.weight);
    if (!form.title.trim()) return setFormErr("Give the objective a title.");
    if (!Number.isInteger(weight) || weight < 1 || weight > 100) return setFormErr("The weight is a whole number from 1 to 100.");
    const msg = await onSave({ id: form.id, title: form.title.trim(), description: form.description.trim() || null, measure: form.measure.trim() || null, weight });
    if (msg) return setFormErr(msg);
    setForm(null);
  }

  return (
    <div className="appr-panel">
      <p className="row">
        <span className={"tag " + (appraisal.objectives_status === "agreed" ? "approved" : appraisal.objectives_status === "submitted" ? "pending" : "")}>{OBJECTIVES_LABEL[appraisal.objectives_status]}</span>
        <small>Weights add up to <strong style={{ color: total === 100 ? "inherit" : "#a3322a" }}>{total}</strong> of 100.</small>
      </p>
      {role === "staff" && appraisal.objectives_status === "draft" && appraisal.objectives_note && (
        <p className="notice"><strong>Your supervisor sent these back:</strong> {appraisal.objectives_note}</p>
      )}
      {error && <p className="error" role="alert">{error}</p>}

      {objectives.length === 0 ? <p><small>No objectives yet.{canEdit ? " Add the 3 to 6 things you will be judged on this year." : ""}</small></p> : (
        <table className="plan-table">
          <thead><tr><th>Objective</th><th>How it will be measured</th><th className="pc">Weight</th>{canEdit && <th />}</tr></thead>
          <tbody>
            {objectives.map((o) => (
              <tr key={o.id}>
                <td><strong>{o.title}</strong>{o.description && <><br /><small>{o.description}</small></>}</td>
                <td>{o.measure || <small>Not set</small>}</td>
                <td className="pc">{o.weight}%</td>
                {canEdit && <td className="pc">
                  <button type="button" className="ghost" onClick={() => { setFormErr(""); setForm({ id: o.id, title: o.title, description: o.description || "", measure: o.measure || "", weight: String(o.weight) }); }}>Edit</button>{" "}
                  <button type="button" className="danger" onClick={() => onDelete(o)}>Delete</button>
                </td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {canEdit && !form && <p><button type="button" onClick={() => { setFormErr(""); setForm({ ...EMPTY }); }}>Add objective</button></p>}
      {form && (
        <form className="card budget-form" onSubmit={save}>
          <h4>{form.id ? "Edit objective" : "New objective"}</h4>
          <div className="grid2">
            <label>Objective<input value={form.title} onChange={set("title")} required placeholder="e.g. Produce 4 policy briefs" /></label>
            <label>Weight (%)<input type="number" min="1" max="100" step="1" value={form.weight} onChange={set("weight")} required /></label>
            <label>How it will be measured <small>(optional)</small><input value={form.measure} onChange={set("measure")} placeholder="e.g. Briefs published and shared" /></label>
            <label>Details <small>(optional)</small><input value={form.description} onChange={set("description")} /></label>
          </div>
          {formErr && <p className="error" role="alert">{formErr}</p>}
          <p className="row">
            <button type="submit" disabled={busy}>{form.id ? "Save changes" : "Add objective"}</button>
            <button type="button" className="ghost" onClick={() => { setForm(null); setFormErr(""); }}>Cancel</button>
          </p>
        </form>
      )}

      {open && role === "staff" && appraisal.objectives_status === "draft" && (
        <p className="row">
          <button type="button" disabled={busy || total !== 100 || objectives.length === 0} onClick={() => onAct("submit")}>Send to {appraisal.supervisor_name || "your supervisor"} to agree</button>
          {total !== 100 && <small>Weights must add up to 100 first.</small>}
        </p>
      )}
      {open && role === "staff" && appraisal.objectives_status === "submitted" && <p><small>Waiting for {appraisal.supervisor_name || "your supervisor"} to agree your objectives.</small></p>}
      {open && role === "supervisor" && appraisal.objectives_status !== "agreed" && (
        <p className="row">
          <button type="button" disabled={busy || total !== 100} onClick={() => onAct("agree")}>Agree these objectives</button>
          <button type="button" className="ghost" disabled={busy} onClick={() => onAct("send_back")}>Send back with a note</button>
          {appraisal.objectives_status === "draft" && <small>{appraisal.staff_name} has not sent these yet; you can still agree them if you set them together.</small>}
        </p>
      )}
      {role === "supervisor" && appraisal.objectives_status === "agreed" && <p><small>Agreed. You can still revise objectives during the year if the work changes.</small></p>}
    </div>
  );
}
