import { Fragment, useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { ask } from "../lib/crud";
import { SECTION_LABELS, BUDGET_SECTIONS } from "../lib/donorImport";

const fmt = (n) => (n ? Number(n).toLocaleString("en-GB", { maximumFractionDigits: 0 }) : "–");
const sum = (a) => (a || []).reduce((s, x) => s + Number(x), 0);

export default function ProjectPlan({ project, canSeeCosts, canEdit, version, onChanged }) {
  const [tab, setTab] = useState("workplan");
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");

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
  }, [project.id, project.donor_id, version]);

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
  const hasBudget = canSeeCosts && d.b.length > 0;
  if (!d.w.length && !d.b.length && !d.m.length) return null;

  const months = d.donor?.period_months || 6;
  const n = Math.max(0, ...d.w.map((x) => Math.max(0, ...x.periods, ...x.reallocated)), ...d.b.map((x) => x.amounts.length), ...d.m.map((x) => x.period));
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
      {canEdit && <p className="row"><button className="danger" onClick={clearPlan}>Remove imported plan</button><small>Re-import a workbook to replace it instead.</small></p>}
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
          <details style={{ marginTop: ".75rem" }}>
            <summary>All {d.b.length} budget lines</summary>
            <table className="plan-table">
              <thead><tr><th>Line</th>{periods.map(head)}<th className="pc">Total</th></tr></thead>
              <tbody>
                {d.b.map((r) => (
                  <tr key={r.id} title={r.notes || ""}><td>{r.line}<br /><small>{BUDGET_SECTIONS[r.section]}</small></td>{periods.map((p) => <td key={p} className="pc">{fmt(r.amounts[p - 1])}</td>)}<td className="pc">{fmt(sum(r.amounts))}</td></tr>
                ))}
              </tbody>
            </table>
          </details>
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
