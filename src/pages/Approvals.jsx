import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";
import Portfolio from "./Portfolio.jsx";
import { AnswerView, isVisible, cleanRows } from "./Forms.jsx";
import { FileLinks } from "../components/Evidence.jsx";
import ReviewActions, { Flags } from "../components/ReviewActions.jsx";
import ReviewHistory from "../components/ReviewHistory.jsx";
import PeriodLocks from "../components/PeriodLocks.jsx";
import { reviewItem, loadEvents } from "../lib/review.js";
import { valueFlags, findValueDuplicates, findSubmissionDuplicates, dupText } from "../lib/quality.js";
import { fetchAll } from "../lib/reports.js";
import { breakdownFromAnswers, describeBreakdown, SEP } from "../lib/disaggregation.js";

const monthStart = (iso) => { const d = new Date(iso); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`; };

// Everything waiting for a decision. Each item shows what looks wrong (outside the allowed range, unusually high,
// possible duplicate, evidence missing) so the reviewer can approve, return it for correction with a comment, or reject it.
import { useProject } from "../lib/projectContext.jsx";
export default function Approvals({ approver, canSeeCosts, canLock, canUnlock }) {
  const { projectId } = useProject();
  const [tab, setTab] = useState(approver ? "review" : "portfolio");
  const [values, setValues] = useState([]);
  const [subs, setSubs] = useState([]);
  const [inds, setInds] = useState({});
  const [history, setHistory] = useState([]);       // approved values of the indicators involved, for "unusual value" checks
  const [evidence, setEvidence] = useState({});     // indicator value id -> files
  const [dups, setDups] = useState({});             // row id -> possible duplicates
  const [events, setEvents] = useState({});         // row id -> review history
  const [locked, setLocked] = useState([]);
  const [error, setError] = useState("");

  async function load() {
    if (!approver) return;
    const [v, s, i, lk] = await Promise.all([
      supabase.from("indicator_values").select("*, indicators(code, name, unit, target, aggregation, min_value, max_value, evidence_required, project_id, projects(code)), profiles(full_name)").eq("status", "submitted").order("period"),
      supabase.from("form_submissions").select("*, forms(*, projects(code)), profiles(full_name)").eq("status", "submitted").order("created_at"),
      supabase.from("indicators").select("id, code, name, unit, target, aggregation, min_value, max_value, project_id, disagg_config"),
      supabase.from("reporting_periods").select("project_id, period_start, period_end").eq("status", "locked"),
    ]);
    if (v.error || s.error) setError(v.error?.message || s.error?.message || "");
    const vals = (v.data || []).filter((x) => !projectId || x.indicators?.project_id === projectId);
    const subm = (s.data || []).filter((x) => !projectId || (x.project_id || x.forms?.project_id) === projectId);
    setValues(vals); setSubs(subm); setLocked(lk.data || []);
    const indMap = Object.fromEntries((i.data || []).map((x) => [x.id, x]));
    setInds(indMap);

    // files attached to the values, history for unusual-value checks, possible duplicates and earlier review steps
    const ids = vals.map((x) => x.id);
    const grouped = {};
    if (ids.length) {
      const e = await supabase.from("evidence_files").select("id, path, name, size, indicator_value_id").in("indicator_value_id", ids);
      (e.data || []).forEach((r) => { (grouped[r.indicator_value_id] ||= []).push(r); });
    }
    setEvidence(grouped);
    const involved = [...new Set([...vals.map((x) => x.indicator_id), ...subm.map((x) => x.forms?.indicator_id).filter(Boolean)])];
    const hist = involved.length ? await fetchAll(() => supabase.from("indicator_values").select("id, indicator_id, period, value").eq("status", "approved").in("indicator_id", involved).order("id")).catch(() => []) : [];
    setHistory(hist);
    const [dv, ds, ev, es] = await Promise.all([
      findValueDuplicates(ids), findSubmissionDuplicates(subm.map((x) => x.id)),
      loadEvents("indicator_values", ids), loadEvents("form_submissions", subm.map((x) => x.id)),
    ]);
    setDups({ ...dv, ...ds }); setEvents({ ...ev, ...es });
  }
  useEffect(() => { load(); }, [approver, projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  const isLocked = (projectId, day) => locked.some((l) => l.project_id === projectId && String(day).slice(0, 10) >= l.period_start && String(day).slice(0, 10) <= l.period_end);

  async function decide(table, id, action, comment) {
    setError("");
    const err = await reviewItem(table, id, action, comment);
    if (!err) load();
    return err;
  }

  // ---- one indicator value ----
  function valueCard(v) {
    const ind = v.indicators || {};
    const flags = valueFlags({ ...ind, id: v.indicator_id }, v, history);
    const files = evidence[v.id] || [];
    if (ind.evidence_required && !files.length) flags.push({ level: "error", code: "evidence", text: "This indicator requires evidence and none is attached." });
    if (dups[v.id]?.length) flags.push({ level: "warn", code: "duplicate", text: dupText(dups[v.id]) + " Same indicator, period and number." });
    const lock = isLocked(ind.project_id, v.period);
    if (lock) flags.push({ level: "error", code: "locked", text: "This reporting period is locked, so this value cannot be approved or changed. Ask the executive director or IT to unlock it." });
    const block = flags.find((f) => f.level === "error");
    const warn = flags.filter((f) => f.level === "warn").map((f) => f.text).join("\n");
    const hist = events[v.id] || [];
    const again = hist.filter((e) => e.action === "resubmitted").at(-1);
    return (
      <div className="card review-card" key={v.id}>
        <div className="rv-head">
          <div>
            <strong>{ind.code ? `${ind.code} ` : ""}{ind.name}</strong>{ind.projects?.code ? <small> · {ind.projects.code}</small> : null}<br />
            <small>Period {v.period} · entered by {v.profiles?.full_name || "unknown"}</small>
          </div>
          <div className="rv-value">{Number(v.value).toLocaleString()} <small>{ind.unit}</small></div>
        </div>
        {again?.comment && <p className="rv-response"><b>{again.actor_name || "The person"} says they corrected it:</b> {again.comment}</p>}
        <p className="rv-evidence">{files.length ? <><small>Evidence: </small><FileLinks files={files} /></> : <small>{ind.evidence_required ? "Evidence required, none attached" : "No evidence attached"}</small>}</p>
        <Flags flags={flags} />
        <ReviewHistory events={hist} />
        <ReviewActions onDecide={(a, c) => decide("indicator_values", v.id, a, c)} blockApprove={block ? block.text : ""} warnApprove={warn} />
      </div>
    );
  }

  // ---- one form submission ----
  function submissionCard(s) {
    const form = s.forms || {};
    const ind = inds[form.indicator_id];
    const d = new Date(s.created_at);
    const period = monthStart(s.created_at);
    const feeder = (form.fields || []).find((q) => q.id === form.value_field_id);
    const fed = ind && form.value_field_id ? (feeder?.type === "repeat" ? cleanRows(feeder, s.answers?.[feeder.id]).length : s.answers?.[form.value_field_id]) : null;
    const flags = [];
    if (ind && fed !== null && fed !== "" && fed !== undefined && !Number.isNaN(Number(fed))) flags.push(...valueFlags(ind, { value: fed }, history));
    if (dups[s.id]?.length) flags.push({ level: "warn", code: "duplicate", text: dupText(dups[s.id]) + " Same form and exactly the same answers." });
    if (ind && isLocked(ind.project_id, period)) flags.push({ level: "error", code: "locked", text: "This reporting period is locked, so this submission cannot be approved. Ask the executive director or IT to unlock it." });
    else if (s.project_id && isLocked(s.project_id, s.created_at)) flags.push({ level: "error", code: "locked", text: "This reporting period is locked, so this submission cannot be approved. Ask the executive director or IT to unlock it." });
    const block = flags.find((f) => f.level === "error");
    const warn = flags.filter((f) => f.level === "warn").map((f) => f.text).join("\n");
    const hist = events[s.id] || [];
    const again = hist.filter((e) => e.action === "resubmitted").at(-1);
    // what approving will record as the breakdown (same rules as the database)
    const bd = ind && form.breakdown_map && Object.keys(form.breakdown_map).length ? breakdownFromAnswers(form, ind, s.answers || {}) : null;
    return (
      <div className="card review-card" key={s.id}>
        <p>
          <strong>{form.title}</strong>{form.projects?.code ? ` (${form.projects.code})` : ""}<br />
          <small>Submitted by {s.profiles?.full_name || "unknown"} on {d.toLocaleDateString()}</small>
        </p>
        {again?.comment && <p className="rv-response"><b>{again.actor_name || "The person"} says they corrected it:</b> {again.comment}</p>}
        <table>
          <thead><tr><th>Question</th><th>Answer</th></tr></thead>
          <tbody>
            {(form.fields || []).filter((f) => isVisible(f, s.answers || {}, form.fields)).map((f) => (
              <tr key={f.id}><td>{f.label}</td><td><AnswerView f={f} value={s.answers?.[f.id]} /></td></tr>
            ))}
          </tbody>
        </table>
        {ind && <p className="notice warn-note">Approving adds {fed ?? "no value"} to {ind.code ? `${ind.code}: ` : ""}{ind.name} for the period starting {period}.</p>}
        {bd?.breakdown && (
          <div className="notice">
            <strong>Breakdown that will be recorded</strong>
            {describeBreakdown(ind.disagg_config, bd.breakdown).map((d) => (
              <small key={d.label} style={{ display: "block" }}><strong>{d.label}:</strong> {d.parts.map(([o, n]) => `${o.split(SEP).join(" / ")} ${n}`).join(", ")}</small>
            ))}
          </div>
        )}
        {bd && bd.skipped.length > 0 && <p className="notice warn-note">No breakdown will be recorded for {bd.skipped.join(", ")}: the groups cannot add up to the value (for example the group numbers add up to more than the total).</p>}
        <Flags flags={flags} />
        <ReviewHistory events={hist} />
        <ReviewActions onDecide={(a, c) => decide("form_submissions", s.id, a, c)} blockApprove={block ? block.text : ""} warnApprove={warn} />
      </div>
    );
  }

  const waiting = values.length + subs.length;
  const flagged = useMemo(() => Object.keys(dups).length, [dups]);

  return (
    <section>
      <h1>Approvals and portfolio</h1>
      {!approver && !canSeeCosts && <p className="empty">Approvals and the portfolio view are available to managers, the executive director, and finance.</p>}

      {(approver || canSeeCosts) && (
        <div className="tabs">
          {approver && <button className={tab === "review" ? "on" : ""} onClick={() => setTab("review")}>Waiting for review{waiting ? ` (${waiting})` : ""}</button>}
          {approver && <button className={tab === "periods" ? "on" : ""} onClick={() => setTab("periods")}>Reporting periods</button>}
          {canSeeCosts && <button className={tab === "portfolio" ? "on" : ""} onClick={() => setTab("portfolio")}>Portfolio</button>}
        </div>
      )}

      {approver && tab === "review" && (
        <>
          <p><small>Approve what is correct. If something can be fixed, return it with a comment: the person is told, corrects it and sends it again, and you see what they changed. Reject only what should not count at all. Approving a submission from a form that feeds an indicator adds its value to that indicator automatically.</small></p>
          {error && <p className="error">{error}</p>}
          {waiting === 0 && <p className="empty">Nothing is waiting for review.</p>}
          {flagged > 0 && <p className="notice warn-note">{flagged} item{flagged === 1 ? "" : "s"} below look{flagged === 1 ? "s" : ""} like a possible duplicate.</p>}
          {values.length > 0 && <><h3>Indicator values</h3>{values.map(valueCard)}</>}
          {subs.length > 0 && <><h3>Form submissions</h3>{subs.map(submissionCard)}</>}
        </>
      )}

      {approver && tab === "periods" && <PeriodLocks canLock={canLock} canUnlock={canUnlock} />}

      {canSeeCosts && tab === "portfolio" && (
        <>
          <h3>Portfolio</h3>
          <Portfolio />
        </>
      )}
    </section>
  );
}
