import { useEffect, useMemo, useState } from "react";
import { useProject } from "../lib/projectContext.jsx";
import { supabase } from "../supabaseClient";
import { removeRow, ask, explain } from "../lib/crud";
import RowActions from "../components/RowActions.jsx";
import { statusLabel, Pipeline, reqMoney } from "../lib/requisitionStatus.jsx";
import { ReqSignOffs } from "../components/SignOffMark.jsx";
import { loadSignOffs } from "../lib/signatures.js";
import { FileInput, FileLinks, uploadPending, discardFiles, filesOf, removeStored, isPending } from "../components/Evidence.jsx";
import RequisitionVoucher from "../components/RequisitionVoucher.jsx";
import PaymentVoucher, { day } from "../components/PaymentVoucher.jsx";
import { rolesOf, labelsFor } from "../roles";

const KINDS = [["transport", "Transport"], ["accommodation", "Accommodation"], ["per_diem", "Per diem"], ["meals", "Meals"], ["supplies", "Supplies"], ["other", "Other"]];
const kindLabel = (k) => KINDS.find(([v]) => v === k)?.[1] || k;
const money = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const newLine = (kind = "transport") => ({ kind, description: "", quantity: 1, unit_cost: "" });
const blank = { project_id: "", payee: "", purpose: "", destination: "", depart_date: "", return_date: "", currency: "", rate: "" };
const lineTotal = (l) => (Number(l.quantity) || 0) * (Number(l.unit_cost) || 0);
const fmt = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");

