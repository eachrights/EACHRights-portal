import { Fragment, useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { changeRow, removeRow, ask, explain } from "../lib/crud";
import RowActions from "../components/RowActions.jsx";
import IndicatorSetup from "../components/IndicatorSetup.jsx";
import BreakdownEditor from "../components/BreakdownEditor.jsx";
import BreakdownSummary from "../components/BreakdownSummary.jsx";
import { FileInput, FileLinks, isPending, uploadPending, discardFiles, linkFiles, filesOf, removeStored } from "../components/Evidence.jsx";
import { breakdownProblems, cleanBreakdown, describeBreakdown, dimSum, SEP } from "../lib/disaggregation";
import ReviewActions, { Flags } from "../components/ReviewActions.jsx";
import ReviewHistory, { ReturnedNote } from "../components/ReviewHistory.jsx";
import { reviewItem, sendAgain, loadEvents } from "../lib/review.js";
import { valueFlags, rangeProblem, entryDuplicate } from "../lib/quality.js";
import { useLocks } from "../lib/locks.js";
import { useProject } from "../lib/projectContext.jsx";
import { ChoosePrompt } from "../components/ProjectBar.jsx";

// Statuses an owner can still fix: a draft, something waiting, or something returned for correction. Rejected is final.
const FIXABLE = ["draft", "submitted", "returned"];
const STATUS_TEXT = { returned: "needs correction" };

export default function Indicators({ reviewer, profile, canManage, canDelete }) {
  const { projectId, project } = useProject();
  const [tab, setTab] = useState("data");
  const [indicators, setIndicators] = useState([]);
  const [values, setValues] = useState([]);
  const [form, setForm] = useState({ indicator_id: "", period: "", value: "", breakdown: {}, files: [], response: "" });
  const [events, setEvents] = useState({});   // value id -> review history
  const { lockOf, reloadLocks } = useLocks();
  const [evidence, setEvidence] = useState({}); // value id -> saved evidence rows
  const [removedEv, setRemovedEv] = useState([]); // evidence ids taken out while editing
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editId, setEditId] = useState(null);

  async function load() {
    if (!projectId) { setIndicators([]); setValues([]); setEvidence({}); setEvents({}); return; }
    // Only the chosen project's indicators, and the values entered for them.
    const i = await supabase.from("indicators").select("*, projects(code)").eq("project_id", projectId).order("name");
    const indIds = (i.data || []).map((x) => x.id);
    const v = indIds.length
      ? await supabase.from("indicator_values").select("*, indicators(name, unit, evidence_required, project_id, projects(code))").in("indicator_id", indIds).order("period", { ascending: false }).limit(100)
      : { data: [] };
    setIndicators(i.data || []); setValues(v.data || []);
    const ids = (v.data || []).map((x) => x.id);
    const grouped = {};
    if (ids.length) {
      const e = await supabase.from("evidence_files").select("id, path, name, size, mime, indicator_value_id").in("indicator_value_id", ids);
      (e.data || []).forEach((r) => { (grouped[r.indicator_value_id] ||= []).push(r); });
    }
    setEvidence(grouped);
    setEvents(await loadEvents("indicator_values", ids));
    reloadLocks();
  }
  useEffect(() => { reset(); load(); }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  const config = indicators.find((i) => i.id === form.indicator_id)?.disagg_config || [];
  const reset = () => { setForm({ indicator_id: "", period: "", value: "", breakdown: {}, files: [], response: "" }); setRemovedEv([]); setEditId(null); setError(""); };
  const editRow = values.find((v) => v.id === editId);
  async function submit() {
    setError("");
    const problems = breakdownProblems(config, form.breakdown, form.value);
    if (problems.length) return setError(problems.join(" "));
    const breakdown = cleanBreakdown(config, form.breakdown);
    const need = indicators.find((i) => i.id === form.indicator_id)?.evidence_required;
    const have = (editId ? (evidence[editId] || []).filter((r) => !removedEv.includes(r.id)).length : 0) + form.files.length;
    if (need && !have) return setError("This indicator requires evidence. Attach at least one file (attendance sheet, photo or report).");

    // Quality checks: a value outside the allowed range cannot be saved; unusual or repeated values need a second look.
    const ind = indicators.find((i) => i.id === form.indicator_id);
    const outside = rangeProblem(ind, form.value);
    if (outside) return setError(outside);
    const locked = lockOf(ind?.project_id, form.period);
    if (locked) return setError(`This reporting period is locked (signed off${locked.label ? `: ${locked.label}` : ""}). Ask the executive director or IT to unlock it first.`);
    if (!editId || editRow?.status !== "approved") {
      const { data: hist } = await supabase.from("indicator_values").select("id, indicator_id, value").eq("indicator_id", form.indicator_id).eq("status", "approved").limit(500);
      const warnings = valueFlags(ind, { id: editId, value: form.value }, hist || []).filter((f) => f.level === "warn").map((f) => f.text);
      const dup = await entryDuplicate({ indicator_id: form.indicator_id, period: form.period, value: form.value, excludeId: editId });
      if (dup) warnings.push(`There is already ${dup.status === "approved" ? "an approved" : "a waiting"} value of ${form.value} for this indicator and period.`);
      if (warnings.length && !ask(`Please check before you submit:\n\n- ${warnings.join("\n- ")}\n\nSubmit it anyway?`)) return;
    }
    setBusy(true);
    // Evidence goes up first; if saving the value then fails, the uploads are removed again.
    let saved = [];
    try {
      saved = await uploadPending(form.files, { projectId: indicators.find((i) => i.id === form.indicator_id)?.project_id, indicatorValueId: editId || null });
    } catch (e) { setBusy(false); return setError(e.message); }
    if (editId) {
      const row = values.find((v) => v.id === editId);
      // a corrected draft or returned value goes back to review (with a note on what changed); approvers' corrections keep the status
      const fields = { period: form.period, value: form.value, breakdown };
      const err = row.status === "returned" ? await sendAgain("indicator_values", editId, fields, form.response)
        : await changeRow("indicator_values", editId, { ...fields, ...(row.status === "draft" ? { status: "submitted" } : {}) });
      if (err) { await discardFiles(saved); setBusy(false); return setError(err); }
      await discardFiles((evidence[editId] || []).filter((r) => removedEv.includes(r.id)));
    } else {
      const { data, error } = await supabase.from("indicator_values").insert({ indicator_id: form.indicator_id, period: form.period, value: form.value, breakdown, status: "submitted" }).select("id").single();
      if (error) { await discardFiles(saved); setBusy(false); return setError(explain(error)); }
      await linkFiles(saved.map((x) => x.id), { indicator_value_id: data.id });
    }
    setBusy(false);
    reset(); load();
  }
  function edit(v) {
    setForm({ indicator_id: v.indicator_id, period: v.period, value: v.value, breakdown: v.breakdown || {}, files: [], response: "" });
    setRemovedEv([]); setEditId(v.id); setError(""); window.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function remove(v) {
    const warn = v.status === "approved" ? " It is approved, so the indicator's current value will change." : "";
    if (!ask(`Delete the value ${v.value} for ${v.indicators?.name || "this indicator"} (${v.period})?${warn}`)) return;
    const files = await filesOf("indicator_value_id", v.id);
    const err = await removeRow("indicator_values", v.id);
    if (err) return setError(err);
    removeStored(files);
    if (editId === v.id) reset();
    load();
  }
  async function decide(id, action, comment) {
    const err = await reviewItem("indicator_values", id, action, comment);
    if (!err) load();
    return err;
  }

  if (!projectId) return <section><h1>Indicators</h1><ChoosePrompt what="indicators" /></section>;

  return (
    <section key={projectId}>
      <h1>Indicators{project ? <small className="page-project"> · {project.code} {project.name}</small> : null}</h1>
      <div className="tabs">
        <button className={tab === "data" ? "on" : ""} onClick={() => setTab("data")}>Enter and review data</button>
        <button className={tab === "breakdown" ? "on" : ""} onClick={() => setTab("breakdown")}>Results by group</button>
        {canManage && <button className={tab === "setup" ? "on" : ""} onClick={() => setTab("setup")}>Manage indicators</button>}
      </div>
      {tab === "breakdown" && <BreakdownSummary indicators={indicators} />}
      {tab === "setup" && canManage && <IndicatorSetup canDelete={canDelete} projectId={projectId} />}
      {tab === "data" && <>
      <div className="card">
        {editId && <div className="editing-bar">Editing a value <button className="ghost" onClick={reset}>Cancel editing</button></div>}
        {editRow?.status === "returned" && <ReturnedNote by={editRow.reviewed_by_name} text={editRow.review_note} />}
        <div className="grid">
        <label>Indicator
          <select disabled={!!editId} value={form.indicator_id} onChange={(e) => setForm({ ...form, indicator_id: e.target.value })}>
            <option value="">Select indicator</option>
            {indicators.map((i) => <option key={i.id} value={i.id}>{i.projects?.code}: {i.name}</option>)}
          </select>
        </label>
        <label>Reporting period (first day)<input type="date" value={form.period} onChange={(e) => setForm({ ...form, period: e.target.value })} /></label>
        <label>Value<input type="number" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} /></label>
        {config.length > 0 && (
          <BreakdownEditor config={config} value={form.value} breakdown={form.breakdown}
            onChange={(b) => {
              const firstDim = config.find((d) => cleanBreakdown([d], b));
              setForm({ ...form, breakdown: b, ...(firstDim ? { value: dimSum(cleanBreakdown([firstDim], b)[firstDim.key]) } : {}) });
            }} />
        )}
        <div className="field wide">
          Evidence {indicators.find((i) => i.id === form.indicator_id)?.evidence_required ? "(required) *" : "(optional)"}
          <small>Attendance sheet, photos, report or other proof, so the reviewer can check the number.</small>
          {(() => {
            const existing = editId ? (evidence[editId] || []).filter((r) => !removedEv.includes(r.id)) : [];
            return (
              <FileInput max={5} files={[...existing, ...form.files]} onChange={(next) => {
                const kept = next.filter((x) => !isPending(x));
                setRemovedEv([...removedEv, ...existing.filter((r) => !kept.some((k) => k.id === r.id)).map((r) => r.id)]);
                setForm({ ...form, files: next.filter(isPending) });
              }} />
            );
          })()}
        </div>
        {editRow?.status === "returned" && (
          <label className="field wide">What did you change? <small>(optional, the reviewer sees this)</small>
            <input value={form.response} onChange={(e) => setForm({ ...form, response: e.target.value })} placeholder="For example: corrected the total after checking the attendance sheet." />
          </label>
        )}
        {(() => { const bad = rangeProblem(indicators.find((i) => i.id === form.indicator_id), form.value); return bad ? <p className="error wide">{bad}</p> : null; })()}
        <button onClick={submit} disabled={busy || !form.indicator_id || !form.period || form.value === ""}>{busy ? "Saving…" : editRow?.status === "returned" ? "Send corrected value" : editId ? "Save changes" : "Submit for review"}</button>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      <table className="list-table">
        <thead><tr><th>Project</th><th>Indicator</th><th>Period</th><th>Value</th><th>Evidence</th><th>Status</th><th></th></tr></thead>
        <tbody>
          {values.map((v) => {
            const lock = lockOf(v.indicators?.project_id, v.period);
            const mine = v.entered_by === profile?.id;
            const canFix = !lock && ((mine && FIXABLE.includes(v.status)) || reviewer);
            const canRemove = !lock && ((mine && [...FIXABLE, "rejected"].includes(v.status)) || reviewer);
            const hist = events[v.id] || [];
            const flags = reviewer && v.status === "submitted" ? (() => {
              const f = valueFlags({ ...v.indicators, ...indicators.find((i) => i.id === v.indicator_id) }, v, []);
              if (v.indicators?.evidence_required && !evidence[v.id]?.length) f.push({ level: "error", text: "This indicator requires evidence and none is attached." });
              return f;
            })() : [];
            return (
              <Fragment key={v.id}>
                <tr className={v.status === "returned" ? "needs-fix" : ""}>
                  <td>{v.indicators?.projects?.code}</td>
                  <td>{v.indicators?.name}</td>
                  <td>{v.period}{lock && <><br /><span className="tag" title={`Signed off${lock.locked_by_name ? ` by ${lock.locked_by_name}` : ""}`}>Locked period</span></>}</td>
                  <td>{v.value} <small>{v.indicators?.unit}</small>
                    {v.breakdown && (
                      <details><summary><small>Breakdown</small></summary>
                        {describeBreakdown(indicators.find((i) => i.id === v.indicator_id)?.disagg_config || [], v.breakdown).map((d) => (
                          <small key={d.label} style={{ display: "block" }}><strong>{d.label}:</strong> {d.parts.map(([o, n]) => `${o.split(SEP).join(" / ")} ${n}`).join(", ")}</small>
                        ))}
                      </details>
                    )}
                  </td>
                  <td><FileLinks files={evidence[v.id]} /></td>
                  <td>
                    <span className={"tag " + (v.status === "submitted" ? "pending" : v.status)}>{STATUS_TEXT[v.status] || v.status}</span>
                    {(v.status === "returned" || v.status === "rejected") && <ReturnedNote by={v.reviewed_by_name} text={v.review_note} rejected={v.status === "rejected"} />}
                    <ReviewHistory events={hist} title="History" />
                  </td>
                  <td>{(canFix || canRemove) && <RowActions onEdit={canFix ? () => edit(v) : undefined} onDelete={canRemove ? () => remove(v) : undefined} />}</td>
                </tr>
                {reviewer && v.status === "submitted" && !lock && (
                  <tr className="review-row">
                    <td colSpan={7}>
                      <Flags flags={flags} />
                      <ReviewActions onDecide={(a, c) => decide(v.id, a, c)} blockApprove={flags.find((f) => f.level === "error")?.text || ""} warnApprove={flags.filter((f) => f.level === "warn").map((f) => f.text).join("\n")} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      </>}
    </section>
  );
}
