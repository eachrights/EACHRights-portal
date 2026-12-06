import { useEffect, useMemo, useState } from "react";
import { useProject } from "../lib/projectContext.jsx";
import { supabase } from "../supabaseClient";
import { explain } from "../lib/crud";
import { statusLabel, Pipeline, reqMoney, reqProjectTotal } from "../lib/requisitionStatus.jsx";
import BudgetCheck from "../components/finance/BudgetCheck.jsx";

const KINDS = { transport: "Transport", accommodation: "Accommodation", per_diem: "Per diem", meals: "Meals", supplies: "Supplies", other: "Other" };
const money = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const fmt = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");

// Finance section: requisitions come here first, then go on to the executive director.
// `role` is "finance" (clears requisitions) or "executive_director" (gives final approval).
export default function Finance({ profile, role }) {
  const { projectId, setProjectId } = useProject();
  const isFinance = role === "finance";
  const isED = role === "executive_director";
  const [rows, setRows] = useState([]);
  const [tab, setTab] = useState(isED ? "ed" : "finance");
  const [open, setOpen] = useState(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  async function load() {
    const { data, error: e } = await supabase.from("requisitions")
      .select("*, requisition_lines(*), profiles!requisitions_user_id_fkey(full_name), projects(code, name, currency)")
      .order("created_at", { ascending: false });
    if (e) setError(e.message);
    setRows((data || []).filter((r) => !projectId || r.project_id === projectId));
    setLoading(false);
  }
  useEffect(() => { load(); }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  const groups = useMemo(() => ({
    finance: rows.filter((r) => r.status === "pending"),
    ed: rows.filter((r) => r.status === "finance_approved"),
    done: rows.filter((r) => r.status === "approved" || r.status === "rejected"),
  }), [rows]);
  const sum = (list) => list.reduce((s, r) => s + reqProjectTotal(r), 0);

  async function decide(r, action) {
    setError(""); setMsg("");
    if (action === "reject" && !note.trim()) return setError("Give a reason for rejecting, so the requester knows what to fix.");
    setBusy(true);
    const { error: e } = await supabase.rpc("decide_requisition", { p_id: r.id, p_action: action, p_note: note.trim() || null });
    setBusy(false);
    if (e) return setError(explain(e) || e.message);
    setMsg(action === "finance_approve" ? "Cleared and sent to the executive director." : action === "approve" ? "Requisition approved." : "Requisition rejected.");
    setNote(""); setOpen(null); load();
  }

  const list = groups[tab];
  const canAct = (r) => r.user_id !== profile.id && ((isFinance && r.status === "pending") || (isED && r.status === "finance_approved"));
  const TABS = [["finance", "Awaiting finance"], ["ed", "Awaiting executive director"], ["done", "Decided"]];

  return (
    <section>
      <h1>Finance</h1>
      <p className="data-sub">Every requisition is checked by Finance first, then sent to the executive director for final approval. Approved requisitions count towards project spending.</p>

      <div className="fin-tiles">
        <div className="fin-tile"><span>Awaiting finance</span><strong>{groups.finance.length}</strong><small>{money(sum(groups.finance))} requested</small></div>
        <div className="fin-tile"><span>Awaiting executive director</span><strong>{groups.ed.length}</strong><small>{money(sum(groups.ed))} cleared by finance</small></div>
        <div className="fin-tile"><span>Approved</span><strong>{groups.done.filter((r) => r.status === "approved").length}</strong><small>{money(sum(groups.done.filter((r) => r.status === "approved")))} in total</small></div>
      </div>

      {error && <p className="error">{error}</p>}
      {msg && <p className="notice">{msg}</p>}

      <div className="row fin-tabs" role="tablist">
        {TABS.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "" : "ghost"} onClick={() => { setTab(id); setOpen(null); setNote(""); }}>
            {label} ({groups[id].length})
          </button>
        ))}
      </div>

      <div className="scroll">
        <table>
          <thead><tr><th>Staff</th><th>Requested</th><th>For</th><th>Project</th><th className="num">Total</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {loading && <tr><td colSpan="7" className="empty">Loading…</td></tr>}
            {!loading && list.length === 0 && <tr><td colSpan="7" className="empty">{tab === "finance" ? "Nothing is waiting for finance." : tab === "ed" ? "Nothing is waiting for the executive director." : "No decided requisitions yet."}</td></tr>}
            {list.map((r) => {
              const isOpen = open === r.id;
              const actionable = canAct(r);
              return [
                <tr key={r.id}>
                  <td>{r.profiles?.full_name}</td>
                  <td className="nowrap">{fmt(r.created_at)}</td>
                  <td>
                    <button className="linklike" onClick={() => { setOpen(isOpen ? null : r.id); setNote(""); }} aria-expanded={isOpen}>{isOpen ? "▾" : "▸"} {r.purpose}</button>
                    {r.destination && <small style={{ display: "block" }}>{r.destination}, {fmt(r.depart_date)} to {fmt(r.return_date)}</small>}
                  </td>
                  <td>{r.projects?.code}</td>
                  <td className="num">{reqMoney(r)}</td>
                  <td><span className={"tag " + r.status}>{statusLabel(r)}</span></td>
                  <td>{actionable && <button className="ghost" onClick={() => { setOpen(isOpen ? null : r.id); setNote(""); }}>{isOpen ? "Close" : "Review"}</button>}</td>
                </tr>,
                isOpen && (
                  <tr key={r.id + "-detail"} className="req-detail">
                    <td colSpan="7">
                      <Pipeline r={r} />
                      <table className="req-lines">
                        <thead><tr><th>Type</th><th>Description</th><th className="num">Qty</th><th className="num">Unit cost</th><th className="num">Total</th></tr></thead>
                        <tbody>
                          {r.requisition_lines.map((l) => (
                            <tr key={l.id}><td>{KINDS[l.kind] || l.kind}</td><td>{l.description}</td><td className="num">{money(l.quantity)}</td><td className="num">{money(l.unit_cost)}</td><td className="num">{money(l.amount)}</td></tr>
                          ))}
                        </tbody>
                        <tfoot><tr><td colSpan="4" className="num"><strong>Total</strong></td><td className="num"><strong>{reqMoney(r)}</strong></td></tr></tfoot>
                      </table>
                      {r.projects && <p><small>Project: {r.projects.code}: {r.projects.name}</small></p>}
                      {(r.status === "pending" || r.status === "finance_approved") && <BudgetCheck r={r} canChoose={isFinance && r.status === "pending" && r.user_id !== profile.id} />}
                      {r.finance_note && r.rejected_stage !== "finance" && <p className="req-note"><strong>Finance note:</strong> {r.finance_note}</p>}
                      {r.decision_note && r.status === "rejected" && <p className="req-note bad"><strong>Reason for rejection:</strong> {r.decision_note}</p>}
                      {r.decision_note && r.status === "approved" && <p className="req-note"><strong>Executive director note:</strong> {r.decision_note}</p>}
                      {actionable && (
                        <div className="fin-decide">
                          <label>{isFinance ? "Note for the executive director (optional). Required if rejecting." : "Note (optional). Required if rejecting."}
                            <textarea rows="2" value={note} onChange={(e) => setNote(e.target.value)} placeholder={isFinance ? "e.g. Budget line checked, funds available" : "e.g. Approved, please keep receipts"} />
                          </label>
                          <div className="row">
                            {isFinance && <button onClick={() => decide(r, "finance_approve")} disabled={busy}>Clear and send to executive director</button>}
                            {isED && <button onClick={() => decide(r, "approve")} disabled={busy}>Approve</button>}
                            <button className="danger" onClick={() => decide(r, "reject")} disabled={busy}>Reject</button>
                          </div>
                        </div>
                      )}
                    </td>
                  </tr>
                ),
              ];
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
