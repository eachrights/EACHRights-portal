import { useState } from "react";
import { supabase } from "../supabaseClient";
import { explain, changeRow } from "../lib/crud";
import { periodEnd } from "../lib/gcal";
import AddToCalendar from "./AddToCalendar.jsx";

// Milestones for one indicator: what should be true by the end of each reporting period.
// Shown under the indicator in the results details panel. Anyone can read; roles that can edit frameworks can add and edit.
const SLOT_LABEL = { required: "Required", optional: "Optional" };
const byOrder = (a, b) => a.period - b.period || (a.slot === b.slot ? a.sort - b.sort : a.slot === "required" ? -1 : 1);

function MilestoneForm({ value, onChange, onSave, onCancel, saving, isNew }) {
  const period = Number(value.period);
  const valid = Number.isInteger(period) && period >= 1 && value.milestone.trim();
  return (
    <div className="ms-form">
      <div className="row" style={{ alignItems: "end" }}>
        <label>Period
          <input className="code" type="number" min="1" step="1" value={value.period} onChange={(e) => onChange({ ...value, period: e.target.value })} />
        </label>
        <label>Type
          <select value={value.slot} onChange={(e) => onChange({ ...value, slot: e.target.value })}>
            {Object.entries(SLOT_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
      </div>
      <label>Milestone<small>What will be true, or done, by the end of this period.</small>
        <textarea rows={2} value={value.milestone} onChange={(e) => onChange({ ...value, milestone: e.target.value })} autoFocus />
      </label>
      <label>Means of verification<small>The evidence that shows it was met (optional).</small>
        <textarea rows={2} value={value.means_of_verification} onChange={(e) => onChange({ ...value, means_of_verification: e.target.value })} />
      </label>
      <div className="row">
        <button onClick={onSave} disabled={!valid || saving}>{isNew ? "Add milestone" : "Save"}</button>
        <button className="ghost" onClick={onCancel} disabled={saving}>Cancel</button>
      </div>
    </div>
  );
}

export default function IndicatorMilestones({ indicator, project, periodMonths = 6, projectId, milestones, canEdit, onChanged }) {
  const [form, setForm] = useState(null);   // { id?, period, slot, milestone, means_of_verification }
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const rows = [...milestones].sort(byOrder);

  function startAdd() {
    const nextPeriod = rows.length ? Math.max(...rows.map((x) => x.period)) + 1 : 1;
    setForm({ period: String(nextPeriod), slot: "required", milestone: "", means_of_verification: "" });
    setError("");
  }
  function startEdit(m) {
    setForm({ id: m.id, period: String(m.period), slot: m.slot, milestone: m.milestone, means_of_verification: m.means_of_verification || "" });
    setError("");
  }
  // when the period changes on a new milestone, suggest "optional" if that period already has a required one
  function changeForm(next) {
    if (!next.id && next.period !== form.period) {
      const has = rows.some((x) => x.period === Number(next.period) && x.slot === "required");
      next = { ...next, slot: has ? "optional" : "required" };
    }
    setForm(next);
  }

  async function save() {
    setError(""); setSaving(true);
    const fields = {
      period: Number(form.period),
      slot: form.slot,
      milestone: form.milestone.trim(),
      means_of_verification: form.means_of_verification.trim() || null,
    };
    let err;
    if (form.id) {
      err = await changeRow("milestones", form.id, { ...fields, sort: fields.period });
    } else {
      const { data, error } = await supabase.from("milestones").insert({
        project_id: projectId, indicator_id: indicator.id,
        indicator_code: indicator.code || indicator.name, sort: fields.period, ...fields,
      }).select("id");
      err = error ? explain(error) : !data?.length ? "The milestone was not saved. You may not have permission." : null;
    }
    setSaving(false);
    if (err) return setError(err);
    setForm(null); onChanged();
  }

  return (
    <div className="ms-block">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <strong className="ms-title">Milestones <small>({rows.length})</small></strong>
        {canEdit && !form && <button className="ghost" onClick={startAdd}>+ Add milestone</button>}
      </div>
      {error && <p className="error">{error}</p>}
      {rows.length === 0 && !form && <p className="empty" style={{ padding: 0 }}><small>No milestones set for this indicator yet.</small></p>}
      {(rows.length > 0 || form) && (
        <div className="scroll">
          <table className="plan-table ms-table">
            <thead><tr><th className="pc">Period</th><th>Milestone</th><th>Means of verification</th><th /></tr></thead>
            <tbody>
              {rows.map((m) => form?.id === m.id ? (
                <tr key={m.id}><td colSpan={4}><MilestoneForm value={form} onChange={changeForm} onSave={save} onCancel={() => { setForm(null); setError(""); }} saving={saving} /></td></tr>
              ) : (
                <tr key={m.id}>
                  <td className="pc">P{m.period}<br /><small>{m.slot}</small></td>
                  <td>{m.milestone}</td>
                  <td>{m.means_of_verification}</td>
                  <td>
                    <AddToCalendar label="Add to Calendar" event={{
                      title: `Milestone P${m.period}: ${m.milestone}`.slice(0, 120),
                      start: periodEnd(project?.start_date, m.period, periodMonths),
                      details: [`${indicator.code ? indicator.code + " " : ""}${indicator.name}`, m.milestone, m.means_of_verification && `Means of verification: ${m.means_of_verification}`, project?.code && `Project: ${project.code}`].filter(Boolean).join("\n\n"),
                    }} />
                    {canEdit && <> <button className="ghost" disabled={!!form} onClick={() => startEdit(m)}>Edit</button></>}
                  </td>
                </tr>
              ))}
              {form && !form.id && (
                <tr><td colSpan={4}><MilestoneForm isNew value={form} onChange={changeForm} onSave={save} onCancel={() => { setForm(null); setError(""); }} saving={saving} /></td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
