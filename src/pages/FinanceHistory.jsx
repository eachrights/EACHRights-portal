import { useEffect, useMemo, useState } from "react";
import { useProject } from "../lib/projectContext.jsx";
import { supabase } from "../supabaseClient";
import { statusLabel, Pipeline, reqMoney, reqProjectTotal, reqLines, reqCurrency, projectCurrency } from "../lib/requisitionStatus.jsx";
import { ReqSignOffs } from "../components/SignOffMark.jsx";
import { loadSignOffs } from "../lib/signatures.js";
import PaymentVoucher, { printVoucher } from "../components/PaymentVoucher.jsx";
import { buildVoucher } from "../components/RequisitionVoucher.jsx";

const num = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const fmt = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");
const ref = (r) => "REQ-" + String(r.id).slice(0, 8).toUpperCase();
const PAGE = 50;

// Every requisition ever made, newest first, with search, filters and a CSV export. Finance and the executive director
// use it to find a past requisition, see who cleared and approved it, reopen its voucher and print it again.
export default function FinanceHistory() {
  const { projectId } = useProject();
  const [rows, setRows] = useState([]);
  const [signs, setSigns] = useState({});
  const [docsMap, setDocsMap] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [proj, setProj] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [shown, setShown] = useState(PAGE);

  async function load() {
    const { data, error: e } = await supabase.from("requisitions")
      .select("*, requisition_lines(*), profiles!requisitions_user_id_fkey(full_name, roles, role), projects(code, name, currency, donor)")
      .order("created_at", { ascending: false });
    if (e) setError(e.message);
    const list = data || [];
    setRows(list); setLoading(false);
    const ids = list.map((x) => x.id);
    loadSignOffs("requisition", ids).then(setSigns).catch(() => setSigns({}));
    if (ids.length) {
      const f = await supabase.from("evidence_files").select("id, path, name, size, mime, requisition_id").in("requisition_id", ids).order("created_at");
      const m = {};
      (f.data || []).forEach((x) => { (m[x.requisition_id] ||= []).push({ id: x.id, path: x.path, name: x.name, size: x.size, type: x.mime }); });
      setDocsMap(m);
    }
  }
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const projects = useMemo(() => {
    const m = new Map();
    rows.forEach((r) => r.project_id && r.projects && m.set(r.project_id, r.projects.code));
    return [...m.entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  }, [rows]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (projectId && r.project_id !== projectId) return false;
      if (proj && r.project_id !== proj) return false;
      if (status === "open" && !(r.status === "pending" || r.status === "finance_approved")) return false;
      if ((status === "approved" || status === "rejected") && r.status !== status) return false;
      const day = (r.created_at || "").slice(0, 10);
      if (from && day < from) return false;
      if (to && day > to) return false;
      if (needle) {
        const hay = [r.purpose, r.destination, r.profiles?.full_name, r.payee, r.cheque_no, r.account_no, r.projects?.code, ref(r)].join(" ").toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [rows, q, status, proj, from, to, projectId]);

  // Totals are kept per project currency, so different currencies are never added together.
  const byCur = (list) => {
    const m = {};
    list.forEach((r) => { const c = projectCurrency(r) || "—"; m[c] = (m[c] || 0) + reqProjectTotal(r); });
    return Object.entries(m).map(([c, v]) => `${c} ${num(v)}`).join(" · ") || "0";
  };
  const approved = filtered.filter((r) => r.status === "approved");
  const inProgress = filtered.filter((r) => r.status === "pending" || r.status === "finance_approved");
  const rejected = filtered.filter((r) => r.status === "rejected");

  function exportCsv() {
    const esc = (v) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const head = ["Reference", "Date requested", "Staff", "Payee", "Purpose", "Project", "Donor", "Currency", "Total", "Project currency", "Total in project currency", "Status", "Cheque no.", "Date of cheque", "Account no.", "Cleared by Finance", "Finance date", "Approved by", "Approval date", "Supporting documents"];
    const lines = filtered.map((r) => {
      const f = signs[`${r.id}|finance`], e = signs[`${r.id}|executive_director`];
      return [ref(r), (r.created_at || "").slice(0, 10), r.profiles?.full_name, r.payee || r.profiles?.full_name, r.purpose, r.projects?.code, r.projects?.donor,
        reqCurrency(r), reqLines(r), projectCurrency(r), reqProjectTotal(r), statusLabel(r), r.cheque_no, r.cheque_date, r.account_no,
        f?.signer_name, (f?.signed_at || "").slice(0, 10), e?.signer_name, (e?.signed_at || "").slice(0, 10), (docsMap[r.id] || []).length].map(esc).join(",");
    });
    const blob = new Blob(["\uFEFF" + [head.join(","), ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `requisition-history-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  const clear = () => { setQ(""); setStatus(""); setProj(""); setFrom(""); setTo(""); setShown(PAGE); };
  const list = filtered.slice(0, shown);

  return (
    <section>
      <h1>Requisition history</h1>
      <p className="data-sub">Every requisition, with who cleared and approved it. Search, filter, open the voucher to print it again, or export the list to a spreadsheet.</p>

      <div className="fin-tiles">
        <div className="fin-tile"><span>Requisitions shown</span><strong>{filtered.length}</strong><small>of {rows.length} in total</small></div>
        <div className="fin-tile"><span>Approved</span><strong>{approved.length}</strong><small>{byCur(approved)}</small></div>
        <div className="fin-tile"><span>In progress</span><strong>{inProgress.length}</strong><small>{byCur(inProgress)}</small></div>
        <div className="fin-tile"><span>Rejected</span><strong>{rejected.length}</strong><small>{byCur(rejected)}</small></div>
      </div>

      <div className="card fin-filters">
        <label className="grow">Search<input value={q} onChange={(e) => { setQ(e.target.value); setShown(PAGE); }} placeholder="Purpose, staff, payee, cheque no., reference…" /></label>
        <label>Status
          <select value={status} onChange={(e) => { setStatus(e.target.value); setShown(PAGE); }}>
            <option value="">All</option><option value="open">In progress</option><option value="approved">Approved</option><option value="rejected">Rejected</option>
          </select>
        </label>
        <label>Project
          <select value={proj} onChange={(e) => { setProj(e.target.value); setShown(PAGE); }}>
            <option value="">All projects</option>
            {projects.map(([id, code]) => <option key={id} value={id}>{code}</option>)}
          </select>
        </label>
        <label>From<input type="date" value={from} max={to || undefined} onChange={(e) => { setFrom(e.target.value); setShown(PAGE); }} /></label>
        <label>To<input type="date" value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setShown(PAGE); }} /></label>
        <div className="row" style={{ alignItems: "end" }}>
          <button className="ghost" onClick={clear}>Clear filters</button>
          <button onClick={exportCsv} disabled={filtered.length === 0}>Export CSV</button>
        </div>
      </div>

      {error && <p className="error">{error}</p>}

      <div className="scroll">
        <table>
          <thead><tr><th>Requested</th><th>Reference</th><th>Staff</th><th>For</th><th>Project</th><th className="num">Total</th><th>Cheque no.</th><th>Status</th></tr></thead>
          <tbody>
            {loading && <tr><td colSpan="8" className="empty">Loading…</td></tr>}
            {!loading && list.length === 0 && <tr><td colSpan="8" className="empty">{rows.length === 0 ? "No requisitions yet." : "No requisitions match these filters."}</td></tr>}
            {list.map((r) => {
              const isOpen = open === r.id;
              const docs = docsMap[r.id] || [];
              return [
                <tr key={r.id}>
                  <td className="nowrap">{fmt(r.created_at)}</td>
                  <td className="nowrap"><small>{ref(r)}</small></td>
                  <td>{r.profiles?.full_name}{r.payee && r.payee !== r.profiles?.full_name && <small style={{ display: "block" }}>Payee: {r.payee}</small>}</td>
                  <td>
                    <button className="linklike" onClick={() => setOpen(isOpen ? null : r.id)} aria-expanded={isOpen}>{isOpen ? "▾" : "▸"} {r.purpose}</button>
                    {docs.length > 0 && <small className="fin-clip" title="Supporting documents attached"> 📎 {docs.length}</small>}
                  </td>
                  <td>{r.projects?.code}</td>
                  <td className="num">{reqMoney(r)}</td>
                  <td>{r.cheque_no}</td>
                  <td><span className={"tag " + r.status}>{statusLabel(r)}</span></td>
                </tr>,
                isOpen && (
                  <tr key={r.id + "-detail"} className="req-detail">
                    <td colSpan="8">
                      <Pipeline r={r} />
                      {r.finance_note && r.rejected_stage !== "finance" && <p className="req-note"><strong>Finance note:</strong> {r.finance_note}</p>}
                      {r.decision_note && r.status === "rejected" && <p className="req-note bad"><strong>Reason for rejection:</strong> {r.decision_note}</p>}
                      {r.decision_note && r.status === "approved" && <p className="req-note"><strong>Executive director note:</strong> {r.decision_note}</p>}
                      <ReqSignOffs r={r} signs={signs} />
                      <div className="row no-print" style={{ margin: ".5rem 0" }}><button type="button" className="ghost" onClick={printVoucher}>Print voucher</button></div>
                      <PaymentVoucher v={buildVoucher(r, signs)} docs={docs} />
                    </td>
                  </tr>
                ),
              ];
            })}
          </tbody>
        </table>
      </div>
      {filtered.length > shown && (
        <div className="row" style={{ justifyContent: "center", margin: ".75rem 0" }}>
          <button className="ghost" onClick={() => setShown(shown + PAGE)}>Show more ({filtered.length - shown} left)</button>
        </div>
      )}
    </section>
  );
}
