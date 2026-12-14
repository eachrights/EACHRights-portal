import { useCallback, useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { explain, ask } from "../lib/crud";
import ObjectivesPanel from "../components/appraisal/ObjectivesPanel.jsx";
import ReviewPanel from "../components/appraisal/ReviewPanel.jsx";
import {
  QUARTERS, ANNUAL, STATUS_LABEL, STATUS_TAG, OBJECTIVES_LABEL, reviewName, reviewScore, annualScore, currentQuarter, overdue, finalRating,
} from "../lib/appraisal";

const SETUP_HINT = "Appraisals are not set up yet. Run supabase/schema_v43.sql in the Supabase SQL Editor.";
const missingTable = (e) => !!e && /does not exist|schema cache|permission denied/i.test(e.message || "");
const fmt = (d) => new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

// ---- one person's appraisal -----------------------------------------------------------------------------------------
function AppraisalDetail({ appraisalId, cycle, competencies, me, isED, people, onChanged, onClose }) {
  const [d, setD] = useState(null);
  const [tab, setTab] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    const a = await supabase.from("appraisals").select("*").eq("id", appraisalId).maybeSingle();
    if (!a.data) { setD({ gone: true }); return; }
    const [o, r, ev] = await Promise.all([
      supabase.from("appraisal_objectives").select("*").eq("appraisal_id", appraisalId).order("sort").order("id"),
      supabase.from("appraisal_reviews").select("*").eq("appraisal_id", appraisalId).order("quarter"),
      supabase.from("appraisal_events").select("*").eq("appraisal_id", appraisalId).order("at", { ascending: false }),
    ]);
    const ids = (r.data || []).map((x) => x.id);
    const [n, s] = ids.length ? await Promise.all([
      supabase.from("appraisal_notes").select("*").in("review_id", ids),
      supabase.from("appraisal_scores").select("*").in("review_id", ids),
    ]) : [{ data: [] }, { data: [] }];
    setD({ a: a.data, objectives: o.data || [], reviews: r.data || [], notes: n.data || [], scores: s.data || [], events: ev.data || [] });
  }, [appraisalId]);
  useEffect(() => { setD(null); setTab(null); load(); }, [load]);

  if (!d) return <p className="loading">Loading…</p>;
  if (d.gone) return <p>This appraisal is not available.{onClose && <> <button className="ghost" onClick={onClose}>Back</button></>}</p>;
  const { a, objectives, reviews, notes, scores, events } = d;
  const role = a.staff_id === me.id ? "staff" : a.supervisor_id === me.id ? "supervisor" : "viewer";
  const active = tab || (a.objectives_status !== "agreed" ? "objectives" : String(Math.min(Math.max(currentQuarter(cycle), 1), ANNUAL)));
  const review = /^\d$/.test(active) ? reviews.find((r) => r.quarter === Number(active)) : null;
  const acts = competencies.filter((c) => c.active);

  const run = async (fn) => {
    setBusy(true); setErr("");
    const msg = await fn();
    setBusy(false);
    if (msg) setErr(msg);
    await load(); onChanged();
    return msg;
  };
  const rpc = async (fn, args) => { const { error } = await supabase.rpc(fn, args); return error ? explain(error) : null; };

  // objectives
  const saveObjective = (o) => run(async () => {
    const row = { title: o.title, description: o.description, measure: o.measure, weight: o.weight };
    const { error } = o.id ? await supabase.from("appraisal_objectives").update(row).eq("id", o.id)
      : await supabase.from("appraisal_objectives").insert({ ...row, appraisal_id: a.id, sort: Math.max(-1, ...objectives.map((x) => x.sort || 0)) + 1 });
    return error ? explain(error) : null;
  });
  const deleteObjective = (o) => ask(`Delete the objective "${o.title}"?`) && run(async () => { const { error } = await supabase.from("appraisal_objectives").delete().eq("id", o.id); return error ? explain(error) : null; });
  const objectivesAct = (what) => {
    if (what === "submit") return run(() => rpc("appraisal_submit_objectives", { p_appraisal: a.id }));
    if (what === "agree") return run(() => rpc("appraisal_decide_objectives", { p_appraisal: a.id, p_agree: true }));
    const note = window.prompt("What needs to change? This is shown to the staff member.");
    if (note === null) return null;
    return run(() => rpc("appraisal_decide_objectives", { p_appraisal: a.id, p_agree: false, p_note: note }));
  };

  // a review: save one side's words and scores, then optionally take the next step
  async function saveSide(rv, side, draft) {
    const text = (k) => (draft[k] || "").trim() || null;
    const row = { highlights: text("highlights"), challenges: text("challenges"), support: text("support"), development: text("development"), summary: text("summary"), updated_at: new Date().toISOString() };
    const had = notes.find((n) => n.review_id === rv.id && n.side === side);
    const ops = [had ? supabase.from("appraisal_notes").update(row).eq("id", had.id) : supabase.from("appraisal_notes").insert({ ...row, review_id: rv.id, side })];
    for (const [key, v] of Object.entries(draft.scores || {})) {
      const [kind, id] = [key[0], key.slice(2)];
      const old = scores.find((s) => s.review_id === rv.id && s.side === side && (kind === "o" ? s.objective_id === id : s.competency_id === id));
      if (!v.score) { if (old) ops.push(supabase.from("appraisal_scores").delete().eq("id", old.id)); continue; }
      const fields = { score: Number(v.score), note: (v.note || "").trim() || null };
      if (old) { if (old.score !== fields.score || (old.note || null) !== fields.note) ops.push(supabase.from("appraisal_scores").update(fields).eq("id", old.id)); }
      else ops.push(supabase.from("appraisal_scores").insert({ ...fields, review_id: rv.id, side, [kind === "o" ? "objective_id" : "competency_id"]: id }));
    }
    const res = await Promise.all(ops);
    const bad = res.find((x) => x.error);
    return bad ? explain(bad.error) : null;
  }
  const reviewSave = (rv) => (side, draft) => run(() => saveSide(rv, side, draft));
  const reviewAct = (rv) => (what, x = {}) => {
    if (what === "submit") return run(async () => (await saveSide(rv, "self", x.draft)) || rpc("appraisal_submit_review", { p_review: rv.id }));
    if (what === "complete") return run(async () => (await saveSide(rv, "supervisor", x.draft)) || rpc("appraisal_complete_review", { p_review: rv.id }));
    if (what === "return") { const note = window.prompt(`What needs to change? ${a.staff_name || "The staff member"} will see this.`); return note === null ? null : run(() => rpc("appraisal_return_review", { p_review: rv.id, p_note: note })); }
    if (what === "acknowledge") return run(() => rpc("appraisal_acknowledge", { p_review: rv.id, p_comment: x.comment || null }));
    if (what === "endorse") return run(() => rpc("appraisal_endorse", { p_appraisal: a.id, p_comment: x.comment || null, p_label: x.label || null }));
    if (what === "reopen") { const why = window.prompt("Why is this review being reopened? The reason is kept on record."); return why === null ? null : run(() => rpc("appraisal_reopen", { p_review: rv.id, p_reason: why })); }
    return null;
  };

  // the annual page's quarter table
  const quarterSummary = (() => {
    const list = QUARTERS.map((q) => {
      const rv = reviews.find((r) => r.quarter === q);
      const done = rv && (rv.status === "reviewed" || rv.status === "acknowledged");
      return { q, status: rv ? rv.status : "open", score: done ? reviewScore({ objectives, competencies: acts, scores: scores.filter((s) => s.review_id === rv.id), objectivesWeight: cycle.objectives_weight }) : null };
    });
    return { quarters: list, annual: annualScore(list.map((x) => x.score)) };
  })();

  const who = (e) => (e.actor_id === a.staff_id ? a.staff_name : e.actor_id === a.supervisor_id ? a.supervisor_name : "Executive director");
  const tabs = [["objectives", "Objectives", a.objectives_status === "agreed" ? "approved" : a.objectives_status === "submitted" ? "pending" : ""],
    ...reviews.map((r) => [String(r.quarter), reviewName(r.quarter), STATUS_TAG[r.status], overdue(r, cycle)]), ["history", "History", ""]];

  return (
    <div className="appr-detail">
      {onClose && <p className="row"><button type="button" className="ghost" onClick={onClose}>Back to list</button></p>}
      <h3>{a.staff_name}</h3>
      <p>
        <small>Supervisor: <strong>{a.supervisor_name || "None"}</strong> · {cycle.name}{finalRating(a) ? <> · Rating: <strong>{finalRating(a)}</strong></> : null}</small>
        {isED && people.length > 0 && <>{" "}<select aria-label="Change supervisor" value="" onChange={(e) => e.target.value && ask(`Make ${people.find((p) => p.id === e.target.value)?.full_name} the supervisor for ${a.staff_name}?`) && run(() => rpc("appraisal_reassign", { p_appraisal: a.id, p_supervisor: e.target.value }))}>
          <option value="">Change supervisor…</option>{people.filter((p) => p.id !== a.staff_id).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></>}
      </p>
      <div className="tabs" role="tablist">
        {tabs.map(([id, label, tag, late]) => (
          <button key={id} role="tab" aria-selected={active === id} className={active === id ? "on" : ""} onClick={() => { setTab(id); setErr(""); }}>
            {label}{tag === "approved" && " ✓"}{late && <span className="tag rejected" style={{ marginLeft: ".35rem" }}>!</span>}
          </button>
        ))}
      </div>

      {active === "objectives" && <ObjectivesPanel appraisal={a} cycle={cycle} objectives={objectives} role={role} busy={busy} error={err} onSave={saveObjective} onDelete={deleteObjective} onAct={objectivesAct} />}
      {review && (
        <ReviewPanel key={review.id} review={review} appraisal={a} cycle={cycle} objectives={objectives} competencies={acts} role={role} isED={isED}
          notes={notes.filter((n) => n.review_id === review.id)} scores={scores.filter((s) => s.review_id === review.id)} quarterSummary={quarterSummary}
          busy={busy} error={err} onSave={reviewSave(review)} onAct={reviewAct(review)} />
      )}
      {active === "history" && (
        <ul className="appr-history">
          {events.length === 0 ? <li><small>Nothing yet.</small></li> : events.map((e) => (
            <li key={e.id}><strong>{e.action}</strong> · {who(e)} · <small>{new Date(e.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</small>{e.note && <><br /><small>{e.note}</small></>}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---- a list of appraisals with where each one has got to --------------------------------------------------------------
function Overview({ rows, reviewsBy, cycle, onOpen, showSupervisor }) {
  if (!rows.length) return <p><small>Nothing here yet.</small></p>;
  const cell = (r) => r ? <span className={"tag " + STATUS_TAG[r.status]} title={STATUS_LABEL[r.status]}>{r.status === "acknowledged" ? "Done" : r.status === "reviewed" ? "To acknowledge" : r.status === "submitted" ? "With supervisor" : overdue(r, cycle) ? "Overdue" : "Open"}</span> : null;
  return (
    <div className="scroll">
      <table className="plan-table">
        <thead><tr><th>Staff member</th>{showSupervisor && <th>Supervisor</th>}<th>Objectives</th>{QUARTERS.map((q) => <th key={q}>Q{q}</th>)}<th>Annual</th><th>Rating</th></tr></thead>
        <tbody>
          {rows.map((a) => {
            const rs = reviewsBy[a.id] || [];
            return (
              <tr key={a.id} className="clickable" onClick={() => onOpen(a.id)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && onOpen(a.id)}>
                <td><button type="button" className="link" onClick={(e) => { e.stopPropagation(); onOpen(a.id); }}>{a.staff_name}</button></td>
                {showSupervisor && <td>{a.supervisor_name || <small>None</small>}</td>}
                <td><span className={"tag " + (a.objectives_status === "agreed" ? "approved" : a.objectives_status === "submitted" ? "pending" : "")}>{OBJECTIVES_LABEL[a.objectives_status]}</span></td>
                {[...QUARTERS, ANNUAL].map((q) => <td key={q}>{cell(rs.find((r) => r.quarter === q))}</td>)}
                <td>{finalRating(a) || <small>–</small>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---- cycles and competencies (executive director) ---------------------------------------------------------------------
function Setup({ cycles, cycle, competencies, onChanged, onPick }) {
  const year = new Date().getFullYear();
  const blank = { name: `${year} appraisal`, year, start_date: `${year}-01-01`, end_date: `${year}-12-31`, objectives_weight: 70, review_days: 14 };
  const [form, setForm] = useState(null);
  const [msg, setMsg] = useState(null);
  const [comp, setComp] = useState({ name: "", description: "" });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const say = (type, text) => setMsg({ type, text });

  async function createCycle(e) {
    e.preventDefault(); setBusy(true); setMsg(null);
    const { data, error } = await supabase.from("appraisal_cycles").insert({ name: form.name.trim(), year: Number(form.year), start_date: form.start_date, end_date: form.end_date, objectives_weight: Number(form.objectives_weight), review_days: Number(form.review_days) }).select("id").single();
    setBusy(false);
    if (error) return say("error", explain(error));
    setForm(null); onPick(data.id); onChanged();
  }
  async function start() {
    setBusy(true); setMsg(null);
    const { data, error } = await supabase.rpc("appraisal_start", { p_cycle: cycle.id });
    setBusy(false);
    if (error) return say("error", explain(error));
    const skipped = data.skipped || [];
    say("ok", `${data.created} appraisal${data.created === 1 ? "" : "s"} opened.${skipped.length ? ` Skipped because they have no supervisor: ${skipped.join(", ")}. Set "Reports to" for them in Admin, then press Open appraisals again.` : ""}`);
    onChanged();
  }
  async function setStatus(status) {
    const { error } = await supabase.from("appraisal_cycles").update({ status }).eq("id", cycle.id);
    if (error) return say("error", explain(error));
    onChanged();
  }
  async function addCompetency(e) {
    e.preventDefault();
    const { error } = await supabase.from("appraisal_competencies").insert({ name: comp.name.trim(), description: comp.description.trim() || null, sort: Math.max(0, ...competencies.map((c) => c.sort)) + 1 });
    if (error) return say("error", explain(error));
    setComp({ name: "", description: "" }); onChanged();
  }
  async function toggleCompetency(c) {
    const { error } = await supabase.from("appraisal_competencies").update({ active: !c.active }).eq("id", c.id);
    if (error) return say("error", explain(error));
    onChanged();
  }

  return (
    <div className="appr-panel">
      {msg && <p className={msg.type === "error" ? "error" : "notice"} role="status">{msg.text}</p>}
      <h4>Appraisal cycle</h4>
      {cycle ? (
        <p className="row">
          <span><strong>{cycle.name}</strong> <small>{fmt(cycle.start_date)} to {fmt(cycle.end_date)} · objectives {cycle.objectives_weight}% / competencies {100 - cycle.objectives_weight}% · reviews due {cycle.review_days} days after each quarter</small></span>
          <span className={"tag " + (cycle.status === "open" ? "approved" : "")}>{cycle.status === "open" ? "Open" : "Closed"}</span>
        </p>
      ) : <p><small>No cycle yet.</small></p>}
      {cycle && (
        <p className="row">
          {cycle.status === "open" && <button type="button" disabled={busy} onClick={start}>Open appraisals for all staff</button>}
          {cycle.status === "open"
            ? <button type="button" className="ghost" onClick={() => ask("Close this cycle? Nobody will be able to change anything in it until you reopen it.") && setStatus("closed")}>Close cycle</button>
            : <button type="button" className="ghost" onClick={() => setStatus("open")}>Reopen cycle</button>}
          <small>Opening creates an appraisal for every active person who has a supervisor, and tells them. It is safe to press again later for new staff.</small>
        </p>
      )}
      {!form ? <p><button type="button" className="ghost" onClick={() => setForm(blank)}>New cycle</button></p> : (
        <form className="card budget-form" onSubmit={createCycle}>
          <h4>New cycle</h4>
          <div className="grid2">
            <label>Name<input value={form.name} onChange={set("name")} required /></label>
            <label>Year<input type="number" value={form.year} onChange={set("year")} required /></label>
            <label>Starts<input type="date" value={form.start_date} onChange={set("start_date")} required /></label>
            <label>Ends<input type="date" value={form.end_date} onChange={set("end_date")} required /></label>
            <label>Objectives count for (%)<input type="number" min="0" max="100" value={form.objectives_weight} onChange={set("objectives_weight")} required /></label>
            <label>Reviews due (days after quarter end)<input type="number" min="0" max="90" value={form.review_days} onChange={set("review_days")} required /></label>
          </div>
          <p className="row"><button type="submit" disabled={busy}>Create cycle</button><button type="button" className="ghost" onClick={() => setForm(null)}>Cancel</button></p>
        </form>
      )}
      {cycles.length > 1 && <p><small>Other cycles: {cycles.filter((c) => c.id !== cycle?.id).map((c) => <button key={c.id} type="button" className="link" onClick={() => onPick(c.id)}>{c.name}</button>)}</small></p>}

      <h4>Competencies</h4>
      <p><small>Everyone is scored 1 to 5 on these in every quarterly review, as well as on their own objectives.</small></p>
      <ul className="appr-history">
        {competencies.map((c) => (
          <li key={c.id} style={c.active ? undefined : { opacity: 0.55 }}>
            <strong>{c.name}</strong> {c.description && <small>· {c.description}</small>}{" "}
            <button type="button" className="ghost" onClick={() => toggleCompetency(c)}>{c.active ? "Stop using" : "Use again"}</button>
          </li>
        ))}
      </ul>
      <form className="row" onSubmit={addCompetency}>
        <input value={comp.name} onChange={(e) => setComp({ ...comp, name: e.target.value })} placeholder="New competency" required />
        <input value={comp.description} onChange={(e) => setComp({ ...comp, description: e.target.value })} placeholder="What it means (optional)" />
        <button type="submit">Add</button>
      </form>
    </div>
  );
}

// ---- the page --------------------------------------------------------------------------------------------------------
export default function Appraisals({ profile, isED }) {
  const [cycles, setCycles] = useState(null);
  const [cycleId, setCycleId] = useState(null);
  const [competencies, setCompetencies] = useState([]);
  const [rows, setRows] = useState([]);
  const [reviewsBy, setReviewsBy] = useState({});
  const [people, setPeople] = useState([]);
  const [view, setView] = useState("mine");
  const [openId, setOpenId] = useState(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);

  useEffect(() => {
    let live = true;
    (async () => {
      const [c, k] = await Promise.all([supabase.from("appraisal_cycles").select("*").order("year", { ascending: false }), supabase.from("appraisal_competencies").select("*").order("sort")]);
      if (!live) return;
      if (c.error) { setError(missingTable(c.error) ? SETUP_HINT : explain(c.error)); setCycles([]); return; }
      setCycles(c.data || []); setCompetencies(k.data || []);
      setCycleId((cur) => cur && c.data.some((x) => x.id === cur) ? cur : (c.data.find((x) => x.status === "open") || c.data[0] || {}).id || null);
      if (isED) { const p = await supabase.from("profiles").select("id, full_name").eq("active", true).order("full_name"); if (live) setPeople(p.data || []); }
    })();
    return () => { live = false; };
  }, [tick, isED]);

  useEffect(() => {
    if (!cycleId) { setRows([]); setReviewsBy({}); return undefined; }
    let live = true;
    (async () => {
      const a = await supabase.from("appraisals").select("*").eq("cycle_id", cycleId).order("staff_name");
      const list = a.data || [];
      const r = list.length ? await supabase.from("appraisal_reviews").select("*").in("appraisal_id", list.map((x) => x.id)) : { data: [] };
      if (!live) return;
      setRows(list);
      const by = {}; (r.data || []).forEach((x) => { (by[x.appraisal_id] ||= []).push(x); });
      setReviewsBy(by);
    })();
    return () => { live = false; };
  }, [cycleId, tick]);

  if (cycles === null) return <p className="loading">Loading…</p>;
  const cycle = cycles.find((c) => c.id === cycleId) || null;
  const mine = rows.find((a) => a.staff_id === profile.id) || null;
  const team = rows.filter((a) => a.supervisor_id === profile.id && a.staff_id !== profile.id);
  const everyone = rows.filter((a) => a.staff_id !== profile.id);
  const views = [["mine", "My appraisal"], ...(team.length ? [["team", `My team (${team.length})`]] : []), ...(isED ? [["all", `All staff (${everyone.length})`], ["setup", "Cycles & setup"]] : [])];
  const active = views.some(([id]) => id === view) ? view : "mine";
  const waiting = team.filter((a) => (reviewsBy[a.id] || []).some((r) => r.status === "submitted") || a.objectives_status === "submitted").length;
  const open = (id) => setOpenId(id);

  return (
    <div className="appr">
      <h2>Appraisals</h2>
      {error && <p className="error">{error}</p>}
      {cycles.length > 0 && (
        <p className="row">
          <label className="inline">Cycle <select value={cycleId || ""} onChange={(e) => { setCycleId(e.target.value); setOpenId(null); }}>{cycles.map((c) => <option key={c.id} value={c.id}>{c.name}{c.status === "closed" ? " (closed)" : ""}</option>)}</select></label>
          {cycle && <small>Quarters: Q1 {fmt(cycle.start_date)} · annual review after {fmt(cycle.end_date)}</small>}
        </p>
      )}
      {waiting > 0 && <p className="notice">{waiting} of your team {waiting === 1 ? "is" : "are"} waiting for you.</p>}
      <div className="tabs" role="tablist">
        {views.map(([id, label]) => <button key={id} role="tab" aria-selected={active === id} className={active === id ? "on" : ""} onClick={() => { setView(id); setOpenId(null); }}>{label}</button>)}
      </div>

      {active === "setup" ? <Setup cycles={cycles} cycle={cycle} competencies={competencies} onChanged={refresh} onPick={(id) => { setCycleId(id); refresh(); }} /> : openId && cycle ? (
        <AppraisalDetail appraisalId={openId} cycle={cycle} competencies={competencies} me={profile} isED={isED} people={people} onChanged={refresh} onClose={() => setOpenId(null)} />
      ) : active === "mine" ? (
        !cycle ? <p>{isED ? "No appraisal cycle yet. Create one under Cycles & setup." : "No appraisal cycle is open yet."}</p>
        : mine ? <AppraisalDetail appraisalId={mine.id} cycle={cycle} competencies={competencies} me={profile} isED={isED} people={people} onChanged={refresh} onClose={null} />
        : <p>No appraisal has been opened for you in {cycle.name}. If you expected one, ask the executive director to check that you have a supervisor set under Admin.</p>
      ) : cycle ? (
        <Overview rows={active === "team" ? team : everyone} reviewsBy={reviewsBy} cycle={cycle} onOpen={open} showSupervisor={active === "all"} />
      ) : null}
    </div>
  );
}
