import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";
import { removeRow, changeRow, ask } from "../lib/crud";
import RowActions from "../components/RowActions.jsx";
import { FieldInput, AnswerView, WIDE, answerText, isVisible, validateAnswers, visibleAnswers } from "./Forms.jsx";
import { uploadAnswerFiles, droppedFiles, discardFiles, filesOf, removeStored } from "../components/Evidence.jsx";
import ReviewHistory, { ReturnedNote } from "../components/ReviewHistory.jsx";
import { sendAgain, loadEvents } from "../lib/review.js";
import { useLocks } from "../lib/locks.js";

const STATUS_CLASS = (s) => (s === "submitted" ? "pending" : s);
const STATUS_TEXT = { returned: "needs correction" };
// Who may still fix a submission: its owner while it waits or is returned. Rejected is final for the owner.
const FIXABLE = ["submitted", "returned"];
const fmtDate = (d) => new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

import { useProject } from "../lib/projectContext.jsx";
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
  const [events, setEvents] = useState({}); // submission id -> review history (returned and rejected ones)
  const { lockOf, reloadLocks } = useLocks();

  const { projectId } = useProject();
  useEffect(() => {
    supabase.from("forms").select("*").order("title").then(({ data }) => {
      const list = (data || []).filter((f) => !projectId || f.project_id === projectId);
      setForms(list);
      setFormId(list[0]?.id || "");
      if (!list.length) setSubs([]);
    });
  }, [projectId]);
  const loadSubs = () => supabase.from("form_submissions").select("*, profiles(full_name), projects(code)")
    .eq("form_id", formId).order("created_at", { ascending: false })
    .then(async ({ data }) => {
      setSubs(data || []);
      const flagged = (data || []).filter((x) => x.status === "returned" || x.status === "rejected").slice(0, 100).map((x) => x.id);
      setEvents(await loadEvents("form_submissions", flagged));
      reloadLocks();
    });
  useEffect(() => { setEditing(null); setNote(""); setError(""); if (formId) loadSubs(); }, [formId]);

  const form = forms.find((f) => f.id === formId);

  // Who may change a row: approvers/admins can edit any; owners only while it is still "submitted".
  const isLocked = (s) => !!lockOf(s.project_id, s.created_at);
  const canEdit = (s) => !isLocked(s) && (canDelete || (s.submitted_by === profile?.id && FIXABLE.includes(s.status)));
  const canRemove = (s) => !isLocked(s) && (canDelete || (s.submitted_by === profile?.id && FIXABLE.includes(s.status)));

  async function remove(s) {
    const extra = s.status === "approved" ? " It is approved, so the indicator value it created will be removed too." : "";
    if (!ask(`Delete this submission from ${new Date(s.created_at).toLocaleDateString()}?${extra}`)) return;
    setError(""); setNote("");
    const files = await filesOf("submission_id", s.id);
    const err = await removeRow("form_submissions", s.id);
    if (err) return setError(err);
    removeStored(files);
    loadSubs();
  }

  function startEdit(s) {
    setError(""); setNote("");
    setEditing({ sub: s, answers: { ...(s.answers || {}) }, response: "" });
  }
  const setAnswer = (id, v) => setEditing((e) => ({ ...e, answers: { ...e.answers, [id]: v } }));

  async function saveEdit() {
    const problem = validateAnswers(form.fields, editing.answers);
    if (problem) return setError(problem);
    const extra = editing.sub.status === "approved" ? " This submission is approved, so the linked indicator value will be updated too." : "";
    if (extra && !ask(`Save these changes?${extra}`)) return;
    setError(""); setSaving(true);
    let up;
    try {
      up = await uploadAnswerFiles(form.fields, editing.answers, { projectId: editing.sub.project_id, formId: form.id, submissionId: editing.sub.id });
    } catch (e) { setSaving(false); return setError(e.message); }
    const finalAnswers = visibleAnswers(form.fields, up.answers);
    // a returned submission goes back to the reviewer with a note on what changed; anything else keeps its status
    const err = editing.sub.status === "returned"
      ? await sendAgain("form_submissions", editing.sub.id, { answers: finalAnswers }, editing.response)
      : await changeRow("form_submissions", editing.sub.id, { answers: finalAnswers });
    if (err) { await discardFiles(up.uploaded); setSaving(false); return setError(err); }
    await discardFiles(droppedFiles(form.fields, editing.sub.answers || {}, finalAnswers)); // files taken out of the answers
    setSaving(false);
    setEditing(null);
    setNote(editing.sub.status === "returned" ? "Corrected and sent to the reviewer again." : "Changes saved.");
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
      const hay = [s.profiles?.full_name, s.projects?.code, ...(form?.fields || []).map((c) => answerText(c, s.answers?.[c.id]))].join(" ").toLowerCase();
      return hay.includes(q);
    });
  }, [subs, status, from, to, search, form]);

  const counts = useMemo(() => ({
    all: subs.length,
    submitted: subs.filter((s) => s.status === "submitted").length,
    approved: subs.filter((s) => s.status === "approved").length,
    returned: subs.filter((s) => s.status === "returned").length,
    rejected: subs.filter((s) => s.status === "rejected").length,
  }), [subs]);

  function exportCsv() {
    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const head = ["Submitted", "By", "Project", "Status", ...form.fields.map((c) => c.label)];
    const rows = shown.map((s) => [
      new Date(s.created_at).toLocaleString(), s.profiles?.full_name, s.projects?.code, s.status,
      ...form.fields.map((c) => answerText(c, s.answers?.[c.id])),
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
        {[["all", "Total", ""], ["submitted", "Awaiting review", "submitted"], ["returned", "Needs correction", "returned"], ["approved", "Approved", "approved"], ["rejected", "Rejected", "rejected"]].map(([k, label, val]) => (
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
                    <td>
                      <span className={"tag " + STATUS_CLASS(s.status)}>{STATUS_TEXT[s.status] || s.status}</span>
                      {isLocked(s) && <><br /><span className="tag" title="This reporting period is signed off">Locked period</span></>}
                      {(s.status === "returned" || s.status === "rejected") && s.review_note && <small className="rv-inline" title={s.review_note}>{s.reviewed_by_name ? `${s.reviewed_by_name}: ` : ""}{s.review_note}</small>}
                    </td>
                    {form.fields.map((c) => <td key={c.id} className={c.type === "number" ? "num" : ""}><AnswerView f={c} value={s.answers?.[c.id]} compact /></td>)}
                    <td className="act">{(canEdit(s) || canRemove(s)) && <RowActions onEdit={canEdit(s) ? () => startEdit(s) : undefined} onDelete={canRemove(s) ? () => remove(s) : undefined} />}</td>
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
              <span className={"tag " + STATUS_CLASS(editing.sub.status)}>{STATUS_TEXT[editing.sub.status] || editing.sub.status}</span>
            </div>
            {editing.sub.status === "returned" && (
              <div className="modal-body">
                <ReturnedNote by={editing.sub.reviewed_by_name} text={editing.sub.review_note} />
                <ReviewHistory events={events[editing.sub.id] || []} />
              </div>
            )}
            <div className="modal-body grid">
              {form.fields.filter((f) => isVisible(f, editing.answers, form.fields)).map((f) => {
                const Wrap = WIDE.includes(f.type) ? "div" : "label";
                return (
                  <Wrap key={f.id} className={"field" + (WIDE.includes(f.type) ? " wide" : "")}>
                    {f.label}{f.required && " *"}
                    <FieldInput f={f} rows={3} value={editing.answers[f.id]} onChange={(v) => setAnswer(f.id, v)} />
                  </Wrap>
                );
              })}
            </div>
            {editing.sub.status === "returned" && (
              <label className="field wide modal-body">What did you change? <small>(optional, the reviewer sees this)</small>
                <input value={editing.response} onChange={(e) => setEditing({ ...editing, response: e.target.value })} placeholder="For example: fixed the number of participants after checking the register." />
              </label>
            )}
            {editing.sub.status === "approved" && <p className="notice warn-note">This submission is approved. Saving will also update the indicator value it created.</p>}
            {error && <p className="error">{error}</p>}
            <div className="modal-foot">
              <button className="ghost" onClick={() => { setEditing(null); setError(""); }} disabled={saving}>Cancel</button>
              <button onClick={saveEdit} disabled={saving}>{saving ? "Saving…" : editing.sub.status === "returned" ? "Send corrected submission" : "Save changes"}</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
