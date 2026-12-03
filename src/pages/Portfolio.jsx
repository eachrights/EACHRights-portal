import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { currentValue } from "../lib/indicators";

const money = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 0 });

export default function Portfolio() {
  const [rows, setRows] = useState([]);
  useEffect(() => {
    (async () => {
      const [p, i, v, t, e, a] = await Promise.all([
        supabase.from("projects").select("*").order("code"),
        supabase.from("indicators").select("*"),
        supabase.from("indicator_values").select("*").eq("status", "approved").order("period"),
        supabase.from("travel_requests").select("project_id, est_cost").eq("status", "approved"),
        supabase.from("expense_claims").select("project_id, amount").eq("status", "approved"),
        supabase.from("attendance").select("project_id, clock_in, clock_out").not("clock_out", "is", null),
      ]);
      const cur = {};
      (i.data || []).forEach((x) => { cur[x.id] = currentValue(x, v.data || []); });
      const sum = (list, key, f) => (list || []).filter((r) => r.project_id === key).reduce((s, r) => s + f(r), 0);
      setRows((p.data || []).map((proj) => {
        // every indicator counts; one with no target or no approved data yet counts as 0%
        const all = (i.data || []).filter((x) => x.project_id === proj.id);
        const pcts = all.map((x) => (x.target && cur[x.id] != null ? Math.min(100, (cur[x.id] / x.target) * 100) : 0));
        const anyScored = all.some((x) => x.target && cur[x.id] != null);
        return {
          ...proj,
          achievement: anyScored ? Math.round(pcts.reduce((s, x) => s + x, 0) / pcts.length) : null,
          hours: sum(a.data, proj.id, (r) => (new Date(r.clock_out) - new Date(r.clock_in)) / 36e5),
          travel: sum(t.data, proj.id, (r) => Number(r.est_cost || 0)),
          expenses: sum(e.data, proj.id, (r) => Number(r.amount || 0)),
        };
      }));
    })();
  }, []);

  if (rows.length === 0) return <p className="empty">No projects yet.</p>;
  const total = (k) => rows.reduce((s, p) => s + p[k], 0);
  return (
    <table>
      <thead><tr><th>Project</th><th>Indicator achievement</th><th>Staff hours</th><th>Travel (approved)</th><th>Expenses (approved)</th></tr></thead>
      <tbody>
        {rows.map((p) => (
          <tr key={p.id}>
            <td>{p.code}: {p.name}</td>
            <td>{p.achievement == null ? "No data" : p.achievement + "%"}</td>
            <td>{p.hours.toFixed(1)}</td>
            <td>{money(p.travel)}</td>
            <td>{money(p.expenses)}</td>
          </tr>
        ))}
        <tr><td><strong>Total</strong></td><td></td><td><strong>{total("hours").toFixed(1)}</strong></td><td><strong>{money(total("travel"))}</strong></td><td><strong>{money(total("expenses"))}</strong></td></tr>
      </tbody>
    </table>
  );
}
