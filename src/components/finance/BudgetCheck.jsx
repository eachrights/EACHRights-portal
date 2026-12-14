import { useEffect, useState } from "react";
import { supabase } from "../../supabaseClient";
import { explain } from "../../lib/crud";
import { summarise } from "../../lib/budgetCheck.js";
import { BUDGET_SECTIONS } from "../../lib/donorImport";

const money = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const lineName = (l) => `${BUDGET_SECTIONS[l.section] || l.section} · ${[l.activity, l.line].filter(Boolean).join(" · ")}`;

// Shown to Finance and the executive director while they review an open requisition: the project's budget, what is already
// approved or cleared, this requisition, and what would be left. Finance can pick the budget line it is charged to.
export default function BudgetCheck({ r, canChoose }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [rate, setRate] = useState("");

  async function load() {
    const { data, error: e } = await supabase.rpc("requisition_budget_check", { p_id: r.id });
    if (e) { setError(/does not exist|schema cache/i.test(e.message) ? "The budget check is not set up yet. Run supabase/schema_v36.sql." : explain(e) || e.message); setD(null); return; }
    setError(""); setD(data); setRate(data?.rate ? String(Number(data.rate)) : "");
  }
  useEffect(() => { setD(null); load(); }, [r.id, r.status]);

  async function choose(id) {
    setBusy(true); setError("");
    const { error: e } = await supabase.rpc("set_requisition_budget_line", { p_id: r.id, p_line: id || null });
    setBusy(false);
    if (e) return setError(explain(e) || e.message);
    load();
  }

  async function saveRate() {
    setBusy(true); setError("");
    const { error: e } = await supabase.rpc("set_requisition_rate", { p_id: r.id, p_rate: Number(rate) });
    setBusy(false);
    if (e) return setError(/does not exist|schema cache/i.test(e.message) ? "Currency on requisitions is not set up yet. Run supabase/schema_v37.sql." : explain(e) || e.message);
    load();
  }

  if (error) return <p className="req-note bad"><strong>Budget check:</strong> {error}</p>;
  if (!d) return <p className="req-note">Checking the budget…</p>;
  if (!d.has_project) return <p className="req-note"><strong>Budget check:</strong> this requisition is not linked to a project, so there is no budget to check it against.</p>;
  if (!d.has_budget) return <p className="req-note"><strong>Budget check:</strong> no budget has been imported for {d.project_code}, so there is nothing to check this against.</p>;

  const s = summarise(d);
  const cur = d.currency || "";
  const row = (label, v, strong) => <tr key={label}><td>{strong ? <strong>{label}</strong> : label}</td><td className="num">{strong ? <strong>{money(v)}</strong> : money(v)}</td></tr>;
  return (
    <div className="req-note" style={{ marginTop: ".8rem" }}>
      {(() => {
        const over = s.project.over || (s.line && s.line.over);
        return (
          <div className={"fin-verdict " + (over ? "bad" : "ok")}>
            <b>{over ? "Over budget" : "Within budget"}</b>
            <span>{over
              ? `${s.project.over ? `Over the ${d.project_code} budget by ${money(s.project.overBy)} ${cur}. ` : ""}${s.line && s.line.over ? `Over the chosen budget line by ${money(s.line.overBy)} ${cur}.` : ""}`
              : `${money(s.project.after)} ${cur} would be left in ${d.project_code} after this requisition.`}</span>
          </div>
        );
      })()}
      <small>Amounts in {cur}</small>
      {d.rate_missing && <p className="error" style={{ margin: ".4rem 0" }}>This requisition is in {d.original_currency} but has no exchange rate, so it is counted below as if it were {cur}. {canChoose ? "Enter the rate here before clearing it." : "Ask Finance to enter the rate."}</p>}
      {d.original_currency && d.original_currency.toUpperCase() !== String(cur).toUpperCase() && (
        <div style={{ margin: ".4rem 0" }}>
          <small style={{ display: "block" }}>Entered as {d.original_currency} {money(d.original_total)}{d.rate ? `, counted at 1 ${d.original_currency} = ${Number(d.rate)} ${cur}` : ""}.</small>
          {canChoose && (
            <div className="row" style={{ alignItems: "end", gap: ".5rem", marginTop: ".3rem" }}>
              <label>Exchange rate (1 {d.original_currency} = {cur})
                <input type="number" min="0" step="any" value={rate} disabled={busy} onChange={(e) => setRate(e.target.value)} />
              </label>
              <button type="button" className="ghost" disabled={busy || !(Number(rate) > 0) || Number(rate) === Number(d.rate)} onClick={saveRate}>Save rate</button>
            </div>
          )}
        </div>
      )}
      <table className="req-lines" style={{ marginTop: ".4rem" }}>
        <tbody>
          {row("Project budget (all periods)", s.project.budget)}
          {row("Already approved (travel and expenses)", s.project.spent)}
          {row("Cleared by Finance, waiting for the executive director", s.project.cleared)}
          {row("This requisition", s.project.request)}
          {row("Left after this requisition", s.project.after, true)}
        </tbody>
      </table>
      {d.waiting_n > 0 && <small style={{ display: "block" }}>{d.waiting_n} other {d.waiting_n === 1 ? "requisition is" : "requisitions are"} still waiting for Finance for this project ({money(d.waiting_total)} {cur}). They are not counted above.</small>}

      <label style={{ marginTop: ".7rem" }}>Charge to budget line
        {canChoose ? (
          <select value={d.line_id || ""} disabled={busy} onChange={(e) => choose(e.target.value)}>
            <option value="">Not chosen</option>
            {d.lines.map((l) => <option key={l.id} value={l.id}>{lineName(l)}</option>)}
          </select>
        ) : <span>{s.line ? lineName(s.line) : "Not chosen"}</span>}
      </label>
      {s.line && (<>
        <table className="req-lines" style={{ marginTop: ".4rem" }}>
          <tbody>
            {row("Budget line (all periods)", s.line.budget)}
            {row("Approved and charged to this line", s.line.approved)}
            {row("Cleared and charged to this line, waiting for the executive director", s.line.cleared)}
            {row("This requisition", s.line.request)}
            {row("Left on this line after this requisition", s.line.after, true)}
          </tbody>
        </table>
      </>)}
      {!s.line && canChoose && <small style={{ display: "block", marginTop: ".3rem" }}>Choose a budget line to see how much is left on it. Nothing stops you clearing without one.</small>}
      <details style={{ marginTop: ".5rem" }}>
        <summary><small>How this is counted</small></summary>
        <small style={{ display: "block" }}>Every requisition is counted in {cur}, the project's currency, using the exchange rate on it; requisitions made before currencies were added have none and are counted as {cur}. The line figures count only approved requisitions that were charged to the line, so earlier spending that was never tied to a line shows in the project figures only.</small>
      </details>
    </div>
  );
}
