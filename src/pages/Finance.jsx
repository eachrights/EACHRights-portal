import { useEffect, useMemo, useState } from "react";
import { useProject } from "../lib/projectContext.jsx";
import { supabase } from "../supabaseClient";
import { explain } from "../lib/crud";
import { can, hasAnyRole } from "../roles";
import { statusLabel, Pipeline, reqMoney, reqProjectTotal, projectCurrency } from "../lib/requisitionStatus.jsx";
import BudgetCheck from "../components/finance/BudgetCheck.jsx";
import SignDialog from "../components/SignDialog.jsx";
import { ReqSignOffs } from "../components/SignOffMark.jsx";
import { loadSignOffs, recordSignOff } from "../lib/signatures.js";
import PaymentVoucher, { printVoucher } from "../components/PaymentVoucher.jsx";
import { buildVoucher } from "../components/RequisitionVoucher.jsx";

const money = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const fmt = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");

// Finance section: requisitions come here first, then go on to the executive director.
// `role` is "finance" (clears requisitions) or "executive_director" (gives final approval).
export default function Finance({ profile, role }) {
  const { projectId, setProjectId } = useProject();
  // `role` is the person's list of roles (a person can hold several), so test membership, not equality.
  const isFinance = can.reviewRequisitions(role);
  const isED = can.approveRequisitions(role);
  const [rows, setRows] = useState([]);
  const [tab, setTab] = useState(isFinance || isED ? "mine" : "finance");
  const [search, setSearch] = useState("");
  const [order, setOrder] = useState("oldest");
  const [open, setOpen] = useState(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [signing, setSigning] = useState(null);   // { r, action, decided }: a decision waiting for a signature
  const [docsMap, setDocsMap] = useState({});       // requisition id -> supporting documents
  const [entries, setEntries] = useState({ payee: "", code: "", chequeNo: "", chequeDate: "", accountNo: "", sig1: "", sig2: "" });   // what Finance fills in on the voucher
  const [signs, setSigns] = useState({});          // recorded signatures, "<id>|finance" and "<id>|executive_director"

  async function load() {
    const { data, error: e } = await supabase.from("requisitions")
      .select("*, requisition_lines(*), profiles!requisitions_user_id_fkey(full_name, roles, role), projects(code, name, currency, donor)")
      .order("created_at", { ascending: false });
    if (e) setError(e.message);
    setRows((data || []).filter((r) => !projectId || r.project_id === projectId));
    setLoading(false);
    const ids = (data || []).map((x) => x.id);
    if (ids.length) {
      const f = await supabase.from("evidence_files").select("id, path, name, size, mime, requisition_id").in("requisition_id", ids).order("created_at");
      const m = {};
      (f.data || []).forEach((x) => { (m[x.requisition_id] ||= []).push({ id: x.id, path: x.path, name: x.name, size: x.size, type: x.mime }); });
      setDocsMap(m);
    }
    loadSignOffs("requisition", (data || []).map((x) => x.id)).then(setSigns).catch(() => setSigns({}));
  }
  useEffect(() => { load(); }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  const groups = useMemo(() => ({
    finance: rows.filter((r) => r.status === "pending"),
    ed: rows.filter((r) => r.status === "finance_approved"),
    done: rows.filter((r) => r.status === "approved" || r.status === "rejected"),
  }), [rows]);
  // Projects can use different currencies, so totals are kept apart rather than added together.
  const sum = (list) => {
    const t = {};
    list.forEach((r) => { const c = projectCurrency(r); t[c] = (t[c] || 0) + reqProjectTotal(r); });
    return Object.entries(t).map(([c, v]) => `${c} ${money(v)}`.trim()).join(" + ") || "0";
  };
  // The step this person can take on a requisition now, or null. Own requisitions: only the executive director, at the final step.
  const stepFor = (r) => r.user_id === profile.id && !(r.status === "finance_approved" && hasAnyRole(role, "executive_director")) ? null
    : r.status === "pending" && isFinance ? "finance_approve"
    : r.status === "finance_approved" && isED ? "approve" : null;
  const since = (r) => (r.status === "finance_approved" && r.finance_decided_at) || r.created_at;
  const waited = (r) => Math.max(0, Math.floor((Date.now() - new Date(since(r))) / 86400000));

  // Clearing and approving are signed; rejecting is not (it needs a written reason instead).
  async function decide(r, action) {
    setError(""); setMsg("");
    if (action === "reject" && !note.trim()) return setError("Give a reason for rejecting, so the requester knows what to fix.");
    if (action !== "reject") { setSigning({ r, action, decided: false }); return; }
    setBusy(true);
    const { error: e } = await supabase.rpc("decide_requisition", { p_id: r.id, p_action: action, p_note: note.trim() || null });
    setBusy(false);
    if (e) return setError(explain(e) || e.message);
    setMsg("Requisition rejected.");
    openNext(r); load();
  }
  // The decision is saved first, then signed. If the signature fails the decision stands, and the requisition offers
  // "Add my signature" so the person who decided it can try again.
  async function confirmSign(sig) {
    const { r, action, decided } = signing;
    setError(""); setMsg("");
    if (!decided && action === "finance_approve") await saveEntries(r, true);
    if (!decided) {
      const { error: e } = await supabase.rpc("decide_requisition", { p_id: r.id, p_action: action, p_note: note.trim() || null });
      if (e) throw new Error(explain(e) || e.message);
    }
    try {
      await recordSignOff({ type: "requisition", id: r.id, step: action === "finance_approve" ? "finance" : "executive_director", ...sig });
      setMsg(decided ? "Signature added." : action === "finance_approve" ? "Cleared, signed and sent to the executive director." : "Requisition approved and signed.");
    } catch (e) {
      setError(`The decision was saved, but your signature was not: ${e.message} Press "Add my signature" on the requisition to try again.`);
    }
    setSigning(null);
    if (decided) { setNote(""); setOpen(null); } else openNext(r);
    load();
  }
  // A step this person decided but did not manage to sign.
  const missingSign = (r) => {
    if (r.finance_id === profile.id && r.status !== "pending" && !(r.status === "rejected" && r.rejected_stage === "finance") && !signs[`${r.id}|finance`]) return "finance_approve";
    if (r.approver_id === profile.id && r.status === "approved" && !signs[`${r.id}|executive_director`]) return "approve";
    return null;
  };

  // Saves what Finance filled in on the voucher. With `strict`, a failure stops the clearing.
  async function saveEntries(r, strict) {
    const { error: e } = await supabase.rpc("set_requisition_voucher", {
      p_id: r.id, p_payee: entries.payee, p_code: entries.code, p_cheque_no: entries.chequeNo, p_cheque_date: entries.chequeDate || null,
      p_account_no: entries.accountNo, p_sig1: entries.sig1, p_sig2: entries.sig2,
    });
    if (!e) return true;
    const m = /does not exist|schema cache/i.test(e.message) ? "The voucher entries are not set up yet. Run supabase/schema_v46.sql in the SQL Editor." : explain(e) || e.message;
    if (strict) throw new Error(m);
    setError(m); return false;
  }
  async function saveClick(r) {
    setError(""); setMsg(""); setBusy(true);
    const ok = await saveEntries(r, false);
    setBusy(false);
    if (ok) { setMsg("Voucher entries saved."); load(); }
  }
  function toggle(r, isOpen) {
    setOpen(isOpen ? null : r.id); setNote("");
    setEntries({ payee: r.payee || "", code: r.voucher_code || "", chequeNo: r.cheque_no || "", chequeDate: r.cheque_date || "", accountNo: r.account_no || "", sig1: r.signatory_1 || "", sig2: r.signatory_2 || "" });
  }
  const mine = rows.filter(stepFor);
  const q = search.trim().toLowerCase();
  const list = (tab === "mine" ? mine : groups[tab])
    .filter((r) => !q || [r.purpose, r.profiles?.full_name, r.projects?.code, r.projects?.name, r.payee, r.destination].some((x) => String(x || "").toLowerCase().includes(q)))
    .sort((a, b) => (order === "oldest" ? 1 : -1) * (new Date(since(a)) - new Date(since(b))));
  // After a decision, open the next requisition in the list that is waiting for this person.
  function openNext(done) {
    const next = list.find((x) => x.id !== done.id && stepFor(x));
    if (next) toggle(next, false); else { setOpen(null); setNote(""); }
  }
  function exportCsv() {
    const cell = (v) => { const t = String(v ?? ""); return `"${(/^[=+\-@]/.test(t) ? "'" + t : t).replace(/"/g, '""')}"`; };
    const out = [["Staff", "Requested", "Purpose", "Project", "Currency", "Amount (project currency)", "Status"],
      ...list.map((r) => [r.profiles?.full_name, String(r.created_at).slice(0, 10), r.purpose, r.projects?.code, projectCurrency(r), reqProjectTotal(r), statusLabel(r)])];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + out.map((x) => x.map(cell).join(",")).join("\r\n")], { type: "text/csv" }));
    a.download = "requisitions.csv"; a.click(); URL.revokeObjectURL(a.href);
  }
  const TABS = [...(isFinance || isED ? [["mine", "Needs my action"]] : []),["finance", "Awaiting finance"], ["ed", "Awaiting executive director"], ["done", "Decided"]];

  return (
    <section>
      <h1>Requisitions to approve</h1>
      <p className="data-sub">Every requisition is checked by Finance first, then sent to the executive director for final approval. Approved requisitions count towards project spending.</p>

      <div className="fin-tiles">
        <div className="fin-tile"><span>Awaiting finance</span><strong>{groups.finance.length}</strong><small>{sum(groups.finance)} requested</small></div>
        <div className="fin-tile"><span>Awaiting executive director</span><strong>{groups.ed.length}</strong><small>{sum(groups.ed)} cleared by finance</small></div>
        <div className="fin-tile"><span>Approved</span><strong>{groups.done.filter((r) => r.status === "approved").length}</strong><small>{sum(groups.done.filter((r) => r.status === "approved"))} in total</small></div>
      </div>

      {error && <p className="error">{error}</p>}
      {msg && <p className="notice">{msg}</p>}

      <div className="row fin-tabs" role="tablist">
        {TABS.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "" : "ghost"} onClick={() => { setTab(id); setOpen(null); setNote(""); }}>
            {label} ({id === "mine" ? mine.length : groups[id].length})
          </button>
        ))}
      </div>

      <div className="row fin-tabs" style={{ alignItems: "center" }}>
        <input type="search" className="grow" aria-label="Search requisitions" placeholder="Search staff, purpose, project or payee" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select aria-label="Sort order" value={order} onChange={(e) => setOrder(e.target.value)}><option value="oldest">Longest waiting first</option><option value="newest">Newest first</option></select>
        <button type="button" className="ghost" onClick={() => load()}>Refresh</button>
        <button type="button" className="ghost" onClick={exportCsv} disabled={!list.length}>Export CSV</button>
      </div>
      {list.length > 0 && <p><small>{list.length} shown, {sum(list)}</small></p>}

      <div className="scroll">
        <table>
          <thead><tr><th>Staff</th><th>Requested</th><th>For</th><th>Project</th><th className="num">Total</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {loading && <tr><td colSpan="7" className="empty">Loading…</td></tr>}
            {!loading && list.length === 0 && <tr><td colSpan="7" className="empty">{q ? "No requisitions match your search." : tab === "mine" ? "Nothing needs your action." : tab === "finance" ? "Nothing is waiting for finance." : tab === "ed" ? "Nothing is waiting for the executive director." : "No decided requisitions yet."}</td></tr>}
            {list.map((r) => {
              const isOpen = open === r.id;
              const step = stepFor(r);
              const actionable = !!step;
              return [
                <tr key={r.id}>
                  <td>{r.profiles?.full_name}</td>
                  <td className="nowrap">{fmt(r.created_at)}</td>
                  <td>
                    <button className="linklike" onClick={() => toggle(r, isOpen)} aria-expanded={isOpen}>{isOpen ? "▾" : "▸"} {r.purpose}</button>{(docsMap[r.id] || []).length > 0 && <small className="fin-clip" title="Supporting documents attached"> 📎 {docsMap[r.id].length}</small>}
                    {r.destination && <small style={{ display: "block" }}>{r.destination}, {fmt(r.depart_date)} to {fmt(r.return_date)}</small>}
                  </td>
                  <td>{r.projects?.code}</td>
                  <td className="num">{reqMoney(r)}</td>
                  <td><span className={"tag " + r.status}>{statusLabel(r)}</span>{(r.status === "pending" || r.status === "finance_approved") && <small style={{ display: "block" }}>{waited(r) === 0 ? "Since today" : `Waiting ${waited(r)} ${waited(r) === 1 ? "day" : "days"}`}</small>}</td>
                  <td>{actionable && <button className="ghost" onClick={() => toggle(r, isOpen)}>{isOpen ? "Close" : "Review"}</button>}</td>
                </tr>,
                isOpen && (
                  <tr key={r.id + "-detail"} className="req-detail">
                    <td colSpan="7">
                      <Pipeline r={r} />

                      <div className="fin-step">
                        <h4><em>1</em> {step === "finance_approve" ? "Check the request and fill in the voucher" : "Check the request"} <small>{step === "finance_approve" ? "Open the supporting documents to confirm the amount, then fill in the payee, code, cheque details and account signatories directly on the voucher." : "This is the payment voucher. Open the supporting documents to confirm the amount."}</small></h4>
                        <div className="row no-print" style={{ margin: ".4rem 0" }}><button type="button" className="ghost" onClick={printVoucher}>Print voucher</button></div>
                        <PaymentVoucher v={buildVoucher(r, signs)} docs={docsMap[r.id] || []} fin={step === "finance_approve" ? { values: entries, set: (k) => (e) => setEntries({ ...entries, [k]: e.target.value }) } : null} />
                      </div>

                      {(r.status === "pending" || r.status === "finance_approved") && (
                        <div className="fin-step">
                          <h4><em>2</em> Check the budget <small>Is there enough money, and on which budget line should it be charged?</small></h4>
                          <BudgetCheck r={r} canChoose={isFinance && r.status === "pending" && r.user_id !== profile.id} />
                        </div>
                      )}

                      <div className="fin-step">
                        <h4><em>{(r.status === "pending" || r.status === "finance_approved") ? 3 : 2}</em> {actionable ? "Decide" : "Decision and signatures"}</h4>
                        {!actionable && (r.status === "pending" || r.status === "finance_approved") && (
                          <p className="req-note">
                            {r.user_id === profile.id
                              ? <><strong>You cannot approve your own requisition.</strong> It needs {r.status === "pending" ? "Finance" : "the executive director"} to act, and it must be someone other than the person who submitted it. Ask another {r.status === "pending" ? "Finance officer" : "executive director"} to open this page and approve it.</>
                              : r.status === "pending" ? "Waiting for Finance to check and clear this requisition." : "Waiting for the executive director to approve this requisition."}
                          </p>
                        )}
                        {r.finance_note && r.rejected_stage !== "finance" && <p className="req-note"><strong>Finance note:</strong> {r.finance_note}</p>}
                        {r.decision_note && r.status === "rejected" && <p className="req-note bad"><strong>Reason for rejection:</strong> {r.decision_note}</p>}
                        {r.decision_note && r.status === "approved" && <p className="req-note"><strong>Executive director note:</strong> {r.decision_note}</p>}
                        <ReqSignOffs r={r} signs={signs} />
                        {missingSign(r) && <p><button className="ghost" onClick={() => setSigning({ r, action: missingSign(r), decided: true })}>Add my signature</button> <small>Your decision was saved but not signed.</small></p>}
                        {actionable && (
                          <div className="fin-decide">
                            {error && <p className="error" role="alert">{error}</p>}
                            {step === "finance_approve" && <p className="req-note"><small>The entries you made on the voucher above are saved when you clear the requisition. To save them without clearing yet:</small> <button type="button" className="ghost" onClick={() => saveClick(r)} disabled={busy}>Save voucher entries</button></p>}
                            <label>{step === "finance_approve" ? "Note for the executive director (optional). Required if rejecting." : "Note (optional). Required if rejecting."}
                              <textarea rows="2" value={note} onChange={(e) => setNote(e.target.value)} placeholder={step === "finance_approve" ? "e.g. Budget line checked, funds available" : "e.g. Approved, please keep receipts"} />
                            </label>
                            <div className="row">
                              {step === "finance_approve" && <button onClick={() => decide(r, "finance_approve")} disabled={busy}>Clear, sign and send to executive director</button>}
                              {step === "approve" && <button onClick={() => decide(r, "approve")} disabled={busy}>Approve and sign</button>}
                              <button className="danger" onClick={() => decide(r, "reject")} disabled={busy}>Reject</button>
                            </div>
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                ),
              ];
            })}
          </tbody>
        </table>
      </div>
      {signing && (
        <SignDialog
          profile={profile}
          title={signing.action === "finance_approve" ? "Clear this requisition and sign" : "Approve this requisition and sign"}
          intro={`${signing.r.profiles?.full_name || "Staff member"}: ${signing.r.purpose} (${reqMoney(signing.r)})`}
          confirmLabel={signing.decided ? "Add signature" : signing.action === "finance_approve" ? "Clear and sign" : "Approve and sign"}
          onCancel={() => setSigning(null)}
          onConfirm={confirmSign}
        />
      )}
    </section>
  );
}