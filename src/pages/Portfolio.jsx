import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";
import { currentValue } from "../lib/indicators";
import { useProject } from "../lib/projectContext.jsx";

const money = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 0 });

// Budgets are in each project's donor currency and are not converted, so a total is shown per currency.
const budgetText = (list) => {
  const by = {};
  list.forEach((p) => { if (p.budget != null) by[p.currency || ""] = (by[p.currency || ""] || 0) + Number(p.budget); });
  return Object.entries(by).map(([cur, n]) => `${cur} ${money(n)}`.trim()).join(" + ");
};

// The projects in the programme chosen in the bar (or the one project chosen), grouped under their programmes with subtotals.
export default function Portfolio() {
  const { projectId, inProgramme, programmes, programme } = useProject();
  const [rows, setRows] = useState(null);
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

  const shown = useMemo(() => (rows || []).filter((p) => (projectId ? p.id === projectId : inProgramme(p))), [rows, projectId, inProgramme]);
  // One group per programme in the board's order, then projects that have none. Without programmes set up, one plain list.
  const groups = useMemo(() => {
    if (programmes.length === 0) return [{ id: "all", name: "", list: shown }];
    const g = programmes.map((x) => ({ id: x.id, name: x.name, list: shown.filter((p) => p.programme_id === x.id) }));
    g.push({ id: "none", name: "No programme", list: shown.filter((p) => !p.programme_id || !programmes.some((x) => x.id === p.programme_id)) });
    return g.filter((x) => x.list.length > 0);
  }, [shown, programmes]);

  if (rows === null) return <p className="loading">Loading portfolio…</p>;
  if (shown.length === 0) return <p className="empty">{rows.length === 0 ? "No projects yet." : "No projects in this selection."}</p>;
  const total = (list, k) => list.reduce((s, p) => s + p[k], 0);
  const totals = (list, label) => (
    <tr className="subtotal">
      <td><strong>{label}</strong></td><td></td>
      <td><strong>{total(list, "hours").toFixed(1)}</strong></td>
      <td><strong>{money(total(list, "travel"))}</strong></td>
      <td><strong>{money(total(list, "expenses"))}</strong></td>
      <td><strong>{budgetText(list)}</strong></td>
    </tr>
  );
  return (
    <>
      {programme && !projectId && <p><small>Showing {programme.name}.</small></p>}
      <table>
        <thead><tr><th>Project</th><th>Indicator achievement</th><th>Staff hours</th><th>Travel (approved)</th><th>Expenses (approved)</th><th>Budget</th></tr></thead>
        {groups.map((g) => (
          <tbody key={g.id}>
            {g.name && <tr><th colSpan={6} style={{ textAlign: "left" }}>{g.name} <small>({g.list.length} project{g.list.length === 1 ? "" : "s"})</small></th></tr>}
            {g.list.map((p) => (
              <tr key={p.id}>
                <td>{p.code}: {p.name}</td>
                <td>{p.achievement == null ? "No data" : p.achievement + "%"}</td>
                <td>{p.hours.toFixed(1)}</td>
                <td>{money(p.travel)}</td>
                <td>{money(p.expenses)}</td>
                <td>{p.budget != null ? `${p.currency || ""} ${money(p.budget)}`.trim() : ""}</td>
              </tr>
            ))}
            {g.name && groups.length > 1 && totals(g.list, `${g.name} subtotal`)}
          </tbody>
        ))}
        <tbody>{totals(shown, "Total")}</tbody>
      </table>
      <p><small>Budget is in each project's donor currency and is not converted. Subtotals show one amount per currency. Achievement is per project and is not averaged across a programme. Programme indicators, which add up matching project indicators, are on the programme's Frameworks page and the Dashboard.</small></p>
    </>
  );
}