export default function Requisitions({ profile, reviewer }) {
  const { projectId, setProjectId } = useProject();
  const [rows, setRows] = useState([]);
  const [projects, setProjects] = useState([]);
  const [form, setForm] = useState(blank);
  const [lines, setLines] = useState([newLine()]);
  const [editId, setEditId] = useState(null);
  const [open, setOpen] = useState(null);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [docs, setDocs] = useState([]);              // supporting documents on the form: saved files and files waiting to upload
  const [docsBefore, setDocsBefore] = useState([]); // saved documents when editing started, to remove the ones dropped
  const [docsMap, setDocsMap] = useState({});       // requisition id -> saved documents
  const [voucher, setVoucher] = useState(null);     // requisition shown as a printable voucher
  const [signs, setSigns] = useState({});   // Finance and executive director signatures, "<id>|finance" and "<id>|executive_director"
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function load() {
    let q = supabase.from("requisitions")
      .select("*, requisition_lines(*), profiles!requisitions_user_id_fkey(full_name, roles, role), projects(code, name, currency, donor)")
      .order("created_at", { ascending: false });
    if (!reviewer) q = q.eq("user_id", profile.id);
    const { data, error: e } = await q;
    if (e) setError(e.message);
    setRows((data || []).filter((r) => !projectId || r.project_id === projectId));
    loadSignOffs("requisition", (data || []).map((x) => x.id)).then(setSigns).catch(() => setSigns({}));
    const ids = (data || []).map((x) => x.id);
    if (ids.length) {
      const f = await supabase.from("evidence_files").select("id, path, name, size, mime, requisition_id").in("requisition_id", ids).order("created_at");
      const m = {};
      (f.data || []).forEach((x) => { (m[x.requisition_id] ||= []).push({ id: x.id, path: x.path, name: x.name, size: x.size, type: x.mime }); });
      setDocsMap(m); // stays empty until schema_v46.sql has been run
    } else setDocsMap({});
    const p = await supabase.from("projects").select("id, code, name, currency");
    setProjects(p.data || []);
  }
  useEffect(() => { load(); }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setForm((f) => (editId ? f : { ...f, project_id: projectId || "" })); }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  const total = useMemo(() => lines.reduce((s, l) => s + lineTotal(l), 0), [lines]);
  const setLine = (i, k, v) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const reset = () => { setForm(blank); setLines([newLine()]); setEditId(null); setDocs([]); setDocsBefore([]); setError(""); };

  const projCur = (projects.find((p) => p.id === form.project_id)?.currency || "").toUpperCase();
  const cur = (form.currency.trim() || projCur).toUpperCase();
  const needsRate = !!projCur && !!cur && cur !== projCur; // the project budget is in another currency, so a rate is needed
  const rateOk = !needsRate || Number(form.rate) > 0;
  const trip = form.destination.trim() !== "";
  const linesOk = lines.length > 0 && lines.every((l) => Number(l.quantity) > 0 && l.unit_cost !== "" && Number(l.unit_cost) >= 0) && total > 0;
  const canSubmit = form.purpose.trim() && linesOk && rateOk && (!form.currency.trim() || /^[A-Za-z]{3}$/.test(form.currency.trim())) && (!trip || (form.depart_date && form.return_date && form.return_date >= form.depart_date));

  async function submit() {
    setError(""); setNote(""); setBusy(true);
    let saved = [];
    try { saved = await uploadPending(docs, { projectId: form.project_id || null }); }
    catch (err) { setBusy(false); return setError(err.message); }
    const fresh = saved.filter((_, i) => isPending(docs[i]));
    const { data: rid, error: e } = await supabase.rpc("save_requisition", {
      p_id: editId, p_project: form.project_id || null, p_purpose: form.purpose,
      p_destination: form.destination, p_depart: trip ? form.depart_date : null, p_return: trip ? form.return_date : null,
      p_lines: lines.map((l) => ({ kind: l.kind, description: l.description, quantity: Number(l.quantity), unit_cost: Number(l.unit_cost) })),
      p_currency: cur || null, p_rate: needsRate ? Number(form.rate) : null,
    });
    if (e) { await discardFiles(fresh); setBusy(false); return setError(/save_requisition|schema cache/i.test(e.message) ? "Currency on requisitions is not set up yet. Run supabase/schema_v37.sql in the SQL Editor." : explain(e) || e.message); }
    if (rid) await supabase.from("requisitions").update({ payee: form.payee.trim() || null }).eq("id", rid); // needs schema_v46.sql; ignored until then
    if (saved.length) {
      const link = await supabase.from("evidence_files").update({ requisition_id: rid }).in("id", saved.map((x) => x.id));
      if (link.error) {
        await discardFiles(fresh); setBusy(false); reset(); load();
        return setError("The requisition was saved, but the supporting documents could not be attached. Run supabase/schema_v46.sql in the SQL Editor, then edit the requisition and attach them again.");
      }
    }
    const kept = new Set(saved.map((x) => x.id));
    await discardFiles(docsBefore.filter((x) => !kept.has(x.id)));
    setBusy(false);
    setNote(editId ? "Requisition updated." : "Requisition submitted. It goes to Finance first, then to the executive director.");
    reset(); load();
  }
  function edit(r) {
    setForm({ project_id: r.project_id || "", payee: r.payee || "", purpose: r.purpose, destination: r.destination || "", depart_date: r.depart_date || "", return_date: r.return_date || "", currency: r.currency || "", rate: r.exchange_rate || "" });
    setLines(r.requisition_lines.map((l) => ({ kind: l.kind, description: l.description || "", quantity: l.quantity, unit_cost: l.unit_cost })));
    setDocs(docsMap[r.id] || []); setDocsBefore(docsMap[r.id] || []);
    setEditId(r.id); setError(""); setNote(""); window.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function withdraw(r) {
    if (!ask(`Withdraw the requisition "${r.purpose}"?`)) return;
    const owned = await filesOf("requisition_id", r.id);
    const err = await removeRow("requisitions", r.id);
    if (err) return setError(err);
    await removeStored(owned);
    if (editId === r.id) reset();
    load();
  }
  const shown = rows.filter((r) => !filter || r.status === filter);

  return (
    <section>
      <h1>Requisitions</h1>
      <p className="data-sub">Ask for money for a trip, expenses or supplies in one request. This replaces the separate Travel and Expenses pages: for a trip, fill in the destination and dates. Add a line for each cost; the total is worked out for you. Finance checks it first, then the executive director gives final approval.</p>

      <div className="pv-wrap">
        {editId && <div className="editing-bar">Editing a pending requisition <button className="ghost" onClick={reset}>Cancel editing</button></div>}
        <PaymentVoucher
          v={{ dateOfRequest: day(new Date()), preparedName: profile.full_name, preparedTitle: labelsFor(rolesOf(profile)), preparedDate: day(new Date()), payee: form.payee, currency: cur, lines }}
          ed={{ form, set, setForm, projects, trip, projCur, needsRate, setLine, addLine: () => setLines((ls) => [...ls, newLine(trip && !ls.some((x) => x.kind === "per_diem") ? "per_diem" : "other")]), removeLine: (i) => setLines((ls) => ls.filter((_, j) => j !== i)) }}
          docs={docs} onDocs={setDocs}
        />
        {needsRate && <p className="req-note"><small>The project budget is in {projCur}, so this requisition is converted at your rate when it is checked against the budget and when spending is counted. Finance can correct the rate.</small></p>}
        <div className="row pv-submit">
          <span className="grow" />
          <button onClick={submit} disabled={!canSubmit || busy}>{busy ? "Saving…" : editId ? "Save changes" : "Submit requisition"}</button>
        </div>
      </div>

      {error && <p className="error">{error}</p>}
      {note && <p className="notice">{note}</p>}

      <div className="row" style={{ margin: "1.25rem 0 .5rem", alignItems: "center" }}>
        <h2 style={{ margin: 0 }}>{reviewer ? "All requisitions" : "My requisitions"}</h2>
        <span className="grow" />
        <label style={{ minWidth: 160 }}>Show
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All</option><option value="pending">Awaiting finance</option><option value="finance_approved">Awaiting executive director</option><option value="approved">Approved</option><option value="rejected">Rejected</option>
          </select>
        </label>
      </div>
      <div className="scroll">
        <table>
          <thead><tr>{reviewer && <th>Staff</th>}<th>Requested</th><th>For</th><th>Project</th><th className="num">Total</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {shown.length === 0 && <tr><td colSpan={reviewer ? 7 : 6} className="empty">No requisitions yet.</td></tr>}
            {shown.map((r) => {
              const mine = r.user_id === profile.id;
              const isOpen = open === r.id;
              return [
                <tr key={r.id}>
                  {reviewer && <td>{r.profiles?.full_name}</td>}
                  <td className="nowrap">{fmt(r.created_at)}</td>
                  <td>
                    <button className="linklike" onClick={() => setOpen(isOpen ? null : r.id)} aria-expanded={isOpen}>{isOpen ? "▾" : "▸"} {r.purpose}</button>
                    {r.destination && <small style={{ display: "block" }}>{r.destination}, {fmt(r.depart_date)} to {fmt(r.return_date)}</small>}
                  </td>
                  <td>{r.projects?.code}</td>
                  <td className="num">{reqMoney(r)}</td>
                  <td><span className={"tag " + r.status}>{statusLabel(r)}</span></td>
                  <td>
                    {mine && r.status === "pending" && <RowActions onEdit={() => edit(r)} onDelete={() => withdraw(r)} deleteLabel="Withdraw" />}
                  </td>
                </tr>,
                isOpen && (
                  <tr key={r.id + "-lines"} className="req-detail">
                    <td colSpan={reviewer ? 7 : 6}>
                      <Pipeline r={r} />
                      {r.finance_note && r.rejected_stage !== "finance" && <p className="req-note"><strong>Finance note:</strong> {r.finance_note}</p>}
                      {r.decision_note && r.status === "rejected" && <p className="req-note bad"><strong>Reason for rejection:</strong> {r.decision_note}</p>}
                      {r.decision_note && r.status === "approved" && <p className="req-note"><strong>Executive director note:</strong> {r.decision_note}</p>}
                      <ReqSignOffs r={r} signs={signs} />
                      {(docsMap[r.id] || []).length > 0 && <div className="req-docs"><strong>Supporting documents</strong><FileLinks files={docsMap[r.id]} /></div>}
                      <div className="row" style={{ margin: ".5rem 0" }}><button className="ghost" onClick={() => setVoucher(r)}>Open payment voucher</button></div>
                      {r.exchange_rate && <p className="req-note"><small>Entered in {r.currency}; counted in {r.projects?.currency} at 1 {r.currency} = {Number(r.exchange_rate)} {r.projects?.currency}.</small></p>}
                      <table className="req-lines">
                        <thead><tr><th>Type</th><th>Description</th><th className="num">Qty</th><th className="num">Unit cost</th><th className="num">Total</th></tr></thead>
                        <tbody>
                          {r.requisition_lines.map((l) => (
                            <tr key={l.id}><td>{kindLabel(l.kind)}</td><td>{l.description}</td><td className="num">{money(l.quantity)}</td><td className="num">{money(l.unit_cost)}</td><td className="num">{money(l.amount)}</td></tr>
                          ))}
                        </tbody>
                      </table>
                    </td>
                  </tr>
                ),
              ];
            })}
          </tbody>
        </table>
      </div>
      {voucher && <RequisitionVoucher r={voucher} signs={signs} docs={docsMap[voucher.id] || []} onClose={() => setVoucher(null)} />}
    </section>
  );
}
