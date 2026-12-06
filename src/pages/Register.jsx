import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";
import { changeRow, explain } from "../lib/crud";
import { can, rolesOf } from "../roles";
import PersonForm from "../components/register/PersonForm.jsx";
import PersonProfile from "../components/register/PersonProfile.jsx";
import { useProject } from "../lib/projectContext.jsx";
import { ChoosePrompt } from "../components/ProjectBar.jsx";
import { ISSUES, CASE_STATUS, REFERRAL_STATUS, fmtDate, fullName, ageOf, isOverdue, reachSummary } from "../lib/register.js";

const Bars = ({ title, data }) => {
  const rows = Object.entries(data || {}).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>{title}</h3>
      {rows.length === 0 ? <small>No data for this selection.</small> : (
        <div className="reg-bars">{rows.map(([k, n]) => <div className="reg-bar" key={k}><span>{k}</span><i style={{ width: `${(n / max) * 100}%` }} /><span>{n}</span></div>)}</div>
      )}
    </div>
  );
};

function Reach({ projectId }) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [s, setS] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    reachSummary(projectId, from, to).then(({ data, error: err }) => { setError(err || ""); setS(err ? null : data); });
  }, [projectId, from, to]);
  const tile = (n, l) => <div className="stat" key={l}><span className="stat-n">{n ?? "…"}</span><span className="stat-l">{l}</span></div>;
  return (
    <div>
      <div className="data-toolbar">
        <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {error && <p className="error">{error}. Run supabase/schema_v33.sql in the SQL Editor.</p>}
      {s && (
        <>
          <p className="reg-note">Each person is counted once, however many cases, referrals or projects they have. A person counts if they joined a project or had a case opened in the period. Names are never shown on this tab.</p>
          <div className="data-stats">
            {tile(s.unique_people, "Unique people reached")}{tile(s.new_people, "New in this period")}{tile(s.cases_opened, "Cases opened")}{tile(s.people_with_cases, "People with a case")}
            {tile(s.cases_closed, "Cases resolved or closed")}{tile(s.referrals_made, "Referrals made")}{tile(s.referrals_completed, "Referrals completed")}{tile(s.referrals_overdue, "Referral follow-ups overdue")}{tile(s.with_disability, "People with a disability")}
          </div>
          <div className="reg-split">
            <Bars title="By sex" data={s.by_sex} /><Bars title="By age group" data={s.by_age_group} />
            <Bars title="By vulnerable group" data={s.by_vulnerability} /><Bars title="Cases by issue" data={s.cases_by_issue} /><Bars title="By county" data={s.by_county} />
          </div>
          <p><small>The sex and age groups match the breakdowns used on indicators, so these numbers can be entered straight into a disaggregated indicator value.</small></p>
        </>
      )}
    </div>
  );
}

