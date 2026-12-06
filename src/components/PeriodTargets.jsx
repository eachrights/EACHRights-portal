import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";
import { explain } from "../lib/crud";
import { listPeriods, fmtDay } from "../lib/periods.js";

// Targets per reporting period. The life-of-project target is set on the indicator itself; these are the numbers the
// indicator should reach in period 1, period 2 and so on. The donor progress report compares what was achieved in the
// period with the period's target, and what was achieved to date with the life-of-project target.
//   Running-total indicators: the amount to achieve during that period.
//   Latest-value indicators: the level to have reached by the end of that period.
//   Average indicators: the average to have in that period.
export default function PeriodTargets({ project, periodMonths = 6, inds, canEdit }) {
  const periods = useMemo(() => listPeriods(project, periodMonths), [project, periodMonths]);
  const [cells, setCells] = useState({});     // "indicatorId:period" -> text typed
  const [saved, setSaved] = useState({});     // what is stored now, same keys
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  async function load() {
    if (!inds.length) return;
    const { data, error } = await supabase.from("indicator_period_targets").select("indicator_id, period, target, indicators!inner(project_id)").eq("indicators.project_id", project.id);
    if (error) return setMsg({ type: "error", text: /does not exist|schema cache/i.test(error.message) ? "Period targets are not set up in the database yet. Run supabase/schema_v32.sql once." : error.message });
    const m = {};
    (data || []).forEach((r) => { m[`${r.indicator_id}:${r.period}`] = String(Number(r.target)); });
    setSaved(m); setCells(m);
  }
  useEffect(() => { setMsg(null); load(); }, [project?.id, inds.length]);

  const changed = Object.keys({ ...saved, ...cells }).filter((k) => (cells[k] ?? "") !== (saved[k] ?? ""));
  const sumOf = (i) => periods.reduce((s, p) => s + Number(cells[`${i.id}:${p.n}`] || 0), 0);

  async function save() {
    setBusy(true); setMsg(null);
    const upserts = [], removes = [];
    for (const k of changed) {
      const [indicator_id, period] = k.split(":");
      const v = (cells[k] ?? "").trim();
      if (v === "") removes.push({ indicator_id, period: Number(period) });
      else if (Number.isNaN(Number(v))) { setBusy(false); return setMsg({ type: "error", text: `"${v}" is not a number.` }); }
      else upserts.push({ indicator_id, period: Number(period), target: Number(v) });
    }
    if (upserts.length) {
      const { error } = await supabase.from("indicator_period_targets").upsert(upserts, { onConflict: "indicator_id,period" });
      if (error) { setBusy(false); return setMsg({ type: "error", text: explain(error) }); }
    }
    for (const r of removes) {
      const { error } = await supabase.from("indicator_period_targets").delete().eq("indicator_id", r.indicator_id).eq("period", r.period);
      if (error) { setBusy(false); return setMsg({ type: "error", text: explain(error) }); }
    }
    setBusy(false); setMsg({ type: "ok", text: "Period targets saved." }); load();
  }

  if (!project?.start_date) return <p className="empty">Set a start date on the project first. Periods are counted from it.</p>;
  if (!inds.length) return <p className="empty">This project has no indicators yet.</p>;
  return (
    <div>
      <p><small>The number each indicator should reach in each reporting period. The life-of-project target is on the indicator itself; the last column shows how the period targets add up against it (for running-total indicators the two should usually match). Leave a box empty if the indicator has no target in that period.</small></p>
      {msg && <p className={msg.type === "ok" ? "notice" : "error"}>{msg.text}</p>}
      <div className="scroll">
        <table className="period-targets">
          <thead>
            <tr><th>Indicator</th>{periods.map((p) => <th key={p.n} className="num" title={`${fmtDay(p.start)} to ${fmtDay(p.end)}`}>P{p.n}<small>{fmtDay(p.end)}</small></th>)}<th className="num">Sum of periods</th><th className="num">Life of project</th></tr>
          </thead>
          <tbody>
            {inds.map((i) => (
              <tr key={i.id}>
                <td><strong>{i.code ? `${i.code} ` : ""}{i.name}</strong>{i.unit && <small> ({i.unit})</small>}<br /><small>{i.aggregation === "latest" ? "latest value" : i.aggregation === "average" ? "average" : "running total"}</small></td>
                {periods.map((p) => (
                  <td key={p.n} className="num">
                    <input type="number" step="any" disabled={!canEdit} value={cells[`${i.id}:${p.n}`] ?? ""} onChange={(e) => setCells({ ...cells, [`${i.id}:${p.n}`]: e.target.value })} aria-label={`${i.name}, period ${p.n}`} />
                  </td>
                ))}
                <td className="num">{i.aggregation === "sum" || !i.aggregation ? sumOf(i).toLocaleString() : ""}</td>
                <td className="num">{i.target ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canEdit && <div className="row"><button onClick={save} disabled={busy || changed.length === 0}>{busy ? "Saving…" : `Save period targets${changed.length ? ` (${changed.length} changed)` : ""}`}</button></div>}
    </div>
  );
}
