import { useMemo, useState } from "react";
import { supabase } from "../supabaseClient";
import { explain, changeRow, removeRow, ask } from "../lib/crud";
import { periodEnd } from "../lib/gcal";
import AddToCalendar from "./AddToCalendar.jsx";
import RowActions from "./RowActions.jsx";

// Every milestone of a project in one place, by reporting period. A milestone can belong to an indicator or be general to the project.
const GENERAL = "general";
const blank = (period = 1) => ({ period: String(period), slot: "required", indicator: GENERAL, milestone: "", means_of_verification: "" });

export default function MilestonesTab({ project, projectId, periodMonths = 6, inds, milestones, canEdit, onChanged }) {
  const [form, setForm] = useState(null);   // { id?, period, slot, indicator, milestone, means_of_verification }
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [period, setPeriod] = useState("all");
  const [indicator, setIndicator] = useState("all");
  const [query, setQuery] = useState("");

  const byInd = useMemo(() => Object.fromEntries(inds.map((i) => [i.id, i])), [inds]);
  const periods = [...new Set(milestones.map((m) => m.period))].sort((a, b) => a - b);
  const label = (m) => { const i = byInd[m.indicator_id]; return i ? (i.code ? i.code + " " : "") + i.name : m.indicator_code === "General" ? "General (whole project)" : m.indicator_code; };
  const rows = milestones
    .filter((m) => (period === "all" || m.period === Number(period)) && (indicator === "all" || (indicator === GENERAL ? !m.indicator_id : m.indicator_id === indicator))
      && (!query.trim() || `${m.milestone} ${m.means_of_verification || ""} ${label(m)}`.toLowerCase().includes(query.trim().toLowerCase())))
    .sort((a, b) => a.period - b.period || (a.slot === b.slot ? a.sort - b.sort : a.slot === "required" ? -1 : 1));
  const grouped = rows.reduce((o, m) => ((o[m.period] ||= []).push(m), o), {});
  const withoutMs = inds.filter((i) => !milestones.some((m) => m.indicator_id === i.id));

  const valid = form && Number.isInteger(Number(form.period)) && Number(form.period) >= 1 && form.milestone.trim();
  const startAdd = () => { setForm(blank(periods.length ? Math.max(...periods) + 1 : 1)); setError(""); };
  const startEdit = (m) => { setForm({ id: m.id, period: String(m.period), slot: m.slot, indicator: m.indicator_id || GENERAL, milestone: m.milestone, means_of_verification: m.means_of_verification || "" }); setError(""); };

  async function save() {
    setSaving(true); setError("");
    const ind = form.indicator === GENERAL ? null : byInd[form.indicator];
    const fields = {
      period: Number(form.period), slot: form.slot, sort: Number(form.period),
      milestone: form.milestone.trim(), means_of_verification: form.means_of_verification.trim() || null,
      indicator_id: ind?.id || null, indicator_code: ind ? ind.code || ind.name : "General",
    };
    let err;
    if (form.id) err = await changeRow("milestones", form.id, fields);
    else {
      const { data, error } = await supabase.from("milestones").insert({ project_id: projectId, ...fields }).select("id");
      err = error ? explain(error) : !data?.length ? "The milestone was not saved. You may not have permission." : null;
    }
    setSaving(false);
    if (err) return setError(err);
    setForm(null); onChanged();
  }
  async function remove(m) {
    if (!ask(`Delete this milestone?\n\nP${m.period}: ${m.milestone}`)) return;
    const err = await removeRow("milestones", m.id);
    if (err) return setError(err);
    onChanged();
  }

  const editor = form && (
    <div className="card ms-editor">
      <h3 style={{ marginTop: 0 }}>{form.id ? "Edit milestone" : "Add milestone"}</h3>
      <div className="grid">
        <label>Period<input type="number" min="1" step="1" value={form.period} onChange={(e) => setForm({ ...form, period: e.target.value })} /></label>
        <label>Type
          <select value={form.slot} onChange={(e) => setForm({ ...form, slot: e.target.value })}><option value="required">Required</option><option value="optional">Optional</option></select>
        </label>
        <label className="wide">Belongs to
          <select value={form.indicator} onChange={(e) => setForm({ ...form, indicator: e.target.value })}>
            <option value={GENERAL}>General (the whole project, not one indicator)</option>
            {inds.map((i) => <option key={i.id} value={i.id}>{i.code ? i.code + ": " : ""}{i.name.slice(0, 90)}</option>)}
          </select>
        </label>
        <label className="wide">Milestone <small>What will be true, or done, by the end of this period.</small>
          <textarea rows={2} value={form.milestone} onChange={(e) => setForm({ ...form, milestone: e.target.value })} autoFocus />
        </label>
        <label className="wide">Means of verification <small>The evidence that shows it was met (optional).</small>
          <textarea rows={2} value={form.means_of_verification} onChange={(e) => setForm({ ...form, means_of_verification: e.target.value })} />
        </label>
      </div>
      <div className="row" style={{ marginTop: ".75rem" }}>
        <button onClick={save} disabled={!valid || saving}>{saving ? "Saving…" : form.id ? "Save" : "Add milestone"}</button>
        <button className="ghost" onClick={() => { setForm(null); setError(""); }} disabled={saving}>Cancel</button>
      </div>
    </div>
  );

  return (
    <div>
      <div className="summary-strip">
        <div><strong>{milestones.length}</strong><span>Milestones</span></div>
        <div><strong>{periods.length}</strong><span>Periods covered</span></div>
        <div><strong>{milestones.filter((m) => m.slot === "required").length}</strong><span>Required</span></div>
        <div><strong>{withoutMs.length}</strong><span>Indicators without one</span></div>
        {canEdit && !form && <button onClick={startAdd}>+ Add milestone</button>}
      </div>
      {error && <p className="error">{error}</p>}
      {editor}

      <div className="filters">
        <select aria-label="Period" value={period} onChange={(e) => setPeriod(e.target.value)}>
          <option value="all">All periods</option>
          {periods.map((p) => <option key={p} value={p}>Period {p}</option>)}
        </select>
        <select aria-label="Indicator" value={indicator} onChange={(e) => setIndicator(e.target.value)}>
          <option value="all">All indicators</option>
          <option value={GENERAL}>General only</option>
          {inds.map((i) => <option key={i.id} value={i.id}>{i.code ? i.code + ": " : ""}{i.name.slice(0, 60)}</option>)}
        </select>
        <input type="search" placeholder="Search milestones…" aria-label="Search milestones" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>

      {milestones.length === 0 && !form && <p className="empty">No milestones yet. {canEdit ? "Add one above, or import a donor workbook on the Projects page." : ""}</p>}
      {milestones.length > 0 && rows.length === 0 && <p className="empty">No milestones match.</p>}

      {Object.entries(grouped).map(([p, list]) => (
        <div className="card ms-period" key={p}>
          <h3>Period {p} <small>ends {periodEnd(project?.start_date, Number(p), periodMonths) || "date not set"} · {list.length} milestone{list.length === 1 ? "" : "s"}</small></h3>
          <div className="scroll"><table className="plan-table ms-table">
            <thead><tr><th>Belongs to</th><th>Milestone</th><th>Means of verification</th><th /></tr></thead>
            <tbody>{list.map((m) => (
              <tr key={m.id}>
                <td><small>{label(m)}</small><br /><span className={"tag " + (m.slot === "required" ? "approved" : "")}>{m.slot}</span></td>
                <td>{m.milestone}</td>
                <td>{m.means_of_verification || <small>None set</small>}</td>
                <td>
                  <div className="ms-actions">
                  <AddToCalendar label="Add to Calendar" event={{
                    title: `Milestone P${m.period}: ${m.milestone}`.slice(0, 120),
                    start: periodEnd(project?.start_date, m.period, periodMonths),
                    details: [label(m), m.milestone, m.means_of_verification && `Means of verification: ${m.means_of_verification}`, project?.code && `Project: ${project.code}`].filter(Boolean).join("\n\n"),
                  }} />
                  {canEdit && <RowActions onEdit={form ? undefined : () => startEdit(m)} onDelete={() => remove(m)} />}
                  </div>
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        </div>
      ))}
    </div>
  );
}