// Beneficiary and case register: one record per person, with consent, cases and referrals. Needs schema_v33.sql.
export default function Register({ profile }) {
  const r = rolesOf(profile);
  const perms = { merge: can.mergeRegister(r), erase: can.eraseRegister(r) };
  const [tab, setTab] = useState("people");
  const [projects, setProjects] = useState([]);
  const [people, setPeople] = useState([]);
  const [cases, setCases] = useState([]);
  const [refs, setRefs] = useState([]);
  const [search, setSearch] = useState("");
  const { projectId, project } = useProject();
  const [caseStatus, setCaseStatus] = useState("");
  const [issue, setIssue] = useState("");
  const [refStatus, setRefStatus] = useState("");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(null); // { id, startWithCase }
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  async function load() {
    const [pr, pp, cs, rf] = await Promise.all([
      supabase.from("projects").select("id, code, name").order("code"),
      supabase.from("beneficiaries").select("id, uid, first_name, last_name, sex, date_of_birth, ward, phone, status, vulnerabilities, created_at, beneficiary_projects(project_id)").eq("status", "active").order("created_at", { ascending: false }).limit(2000),
      supabase.from("cases").select("id, case_no, beneficiary_id, project_id, opened_on, issue_type, venue, lead_lawyer, status, beneficiaries(uid, first_name, last_name)").order("opened_on", { ascending: false }).limit(2000),
      supabase.from("referrals").select("id, beneficiary_id, direction, partner, service, referred_on, follow_up_due, status, beneficiaries(uid, first_name, last_name), cases(case_no)").order("referred_on", { ascending: false }).limit(2000),
    ]);
    const err = pp.error || cs.error || rf.error;
    setError(err ? (/does not exist|permission denied/i.test(err.message) ? `${err.message}. Run supabase/schema_v33.sql in the SQL Editor.` : explain(err)) : "");
    setProjects(pr.data || []); setPeople(pp.data || []); setCases(cs.data || []); setRefs(rf.data || []);
    setLoading(false);
  }
  useEffect(() => { load(); }, []);

  const q = search.trim().toLowerCase();
  const inProject = (ids) => !projectId || ids.includes(projectId);
  const shownPeople = useMemo(() => people.filter((p) =>
    inProject((p.beneficiary_projects || []).map((x) => x.project_id)) &&
    (!q || `${fullName(p)} ${p.uid} ${p.phone || ""} ${p.ward || ""}`.toLowerCase().includes(q))), [people, q, projectId]);
  const shownCases = cases.filter((c) => (!projectId || c.project_id === projectId) && (!caseStatus || c.status === caseStatus) && (!issue || c.issue_type === issue) &&
    (!q || `${fullName(c.beneficiaries)} ${c.beneficiaries?.uid} ${c.case_no}`.toLowerCase().includes(q)));
  const projectOfPerson = useMemo(() => Object.fromEntries(people.map((p) => [p.id, (p.beneficiary_projects || []).map((x) => x.project_id)])), [people]);
  const shownRefs = refs.filter((x) => (!projectId || (projectOfPerson[x.beneficiary_id] || []).includes(projectId)) && (!refStatus || x.status === refStatus) && (!overdueOnly || isOverdue(x)) &&
    (!q || `${fullName(x.beneficiaries)} ${x.beneficiaries?.uid} ${x.partner}`.toLowerCase().includes(q)));
  const overdue = shownRefs.filter(isOverdue).length;
  const openCases = shownCases.filter((c) => !["resolved", "closed"].includes(c.status)).length;

  async function setReferralStatus(x, status) {
    const e = await changeRow("referrals", x.id, { status });
    if (e) return setError(e);
    load();
  }
  const profileOf = (b) => b && <button type="button" className="link" onClick={() => setOpen({ id: b.id })}>{fullName(b)}</button>;
  const projCode = (id) => projects.find((p) => p.id === id)?.code || "—";

  if (!projectId) return <section><h1>Beneficiaries and cases</h1><ChoosePrompt what="beneficiaries and cases" /></section>;

  return (
    <section>
      <div className="data-head">
        <div><h1>Beneficiaries and cases{project ? <small className="page-project"> · {project.code}</small> : null}</h1><p className="data-sub">One record per person, with consent, cases and referrals, so reports count unique people, not just totals.</p></div>
        <button type="button" onClick={() => setAdding(true)}>Add a person</button>
      </div>
      <p className="reg-note">This register holds personal data. Use it only for your project work, record consent before anything else, and do not share records outside the portal. Opening a person's record is logged.</p>
      {error && <p className="error">{error}</p>}
      <div className="tabs">
        {[["people", `People (${shownPeople.length})`], ["cases", `Cases (${shownCases.length})`], ["referrals", `Referrals${overdue ? ` (${overdue} overdue)` : ""}`], ["reach", "Unique people reached"]].map(([k, l]) => <button key={k} type="button" className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}
      </div>

      {tab !== "reach" && (
        <div className="data-toolbar">
          <label className="grow">Search<input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, ID (B-000123), phone, case number, partner" /></label>
          {tab === "cases" && <><label>Status<select value={caseStatus} onChange={(e) => setCaseStatus(e.target.value)}><option value="">All</option>{Object.entries(CASE_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label>Issue<select value={issue} onChange={(e) => setIssue(e.target.value)}><option value="">All</option>{ISSUES.map((i) => <option key={i}>{i}</option>)}</select></label></>}
          {tab === "referrals" && <><label>Status<select value={refStatus} onChange={(e) => setRefStatus(e.target.value)}><option value="">All</option>{Object.entries(REFERRAL_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label className="reg-consent" style={{ alignSelf: "flex-end" }}><input type="checkbox" checked={overdueOnly} onChange={(e) => setOverdueOnly(e.target.checked)} /> Overdue only</label></>}
        </div>
      )}

      {loading && <p className="loading">Loading…</p>}

      {!loading && tab === "people" && (
        <div className="data-card"><div className="data-scroll"><table className="data-table">
          <thead><tr><th>ID</th><th>Name</th><th>Sex</th><th>Age</th><th>Ward</th><th>Phone</th><th>Projects</th><th></th></tr></thead>
          <tbody>
            {shownPeople.length === 0 && <tr><td colSpan="8" className="empty">{people.length ? "No one matches." : "No one registered yet. Click Add a person."}</td></tr>}
            {shownPeople.map((p) => (
              <tr key={p.id}><td className="nowrap">{p.uid}</td><td className="who">{fullName(p)}</td><td>{p.sex || "—"}</td><td>{ageOf(p.date_of_birth) ?? "—"}</td><td>{p.ward || "—"}</td><td className="nowrap">{p.phone || "—"}</td>
                <td>{(p.beneficiary_projects || []).map((x) => projCode(x.project_id)).join(", ")}</td>
                <td className="act"><button type="button" className="ghost" onClick={() => setOpen({ id: p.id })}>Open</button></td></tr>
            ))}
          </tbody></table></div></div>
      )}

      {!loading && tab === "cases" && (
        <div className="data-card"><div className="data-scroll"><table className="data-table">
          <thead><tr><th>Case</th><th>Person</th><th>Opened</th><th>Issue</th><th>Venue</th><th>Lead lawyer</th><th>Project</th><th>Status</th></tr></thead>
          <tbody>
            {shownCases.length === 0 && <tr><td colSpan="8" className="empty">No cases to show. Open a person and click Open a case.</td></tr>}
            {shownCases.map((c) => (
              <tr key={c.id}><td className="nowrap">{c.case_no}</td><td className="who">{profileOf({ ...c.beneficiaries, id: c.beneficiary_id })}<small>{c.beneficiaries?.uid}</small></td><td className="nowrap">{fmtDate(c.opened_on)}</td><td>{c.issue_type}</td><td>{c.venue || "—"}</td><td>{c.lead_lawyer || "—"}</td><td>{projCode(c.project_id)}</td><td><span className="chip-soft">{CASE_STATUS[c.status]}</span></td></tr>
            ))}
          </tbody></table></div></div>
      )}

      {!loading && tab === "referrals" && (
        <div className="data-card"><div className="data-scroll"><table className="data-table">
          <thead><tr><th>Person</th><th>Partner</th><th>Service</th><th>Referred</th><th>Follow up by</th><th>Status</th></tr></thead>
          <tbody>
            {shownRefs.length === 0 && <tr><td colSpan="6" className="empty">No referrals to show.</td></tr>}
            {shownRefs.map((x) => (
              <tr key={x.id}><td className="who">{profileOf({ ...x.beneficiaries, id: x.beneficiary_id })}<small>{x.beneficiaries?.uid}{x.cases?.case_no ? ` · ${x.cases.case_no}` : ""}</small></td><td>{x.partner}</td><td>{x.service}</td><td className="nowrap">{fmtDate(x.referred_on)}</td>
                <td className={"nowrap" + (isOverdue(x) ? " overdue" : "")}>{fmtDate(x.follow_up_due)}{isOverdue(x) && " (overdue)"}</td>
                <td><select value={x.status} onChange={(e) => setReferralStatus(x, e.target.value)}>{Object.entries(REFERRAL_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td></tr>
            ))}
          </tbody></table></div></div>
      )}

      {tab === "reach" && <Reach projectId={projectId} />}
      {tab === "people" && !loading && <p><small>{openCases} open case{openCases === 1 ? "" : "s"} · {overdue} referral follow-up{overdue === 1 ? "" : "s"} overdue. You only see people in projects you belong to{can.seeAllRegister(r) ? " (your role sees every project)" : ""}.</small></p>}

      {adding && <PersonForm projects={projects} defaultProject={projectId} onClose={() => setAdding(false)} onSaved={(id, isNew) => { setAdding(false); setOpen({ id, startWithCase: isNew }); load(); }} />}
      {open && <PersonProfile key={open.id} id={open.id} projects={projects} profile={profile} perms={perms} startWithCase={!!open.startWithCase} onClose={() => setOpen(null)} onChanged={load} />}
    </section>
  );
}
