import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { rollup, gridTable, groupKeys, isCross } from "../lib/disaggregation";
import { HBars } from "./Charts";

const pct = (n, total) => (total ? Math.round((n / total) * 100) : 0);

// A grid (for example sex by age group) as a table with row and column totals.
export function GridTable({ config, d, g }) {
  const t = gridTable(config, d, g);
  if (!t) return null;
  return (
    <div className="scroll">
      <table className="breakdown-grid-view">
        <caption>{d.label}</caption>
        <thead><tr><th>{t.corner}</th>{t.cols.map((c) => <th key={c} className="num">{c}</th>)}<th className="num">All</th></tr></thead>
        <tbody>
          {t.rows.map((r) => <tr key={r.label}><th scope="row">{r.label}</th>{r.cells.map((n, i) => <td key={i} className="num">{n}</td>)}<td className="num"><strong>{r.total}</strong></td></tr>)}
        </tbody>
        <tfoot><tr><th scope="row">All</th>{t.colTotals.map((n, i) => <td key={i} className="num"><strong>{n}</strong></td>)}<td className="num"><strong>{t.total}</strong></td></tr></tfoot>
      </table>
    </div>
  );
}

// Every breakdown of one indicator as tables. `roll` comes from rollup(); `ind` carries disagg_config.
export function GroupTables({ ind, roll }) {
  return ind.disagg_config.map((d) => {
    const g = roll.dims[d.key];
    if (!g) return <p key={d.key}><strong>{d.label}</strong> <small>No approved breakdown yet</small></p>;
    if (isCross(d)) return <GridTable key={d.key} config={ind.disagg_config} d={d} g={g} />;
    const total = Object.values(g).reduce((s, x) => s + x, 0);
    return (
      <table key={d.key}>
        <thead><tr><th>{d.label}</th><th>Total</th><th>Share</th></tr></thead>
        <tbody>
          {groupKeys(d, g).map((o) => <tr key={o}><td>{o}</td><td>{g[o]}</td><td>{pct(g[o], total)}%</td></tr>)}
          <tr><td><strong>All</strong></td><td><strong>{total}</strong></td><td></td></tr>
        </tbody>
      </table>
    );
  });
}

// The same figures as bars (share of the total) with the grids underneath, for the dashboard.
export function GroupBars({ ind, roll }) {
  const dims = ind.disagg_config.filter((d) => roll.dims[d.key]);
  if (!dims.length) return <p className="empty">No approved values with a breakdown yet.</p>;
  return (
    <div className="group-bars">
      {dims.filter((d) => !isCross(d)).map((d) => {
        const g = roll.dims[d.key];
        const total = Object.values(g).reduce((s, x) => s + x, 0);
        const rows = groupKeys(d, g).map((o) => ({ label: `${o} · ${g[o]}`, value: pct(g[o], total) }));
        return <div key={d.key}><h4>{d.label} <small>(total {total})</small></h4><HBars rows={rows} label={`${ind.name} by ${d.label}`} /></div>;
      })}
      {dims.filter(isCross).map((d) => <GridTable key={d.key} config={ind.disagg_config} d={d} g={roll.dims[d.key]} />)}
    </div>
  );
}

// Approved results rolled up by group, for indicators that are reported by sex, age, disability, location or your own groups.
export default function BreakdownSummary({ indicators }) {
  const usable = indicators.filter((i) => (i.disagg_config || []).length > 0);
  const [id, setId] = useState("");
  const [values, setValues] = useState([]);
  const ind = usable.find((i) => i.id === id);

  useEffect(() => {
    if (!id) { setValues([]); return; }
    supabase.from("indicator_values").select("*").eq("indicator_id", id).eq("status", "approved").order("period")
      .then(({ data }) => setValues(data || []));
  }, [id]);

  const r = ind ? rollup(ind, values) : null;
  return (
    <div>
      <p><small>Only indicators set up with breakdowns appear here (Manage indicators, Breakdown groups). Totals use approved values only.</small></p>
      <label>Indicator
        <select value={id} onChange={(e) => setId(e.target.value)}>
          <option value="">Select indicator</option>
          {usable.map((i) => <option key={i.id} value={i.id}>{i.projects?.code}: {i.name}</option>)}
        </select>
      </label>
      {usable.length === 0 && <p className="empty">No indicator has breakdown groups yet.</p>}
      {ind && !r.supported && <p className="empty">This indicator counts as an average, so its breakdowns cannot be added up. Change "Counts as" to a running total or latest value to see a roll-up.</p>}
      {ind && r.supported && (
        <>
          <p><small>{r.counted} of {r.total} approved value{r.total === 1 ? "" : "s"} include a breakdown{ind.aggregation === "latest" ? " (showing the latest one that has a breakdown)" : ""}. Values without a breakdown are in the total but not in the groups below.</small></p>
          <GroupTables ind={ind} roll={r} />
        </>
      )}
    </div>
  );
}
