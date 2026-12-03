import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";
import { removeRow, changeRow, ask } from "../lib/crud";
import RowActions from "../components/RowActions.jsx";

const STATUS_CLASS = (s) => (s === "submitted" ? "pending" : s);
const fmtDate = (d) => new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export default function Data({ canViewAll, profile, canDelete }) {
  const [forms, setForms] = useState([]);
  const [formId, setFormId] = useState("");
  const [subs, setSubs] = useState([]);
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(null); // { sub, answers }
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    supabase.from("forms").select("*").order("title").then(({ data }) => {
      setForms(data || []);
      if (data?.length) setFormId(data[0].id);
    });
  }, []);
  const loadSubs = () => supabase.from("form_submissions").select("*, profiles(full_name), projects(code)")
    .eq("form_id", formId).order("created_at", { ascending: false })
    .then(({ data }) => setSubs(data || []));
  useEffect(() => { setEditing(null); setNote(""); setError(""); if (formId) loadSubs(); }, [formId]);

  const form = forms.find((f) => f.id === formId);

  // Who may change a row: approvers/admins can edit any; owners only while it is still "submitted".
  const canEdit = (s) => canDelete || (s.submitted_by === profile?.id && s.status === "submitted");

  async function remove(s) {
    const extra = s.status === "approved" ? " It is approved, so the indicator value it created will be removed too." : "";
    if (!ask(`Delete this submission from ${new Date(s.created_at).toLocaleDateString()}?${extra}`)) return;
    setError(""); setNote("");
    const err = await removeRow("form_submissions", s.id);
    if (err) return setError(err);
    loadSubs();
  }

  function startEdit(s) {
    setError(""); setNote("");
    setEditing({ sub: s, answers: { ...(s.answers || {}) } });
  }
  const setAnswer = (id, v) => setEditing((e) => ({ ...e, answers: { ...e.answers, [id]: v } }));

  async function saveEdit() {
    const missing = form.fields.find((f) => f.required && !String(editing.answers[f.id] ?? "").trim());
    if (missing) return setError(`"${missing.label}" is required.`);
    const extra = editing.sub.status === "approved" ? " This submission is approved, so the linked indicator value will be updated too." : "";
    if (extra && !ask(`Save these changes?${extra}`)) return;
    setError(""); setSaving(true);
    const err = await changeRow("form_submissions", editing.sub.id, { answers: editing.answers });
    setSaving(false);
    if (err) return setError(err);
    setEditing(null);
    setNote("Changes saved.");
    loadSubs();
  }

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return subs.filter((s) => {
      const day = s.created_at.slice(0, 10);
      if (status && s.status !== status) return false;
      if (from && day < from) return false;
      if (to && day > to) return false;
      if (!q) return true;
      const hay = [s.profiles?.full_name, s.projects?.code, ...Object.values(s.answers || {})].join(" ").toLowerCase();
      return hay.includes(q);
    });
  }, [subs, status, from, to, search]);

  const counts = useMemo(() => ({
    all: subs.length,
    submitted: subs.filter((s) => s.status === "submitted").length,
    approved: subs.filter((s) => s.status === "approved").length,
    rejected: subs.filter((s) => s.status === "rejected").length,
  }), [subs]);

  function exportCsv() {
    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const head = ["Submitted", "By", "Project", "Status", ...form.fields.map((c) => c.label)];
    const rows = shown.map((s) => [
      new Date(s.created_at).toLocaleString(), s.profiles?.full_name, s.projects?.code, s.status,
      ...form.fields.map((c) => s.answers?.[c.id]),
    ]);
    const csv = [head, ...rows].map((r) => r.map(esc).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
    a.download = `${form.title}.csv`;
    a.click();
  }

  const filtered = status || from || to || search;

  return (
    <section className="data-page">
      <div className="data-head">
        <div>
          <h1>Data table</h1>
          <p className="data-sub">{canViewAll ? "Every submission for the selected form." : "You can see your own submissions here."}</p>
        </div>
        <button className="ghost" onClick={exportCsv} disabled={!form || shown.length === 0}>Export CSV</button>
      </div>

      <div className="data-stats">
        {[["all", "Total", ""], ["submitted", "Awaiting review", "submitted"], ["approved", "Approved", "approved"], ["rejected", "Rejected", "rejected"]].map(([k, label, val]) => (
          <button key={k} type="button" className={"stat " + k + (status === val ? " on" : "")} onClick={() => setStatus(status === val ? "" : val)}>
            <span className="stat-n">{counts[k]}</span><span className="stat-l">{label}</span>
          </button>
        ))}
      </div>

      <div className="data-toolbar">
        <label>Form
          <select value={formId} onChange={(e) => setFormId(e.target.value)}>
            {forms.length === 0 && <option value="">No forms yet</option>}
            {forms.map((f) => <option key={f.id} value={f.id}>{f.title}</option>)}
          </select>
        </label>
        <label className="grow">Search
          <input type="search" placeholder="Name, project or any answer" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        {filtered && <button type="button" className="ghost" onClick={() => { setStatus(""); setFrom(""); setTo(""); setSearch(""); }}>Clear</button>}
      </div>

      {error && !editing && <p className="error">{error}</p>}
      {note && <p className="notice">{note}</p>}

      {form && (
        <div className="data-card">
          <div className="data-card-top"><strong>{form.title}</strong><small>{shown.length} of {subs.length} record(s)</small></div>
          <div className="scroll data-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Submitted</th><th>By</th><th>Status</th>
                  {form.fields.map((c) => <th key={c.id} className={c.type === "number" ? "num" : ""}>{c.label}</th>)}
                  <th className="act"></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((s) => (
                  <tr key={s.id} className={editing?.sub.id === s.id ? "is-editing" : ""}>
                    <td className="nowrap">{fmtDate(s.created_at)}</td>
                    <td className="who">{s.profiles?.full_name}{s.projects?.code && <small>{s.projects.code}</small>}</td>
                    <td><span className={"tag " + STATUS_CLASS(s.status)}>{s.status}</span></td>
                    {form.fields.map((c) => <td key={c.id} className={c.type === "number" ? "num" : ""}>{String(s.answers?.[c.id] ?? "")}</td>)}
                    <td className="act">{canEdit(s) && <RowActions onEdit={() => startEdit(s)} onDelete={() => remove(s)} />}</td>
                  </tr>
                ))}
                {shown.length === 0 && (
                  <tr><td className="empty" colSpan={form.fields.length + 4}>{filtered ? "No records match these filters." : "No submissions for this form yet."}</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {editing && form && (
        <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) setEditing(null); }}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="Edit submission">
            <div className="modal-head">
              <div>
                <h2>Edit submission</h2>
                <small>{form.title} · {editing.sub.profiles?.full_name} · {fmtDate(editing.sub.created_at)}</small>
              </div>
              <span className={"tag " + STATUS_CLASS(editing.sub.status)}>{editing.sub.status}</span>
            </div>
            <div className="modal-body grid">
              {form.fields.map((f) => (
                <label key={f.id} className={f.type === "textarea" ? "wide" : ""}>
                  {f.label}{f.required && " *"}
                  {f.type === "textarea" && <textarea rows={3} value={editing.answers[f.id] ?? ""} onChange={(e) => setAnswer(f.id, e.target.value)} />}
                  {f.type === "select" && (
                    <select value={editing.answers[f.id] ?? ""} onChange={(e) => setAnswer(f.id, e.target.value)}>
                      <option value="">Choose…</option>
                      {String(f.options || "").split(",").map((o) => o.trim()).filter(Boolean).map((o) => <option key={o}>{o}</option>)}
                      {editing.answers[f.id] && !String(f.options || "").split(",").map((o) => o.trim()).includes(String(editing.answers[f.id])) && <option>{editing.answers[f.id]}</option>}
                    </select>
                  )}
                  {["text", "date"].includes(f.type) && <input type={f.type} value={editing.answers[f.id] ?? ""} onChange={(e) => setAnswer(f.id, e.target.value)} />}
                  {f.type === "number" && <input type="number" value={editing.answers[f.id] ?? ""} onChange={(e) => setAnswer(f.id, e.target.value === "" ? "" : Number(e.target.value))} />}
                </label>
              ))}
            </div>
            {editing.sub.status === "approved" && <p className="notice warn-note">This submission is approved. Saving will also update the indicator value it created.</p>}
            {error && <p className="error">{error}</p>}
            <div className="modal-foot">
              <button className="ghost" onClick={() => { setEditing(null); setError(""); }} disabled={saving}>Cancel</button>
              <button onClick={saveEdit} disabled={saving}>{saving ? "Saving…" : "Save changes"}</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
