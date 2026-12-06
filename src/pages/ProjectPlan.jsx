import { Fragment, useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { ask, explain, removeRow, changeRow } from "../lib/crud";
import { SECTION_LABELS, BUDGET_SECTIONS } from "../lib/donorImport";

const fmt = (n) => (n ? Number(n).toLocaleString("en-GB", { maximumFractionDigits: 0 }) : "–");
const sum = (a) => (a || []).reduce((s, x) => s + Number(x), 0);
const money = (n) => Number(n || 0).toLocaleString("en-GB", { maximumFractionDigits: 2 });
const EMPTY_LINE = { id: null, section: "project_activities", activity: "", line: "", organisation: "", country: "", notes: "", amounts: [] };

export default function ProjectPlan({ project, canSeeCosts, canEdit, version, onChanged }) {
  const [tab, setTab] = useState("workplan");
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const [reload, setReload] = useState(0);
  const [form, setForm] = useState(null);      // the budget line being added or edited
  const [formErr, setFormErr] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      const [w, b, m, dn, di] = await Promise.all([
        supabase.from("workplan_items").select("*").eq("project_id", project.id).order("sort"),
        supabase.from("budget_lines").select("*").eq("project_id", project.id).order("sort"),
        supabase.from("milestones").select("*").eq("project_id", project.id).order("sort"),
        project.donor_id ? supabase.from("donors").select("*").eq("id", project.donor_id).maybeSingle() : { data: null },
        project.donor_id ? supabase.from("donor_indicators").select("code, is_core").eq("donor_id", project.donor_id) : { data: [] },
      ]);
      if (live) setD({ w: w.data || [], b: b.data || [], m: m.data || [], donor: dn.data, core: new Set((di.data || []).filter((x) => x.is_core).map((x) => x.code)) });
    })();
    return () => { live = false; };
  }, [project.id, project.donor_id, version, reload]);

  const lineCount = d ? Math.max(0, ...d.b.map((x) => x.amounts.length)) : 0;

  function startLine(row) {
    setFormErr("");
    const width = Math.max(lineCount, row ? row.amounts.length : 0, 1);
    const amounts = Array.from({ length: width }, (_, i) => (row && row.amounts[i] != null && Number(row.amounts[i]) !== 0 ? String(row.amounts[i]) : ""));
    setForm(row
      ? { id: row.id, section: row.section, activity: row.activity || "", line: row.line || "", organisation: row.organisation || "", country: row.country || "", notes: row.notes || "", amounts }
      : { ...EMPTY_LINE, amounts });
  }
  const setField = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setAmount = (i, v) => setForm((f) => ({ ...f, amounts: f.amounts.map((a, j) => (j === i ? v : a)) }));

  async function saveLine(e) {
    e.preventDefault();
    setFormErr("");
    if (!form.line.trim()) return setFormErr("Give the budget line a name.");
    const amounts = form.amounts.map((v) => { const t = String(v).replace(/,/g, "").trim(); return t === "" ? 0 : Number(t); });
    if (amounts.some((a) => !Number.isFinite(a) || a < 0)) return setFormErr("Amounts must be numbers of zero or more.");
    const payload = {
      section: form.section, activity: form.activity.trim() || null, line: form.line.trim(),
      organisation: form.organisation.trim() || null, country: form.country.trim() || null, notes: form.notes.trim() || null,
      amounts: amounts.map((a) => Math.round(a * 100) / 100),
    };
    setSaving(true);
    let msg = null;
    if (form.id) {
      msg = await changeRow("budget_lines", form.id, payload);
    } else {
      const sort = Math.max(-1, ...d.b.map((x) => x.sort || 0)) + 1;
      const { error } = await supabase.from("budget_lines").insert({ ...payload, project_id: project.id, sort });
      msg = explain(error);
    }
    setSaving(false);
    if (msg) return setFormErr(msg);
    setForm(null);
    setReload((r) => r + 1);
    onChanged && onChanged();
  }

  async function deleteLine(row) {
    if (!ask(`Delete the budget line "${row.line}" (${money(sum(row.amounts))} ${project.currency || ""})?\n\nRequisitions already charged to it stay, but are no longer linked to this line.`)) return;
    setErr("");
    const msg = await removeRow("budget_lines", row.id);
    if (msg) return setErr(msg);
    setReload((r) => r + 1);
    onChanged && onChanged();
  }

  async function clearPlan() {
    if (!ask(`Remove the imported workplan, budget lines and milestones from ${project.code}?\n\nIndicators and indicator values are kept. You can import the workbook again later.`)) return;
    setErr("");
    for (const t of ["milestones", "workplan_items", "budget_lines"]) {
      const { error } = await supabase.from(t).delete().eq("project_id", project.id);
      if (error) return setErr(error.message);
    }
    onChanged && onChanged();
  }

  if (!d) return <p className="loading">Loading plan…</p>;
  const canEditBudget = !!canEdit && !!canSeeCosts;
  const hasBudget = canSeeCosts && (d.b.length > 0 || canEditBudget);
  if (!d.w.length && !d.b.length && !d.m.length && !canEditBudget) return null;

  const months = d.donor?.period_months || 6;
  const n = Math.max(0, ...d.w.map((x) => Math.max(0, ...x.periods, ...x.reallocated)), ...d.b.map((x) => x.amounts.length), ...d.m.map((x) => x.period), form ? form.amounts.length : 0);
  const periods = Array.from({ length: n }, (_, i) => i + 1);
  const head = (p) => <th key={p} className="pc" title={`Months ${(p - 1) * months + 1} to ${p * months}`}>P{p}</th>;
  const tabs = [["workplan", `Workplan (${d.w.length})`], ...(hasBudget ? [["budget", `Budget (${d.b.length})`]] : []), ["milestones", `Milestones (${d.m.length})`]];

  const groups = [];
  d.w.forEach((x) => {
    const key = x.section + "|" + (x.activity || "");
    let g = groups.find((y) => y.key === key);
    if (!g) groups.push((g = { key, title: x.activity || SECTION_LABELS[x.section], items: [] }));
    g.items.push(x);
  });
  const indicators = [...new Set(d.m.map((x) => x.indicator_code))];

  return (
    <div className="plan">
      <h3>Project plan{d.donor ? <small> · {d.donor.name} format, {months}-month reporting periods</small> : null}</h3>
      {canEdit && (d.w.length > 0 || d.b.length > 0 || d.m.length > 0) && <p className="row"><button className="danger" onClick={clearPlan}>Remove imported plan</button><small>Re-import a workbook to replace it instead.</small></p>}
      {!d.w.length && !d.b.length && !d.m.length && <p><small>No plan yet. Import a donor workbook from the Projects page, or add budget lines on the Budget tab.</small></p>}
      {err && <p className="error">{err}</p>}
      <div className="tabs">{tabs.map(([k, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</div>

      {tab === "workplan" && (
        <div className="scroll">
          <table className="plan-table">
            <thead><tr><th>Ref</th><th>Sub-activity</th><th>Responsible</th>{periods.map(head)}<th>Risks</th></tr></thead>
            <tbody>
              {groups.map((g) => (
                <Fragment key={g.key}>
                  <tr className="grp"><td colSpan={4 + periods.length}>{g.title}</td></tr>
                  {g.items.map((x) => (
                    <tr key={x.id}>
                      <td>{x.ref}</td><td>{x.description}</td>
                      <td><small>{[x.person, x.organisation].filter(Boolean).join(", ")}</small></td>
                      {periods.map((p) => <td key={p} className={"pc" + (x.periods.includes(p) ? " on" : x.reallocated.includes(p) ? " re" : "")}>{x.periods.includes(p) ? "✓" : x.reallocated.includes(p) ? "R" : ""}</td>)}
                      <td>{(x.risk || x.mitigation) && <details><summary>View</summary><small><strong>Risk:</strong> {x.risk}<br /><strong>Mitigation:</strong> {x.mitigation}</small></details>}</td>
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
          <p><small>✓ planned in that period · R reallocated</small></p>
        </div>
      )}

      {tab === "budget" && hasBudget && (
        <div className="scroll">
          {canEditBudget && !form && (
            <p className="row">
              <button onClick={() => startLine(null)}>Add budget line</button>
              <small>Re-importing a donor workbook replaces all budget lines, including ones added here.</small>
            </p>
          )}
          {form && (
            <form className="card budget-form" onSubmit={saveLine}>
              <h4>{form.id ? "Edit budget line" : "New budget line"}</h4>
              <div className="grid2">
                <label>Section
                  <select value={form.section} onChange={(e) => setField("section", e.target.value)}>
                    {Object.entries(BUDGET_SECTIONS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                  </select>
                </label>
                <label>Budget line
                  <input value={form.line} onChange={(e) => setField("line", e.target.value)} placeholder="e.g. Programme officer salary" required />
                </label>
                <label>Activity <small>(optional)</small>
                  <input value={form.activity} onChange={(e) => setField("activity", e.target.value)} />
                </label>
                <label>Organisation <small>(optional)</small>
                  <input value={form.organisation} onChange={(e) => setField("organisation", e.target.value)} />
                </label>
                <label>Country <small>(optional)</small>
                  <input value={form.country} onChange={(e) => setField("country", e.target.value)} />
                </label>
                <label>Notes <small>(optional)</small>
                  <input value={form.notes} onChange={(e) => setField("notes", e.target.value)} />
                </label>
              </div>
              <p><strong>Amount per period{project.currency ? ` (${project.currency})` : ""}</strong></p>
              <div className="period-inputs">
                {form.amounts.map((a, i) => (
                  <label key={i} title={`Months ${i * months + 1} to ${(i + 1) * months}`}>P{i + 1}
                    <input type="number" min="0" step="0.01" inputMode="decimal" value={a} onChange={(e) => setAmount(i, e.target.value)} />
                  </label>
                ))}
              </div>
              <p className="row">
                <button type="button" className="ghost" onClick={() => setForm((f) => ({ ...f, amounts: [...f.amounts, ""] }))}>Add a period</button>
                {form.amounts.length > 1 && <button type="button" className="ghost" onClick={() => setForm((f) => ({ ...f, amounts: f.amounts.slice(0, -1) }))}>Remove last period</button>}
                <small>Line total: <strong>{money(sum(form.amounts.map((v) => Number(String(v).replace(/,/g, "")) || 0)))}</strong></small>
              </p>
              {formErr && <p className="error" role="alert">{formErr}</p>}
              <p className="row">
                <button type="submit" disabled={saving}>{saving ? "Saving…" : form.id ? "Save changes" : "Add line"}</button>
                <button type="button" className="ghost" onClick={() => { setForm(null); setFormErr(""); }} disabled={saving}>Cancel</button>
              </p>
            </form>
          )}

          {d.b.length === 0 ? <p><small>No budget lines yet.</small></p> : (
            <>
              <table className="plan-table">
                <thead><tr><th>Section</th>{periods.map(head)}<th className="pc">Total</th></tr></thead>
                <tbody>
                  {Object.entries(BUDGET_SECTIONS).map(([k, label]) => {
                    const rows = d.b.filter((x) => x.section === k);
                    if (!rows.length) return null;
                    return (
                      <tr key={k}><td>{label}</td>{periods.map((p) => <td key={p} className="pc">{fmt(sum(rows.map((r) => r.amounts[p - 1] || 0)))}</td>)}<td className="pc"><strong>{fmt(sum(rows.map((r) => sum(r.amounts))))}</strong></td></tr>
                    );
                  })}
                  <tr className="grp"><td>Total ({project.currency})</td>{periods.map((p) => <td key={p} className="pc">{fmt(sum(d.b.map((r) => r.amounts[p - 1] || 0)))}</td>)}<td className="pc">{fmt(sum(d.b.map((r) => sum(r.amounts))))}</td></tr>
                </tbody>
              </table>
              <details style={{ marginTop: ".75rem" }} open={canEditBudget}>
                <summary>All {d.b.length} budget lines</summary>
                <table className="plan-table">
                  <thead><tr><th>Line</th>{periods.map(head)}<th className="pc">Total</th>{canEditBudget && <th />}</tr></thead>
                  <tbody>
                    {d.b.map((r) => (
                      <tr key={r.id} title={r.notes || ""}>
                        <td>{r.line}<br /><small>{BUDGET_SECTIONS[r.section]}</small></td>
                        {periods.map((p) => <td key={p} className="pc">{fmt(r.amounts[p - 1])}</td>)}
                        <td className="pc">{fmt(sum(r.amounts))}</td>
                        {canEditBudget && (
                          <td className="pc">
                            <button type="button" className="ghost" onClick={() => { startLine(r); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Edit</button>{" "}
                            <button type="button" className="danger" onClick={() => deleteLine(r)}>Delete</button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            </>
          )}
        </div>
      )}

      {tab === "milestones" && (
        <div className="scroll">
          {indicators.length === 0 && <p><small>No milestones yet.</small></p>}
          {indicators.map((code) => {
            const rows = d.m.filter((x) => x.indicator_code === code);
            return (
              <div key={code} className="ind-block">
                <h4><span className="tag">{code}</span> {d.core.has(code) && <span className="tag approved">Core</span>}</h4>
                <table className="plan-table">
                  <thead><tr><th className="pc">Period</th><th>Milestone</th><th>Means of verification</th></tr></thead>
                  <tbody>
                    {rows.sort((a, b) => a.period - b.period || (a.slot === "required" ? -1 : 1)).map((x) => (
                      <tr key={x.id}><td className="pc">P{x.period}<br /><small>{x.slot}</small></td><td>{x.milestone}</td><td>{x.means_of_verification}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
