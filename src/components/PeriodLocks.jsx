import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";
import { explain } from "../lib/crud";
import { listPeriods, periodMonthsFor, fmtDay, inPeriod } from "../lib/periods.js";
import { fetchAll } from "../lib/reports.js";

// Sign off a reporting period and lock it. A locked period cannot change: no value or submission in it can be added,
// edited, approved or deleted until the executive director or IT unlocks it and gives a reason. Reports built from a locked
// period are reports from signed-off data.
export default function PeriodLocks({ canLock, canUnlock }) {
  const [projects, setProjects] = useState([]);
  const [donors, setDonors] = useState([]);
  const [projectId, setProjectId] = useState("");
  const [rows, setRows] = useState([]);          // reporting_periods of the project
  const [work, setWork] = useState({ values: [], subs: [] });
  const [open, setOpen] = useState(null);        // { id, kind: "lock" | "unlock", text }
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    Promise.all([
      supabase.from("projects").select("id, code, name, start_date, end_date, donor_id, reporting_frequency").order("code"),
      supabase.from("donors").select("id, period_months"),
    ]).then(([p, d]) => {
      const list = (p.data || []).filter((x) => x.start_date);
      setProjects(list); setDonors(d.data || []);
      if (list.length) setProjectId(list[0].id);
    });
  }, []);

  const project = projects.find((p) => p.id === projectId);
  const periods = useMemo(() => (project ? listPeriods(project, periodMonthsFor(project, donors)) : []), [project, donors]);

  async function load() {
    if (!projectId) return;
    const [r, v, s] = await Promise.all([
      supabase.from("reporting_periods").select("*").eq("project_id", projectId),
      fetchAll(() => supabase.from("indicator_values").select("id, period, status, indicators!inner(project_id)").eq("indicators.project_id", projectId).order("id")).catch(() => []),
      fetchAll(() => supabase.from("form_submissions").select("id, created_at, status").eq("project_id", projectId).order("id")).catch(() => []),
    ]);
    setRows(r.data || []); setWork({ values: v, subs: s });
  }
  useEffect(() => { setOpen(null); setMsg(null); load(); }, [projectId]);

  const stored = (p) => rows.find((r) => r.period_start === p.start);
  const counts = (p) => {
    const vs = work.values.filter((v) => inPeriod(v.period, p));
    const ss = work.subs.filter((s) => inPeriod(s.created_at, p));
    const n = (list, st) => list.filter((x) => st.includes(x.status)).length;
    return { approved: n(vs, ["approved"]) + n(ss, ["approved"]), waiting: n(vs, ["submitted"]) + n(ss, ["submitted"]), returned: n(vs, ["returned"]) + n(ss, ["returned"]) };
  };

  async function act() {
    setBusy(true); setMsg(null);
    const p = periods.find((x) => x.n === open.n);
    const { error } = open.kind === "lock"
      ? await supabase.rpc("lock_period", { p_project: projectId, p_start: p.start, p_end: p.end, p_label: p.label, p_note: open.text || null })
      : await supabase.rpc("unlock_period", { p_id: stored(p).id, p_reason: open.text });
    setBusy(false);
    if (error) return setMsg({ type: "error", text: explain(error) });
    setMsg({ type: "ok", text: open.kind === "lock" ? `${p.label} is signed off and locked.` : `${p.label} is unlocked. Changes are allowed again until it is locked.` });
    setOpen(null); load();
  }

  return (
    <div>
      <p><small>Lock a period once its data has been reviewed. Nothing in a locked period can be added, changed, approved or deleted, so the numbers you report to the donor stay the numbers you signed off. {canLock ? "" : "Only the M&E manager or the executive director can lock a period. "}Only the executive director or IT can unlock one, and must give a reason.</small></p>
      {projects.length === 0 && <p className="empty">No project with a start date yet. Periods are counted from the project start date.</p>}
      {projects.length > 0 && (
        <label className="inline-select">Project
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>{projects.map((p) => <option key={p.id} value={p.id}>{p.code} {p.name}</option>)}</select>
        </label>
      )}
      {msg && <p className={msg.type === "ok" ? "notice" : "error"}>{msg.text}</p>}
      <div className="scroll">
        <table className="period-table">
          <thead><tr><th>Period</th><th>Dates</th><th>Approved</th><th>Waiting</th><th>Returned</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {periods.map((p) => {
              const r = stored(p), c = counts(p), locked = r?.status === "locked";
              return (
                <tr key={p.n} className={locked ? "is-locked" : ""}>
                  <td><strong>{p.label}</strong></td>
                  <td className="nowrap">{fmtDay(p.start)} to {fmtDay(p.end)}</td>
                  <td className="num">{c.approved}</td><td className="num">{c.waiting}</td><td className="num">{c.returned}</td>
                  <td>
                    {locked
                      ? <><span className="tag approved">Locked</span><br /><small>{r.locked_by_name ? `by ${r.locked_by_name}, ` : ""}{new Date(r.locked_at).toLocaleDateString()}{r.signoff_note ? ` · ${r.signoff_note}` : ""}</small></>
                      : <><span className="tag">Open</span>{r?.unlock_reason && <><br /><small>Unlocked{r.unlocked_by_name ? ` by ${r.unlocked_by_name}` : ""}: {r.unlock_reason}</small></>}</>}
                  </td>
                  <td>
                    {!locked && canLock && <button className="ghost" disabled={c.waiting + c.returned > 0} title={c.waiting + c.returned > 0 ? "Review the waiting and returned items first." : ""} onClick={() => setOpen({ n: p.n, kind: "lock", text: "" })}>Sign off and lock</button>}
                    {locked && canUnlock && <button className="ghost" onClick={() => setOpen({ n: p.n, kind: "unlock", text: "" })}>Unlock</button>}
                  </td>
                </tr>
              );
            })}
            {periods.length === 0 && projects.length > 0 && <tr><td className="empty" colSpan={7}>No periods yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {open && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>{open.kind === "lock" ? `Sign off and lock Period ${open.n}` : `Unlock Period ${open.n}`}</h3>
          <label>{open.kind === "lock" ? "Sign-off note (optional)" : "Reason for unlocking (required)"}
            <textarea rows={2} value={open.text} onChange={(e) => setOpen({ ...open, text: e.target.value })}
              placeholder={open.kind === "lock" ? "For example: reviewed against attendance sheets, signed off by the M&E manager." : "For example: donor asked us to correct the number of trained paralegals."} />
          </label>
          <div className="row">
            <button onClick={act} disabled={busy || (open.kind === "unlock" && !open.text.trim())}>{busy ? "Saving…" : open.kind === "lock" ? "Lock this period" : "Unlock this period"}</button>
            <button className="ghost" onClick={() => setOpen(null)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
