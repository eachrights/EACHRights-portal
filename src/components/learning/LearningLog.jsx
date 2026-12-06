import { useState } from "react";
import { THEMES, KIND, LEARNING_STATUS, OUTCOME, fmtDate, followUpLate } from "../../lib/risks.js";

// Every lesson and decision, newest first, with filters. Open one to read it, follow it up or record the outcome.
export default function LearningLog({ entries, projects, perms, onOpen }) {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [theme, setTheme] = useState("");
  const [status, setStatus] = useState("");
  const proj = (id) => (id ? projects.find((p) => p.id === id)?.code || "—" : "Organisation");

  const decisions = entries.filter((e) => e.kind === "decision");
  const reviewed = decisions.filter((e) => e.status === "reviewed" && ["worked", "partly", "did_not_work"].includes(e.outcome_result));
  const worked = reviewed.filter((e) => e.outcome_result === "worked").length;
  const ql = q.trim().toLowerCase();
  const list = entries
    .filter((e) => (!kind || e.kind === kind) && (!theme || e.theme === theme) && (!status || e.status === status))
    .filter((e) => !ql || `${e.ref_no} ${e.title} ${e.context} ${e.lesson || ""} ${e.decision || ""}`.toLowerCase().includes(ql));

  const tile = (n, l) => <div className="stat" key={l}><span className="stat-n">{n}</span><span className="stat-l">{l}</span></div>;
  return (
    <div>
      <div className="data-stats">
        {tile(entries.length - decisions.length, "Lessons")}{tile(decisions.length, "Decisions")}
        {tile(decisions.filter((e) => e.status === "proposed").length, "Decisions awaiting agreement")}
        {tile(entries.filter(followUpLate).length, "Follow-ups overdue")}
        {tile(reviewed.length ? `${worked} of ${reviewed.length}` : "—", "Reviewed decisions that worked")}
      </div>
      <div className="data-toolbar">
        <label className="grow">Search<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Reference (LL-0001), title or text" /></label>
        <label>Type<select value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All</option>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}s</option>)}</select></label>
        <label>Theme<select value={theme} onChange={(e) => setTheme(e.target.value)}><option value="">All</option>{THEMES.map((t) => <option key={t}>{t}</option>)}</select></label>
        <label>Status<select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{Object.entries(LEARNING_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      </div>
      <div className="data-card"><div className="data-scroll"><table className="data-table">
        <thead><tr><th>Ref</th><th>Date</th><th>Type</th><th>Entry</th><th>Project</th><th>Status</th><th>Follow-up</th><th></th></tr></thead>
        <tbody>
          {list.length === 0 && <tr><td colSpan="8" className="empty">{entries.length ? "Nothing matches." : "Nothing recorded yet."}</td></tr>}
          {list.map((e) => { const late = followUpLate(e); return (
            <tr key={e.id}>
              <td className="nowrap">{e.ref_no}</td><td className="nowrap">{fmtDate(e.entry_date)}</td><td>{KIND[e.kind]}</td>
              <td>{e.title}<br /><small>{e.theme}{e.for_reports ? "" : " · internal"}</small></td>
              <td>{proj(e.project_id)}</td>
              <td><span className="chip-soft">{LEARNING_STATUS[e.status]}</span>{e.outcome_result && <><br /><small>{OUTCOME[e.outcome_result]}</small></>}</td>
              <td className={"nowrap" + (late ? " overdue" : "")}>{e.follow_up_due ? `${fmtDate(e.follow_up_due)}${late ? " (overdue)" : ""}` : "—"}</td>
              <td className="act"><button type="button" className="ghost" onClick={() => onOpen(e)}>{perms.manage ? "Open" : "Read"}</button></td>
            </tr>
          ); })}
        </tbody></table></div></div>
    </div>
  );
}
