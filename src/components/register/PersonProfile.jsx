import { useEffect, useState } from "react";
import { supabase } from "../../supabaseClient";
import { changeRow, explain } from "../../lib/crud";
import {
  PURPOSES, PURPOSE_LABEL, METHODS, SEXES, VULNERABILITIES, ISSUES, SERVICES, CASE_STATUS, REFERRAL_STATUS,
  fmtDate, fullName, ageOf, today, isOverdue, logView, enrollPerson, mergePeople, erasePerson,
} from "../../lib/register.js";

function CaseRow({ c, onChanged }) {
  const [edit, setEdit] = useState(false);
  const [d, setD] = useState({ status: c.status, outcome: c.outcome || "", lead_lawyer: c.lead_lawyer || "" });
  const [err, setErr] = useState("");
  async function save() {
    const e = await changeRow("cases", c.id, { status: d.status, outcome: d.outcome || null, lead_lawyer: d.lead_lawyer || null });
    if (e) return setErr(e);
    setEdit(false); setErr(""); onChanged();
  }
  return (
    <tr>
      <td className="nowrap">{c.case_no}</td><td>{c.issue_type}</td><td className="nowrap">{fmtDate(c.opened_on)}</td>
      <td>{edit
        ? <div className="reg-grid"><label>Status<select value={d.status} onChange={(e) => setD({ ...d, status: e.target.value })}>{Object.entries(CASE_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label>Lead lawyer<input value={d.lead_lawyer} onChange={(e) => setD({ ...d, lead_lawyer: e.target.value })} /></label>
            <label className="wide">Outcome<input value={d.outcome} onChange={(e) => setD({ ...d, outcome: e.target.value })} /></label>
            {err && <p className="error wide">{err}</p>}
            <div className="row wide"><button type="button" onClick={save}>Save</button><button type="button" className="ghost" onClick={() => setEdit(false)}>Cancel</button></div></div>
        : <><span className="chip-soft">{CASE_STATUS[c.status]}</span>{c.lead_lawyer && <small> · {c.lead_lawyer}</small>}{c.outcome && <small><br />{c.outcome}</small>}</>}</td>
      <td className="act">{!edit && <button type="button" className="ghost" onClick={() => setEdit(true)}>Update</button>}</td>
    </tr>
  );
}

// One person: details, consent, cases, referrals. Opening this record is written to the audit log.
export default function PersonProfile({ id, projects, profile, perms, startWithCase, onClose, onChanged }) {
  const [b, setB] = useState(null);
  const [consents, setConsents] = useState([]);
  const [cases, setCases] = useState([]);
  const [refs, setRefs] = useState([]);
  const [memberOf, setMemberOf] = useState([]);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState(null);
  const [addCase, setAddCase] = useState(startWithCase ? { project_id: "", opened_on: today(), venue: "", issue_type: ISSUES[0], lead_lawyer: "", summary: "" } : null);
  const [addRef, setAddRef] = useState(null);
  const [addConsent, setAddConsent] = useState(null);
  const [withdraw, setWithdraw] = useState(null); // { id, reason }
  const [tools, setTools] = useState(null); // "merge" | "erase"
  const [toolForm, setToolForm] = useState({ other: "", reason: "", typed: "" });

  async function load() {
    const [pp, cn, cs, rf, mp] = await Promise.all([
      supabase.from("beneficiaries").select("*").eq("id", id).single(),
      supabase.from("beneficiary_consents").select("*").eq("beneficiary_id", id).order("created_at", { ascending: false }),
      supabase.from("cases").select("*").eq("beneficiary_id", id).order("opened_on", { ascending: false }),
      supabase.from("referrals").select("*, cases(case_no)").eq("beneficiary_id", id).order("referred_on", { ascending: false }),
      supabase.from("beneficiary_projects").select("project_id, enrolled_on").eq("beneficiary_id", id),
    ]);
    if (pp.error) return setError(explain(pp.error));
    setB(pp.data); setConsents(cn.data || []); setCases(cs.data || []); setRefs(rf.data || []); setMemberOf(mp.data || []);
  }
  useEffect(() => { load(); logView(id); }, [id]);

  const active = (p) => consents.some((c) => c.purpose === p && c.granted && !c.withdrawn_on);
  const myProjects = projects.filter((p) => memberOf.some((m) => m.project_id === p.id));
  const done = () => { load(); onChanged(); };
  const projName = (pid) => { const p = projects.find((x) => x.id === pid); return p ? p.code : "—"; };

  async function run(fn, okMsg) {
    setBusy(true); setError(""); setNote("");
    const e = await fn();
    setBusy(false);
    if (e) return setError(e);
    if (okMsg) setNote(okMsg);
    done();
  }
  const saveDetails = () => run(async () => {
    const { error: err } = await supabase.from("beneficiaries").update({
      first_name: edit.first_name, last_name: edit.last_name, other_names: edit.other_names || null, sex: edit.sex || null, date_of_birth: edit.date_of_birth || null,
      disability: edit.disability, disability_note: edit.disability_note || null, vulnerabilities: edit.vulnerabilities, phone: edit.phone || null,
      county: edit.county || null, sub_county: edit.sub_county || null, ward: edit.ward || null, village: edit.village || null,
    }).eq("id", id);
    if (!err) setEdit(null);
    return err ? explain(err) : null;
  }, "Details saved.");
  const saveCase = () => run(async () => {
    const { error: err } = await supabase.from("cases").insert({ beneficiary_id: id, project_id: addCase.project_id || null, opened_on: addCase.opened_on, venue: addCase.venue || null, issue_type: addCase.issue_type, lead_lawyer: addCase.lead_lawyer || null, summary: addCase.summary || null });
    if (!err) setAddCase(null);
    return err ? explain(err) : null;
  }, "Case opened.");
  const saveRef = () => run(async () => {
    const { error: err } = await supabase.from("referrals").insert({ beneficiary_id: id, case_id: addRef.case_id || null, direction: "out", partner: addRef.partner, service: addRef.service, referred_on: addRef.referred_on, follow_up_due: addRef.follow_up_due || null });
    if (!err) setAddRef(null);
    return err ? explain(err) : null;
  }, "Referral recorded.");
  const saveConsent = () => run(async () => {
    const { error: err } = await supabase.from("beneficiary_consents").insert({ beneficiary_id: id, purpose: addConsent.purpose, given_by: addConsent.given_by, guardian_name: addConsent.given_by === "guardian" ? addConsent.guardian_name : null, guardian_relationship: addConsent.given_by === "guardian" ? addConsent.guardian_relationship || null : null, method: addConsent.method, given_on: addConsent.given_on });
    if (!err) setAddConsent(null);
    return err ? explain(err) : null;
  }, "Consent recorded.");
  const doWithdraw = () => run(async () => {
    if (!withdraw.reason.trim()) return "Say why consent is being withdrawn.";
    const { error: err } = await supabase.from("beneficiary_consents").update({ withdrawn_on: today(), withdrawn_reason: withdraw.reason.trim() }).eq("id", withdraw.id);
    if (!err) setWithdraw(null);
    return err ? explain(err) : null;
  }, "Consent withdrawn.");
  const setReferralStatus = (r, status) => run(() => changeRow("referrals", r.id, { status }));
  const joinProject = (pid) => run(async () => (await enrollPerson(id, pid)).error, "Added to the project.");
  const doMerge = () => {
    const uid = toolForm.other.trim().toUpperCase();
    if (!window.confirm(`Merge ${uid} into ${b.uid}? Cases, referrals and consents move to ${b.uid}. ${uid} is then closed and cannot be reopened.`)) return;
    run(async () => {
      const { data: other, error: err } = await supabase.from("beneficiaries").select("id, uid").eq("uid", uid).maybeSingle();
      if (err) return explain(err);
      if (!other) return "No record with that ID that you can see.";
      const r = await mergePeople(id, other.id, toolForm.reason);
      if (!r.error) setTools(null);
      return r.error;
    }, "Records merged.");
  };
  const doErase = () => run(async () => {
    if (toolForm.typed !== "ERASE") return "Type ERASE to confirm.";
    const r = await erasePerson(id, toolForm.reason);
    if (!r.error) setTools(null);
    return r.error;
  }, "Identifying details erased. Anonymous counts are kept.");

  if (!b) return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal wide">{error ? <p className="error">{error}</p> : <p>Opening record…</p>}<div className="modal-foot"><button type="button" className="ghost" onClick={onClose}>Close</button></div></div>
    </div>
  );

  const age = ageOf(b.date_of_birth);
  const readOnly = b.status !== "active";
  const hasServiceConsent = active("service_records");
  const hasReferralConsent = active("referral_sharing");
  const missing = PURPOSES.filter((p) => !active(p.key));
  const F = (k, v) => setEdit((e) => ({ ...e, [k]: v }));

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label="Person record">
        <div className="modal-head">
          <div><h2>{fullName(b)}</h2><small>{b.uid} · {[b.sex, age != null && `${age}${b.age_estimated ? " (estimated)" : ""} years`, b.ward].filter(Boolean).join(" · ")}</small></div>
          <span className="chip-soft">{b.status === "active" ? "Active" : b.status === "merged" ? "Merged" : "Erased"}</span>
        </div>
        <div className="modal-body">
          {error && <p className="error">{error}</p>}
          {note && <p className="notice">{note}</p>}
          {!readOnly && !hasServiceConsent && <p className="notice warn-note">No active consent to keep this person's records. Cases and referrals cannot be added until consent is recorded below.</p>}
          {b.status === "merged" && <p className="notice warn-note">This record was merged into another one. Reason: {b.merge_note}</p>}
          {b.status === "erased" && <p className="notice warn-note">Identifying details were erased on {fmtDate(b.erased_at)}. Only anonymous information is kept for counts.</p>}

          <div className="reg-section" style={{ borderTop: 0, marginTop: 0, paddingTop: 0 }}>
            <div className="row" style={{ justifyContent: "space-between" }}><h3>Details</h3>{!readOnly && !edit && <button type="button" className="ghost" onClick={() => setEdit({ ...b, vulnerabilities: b.vulnerabilities || [] })}>Edit</button>}</div>
            {!edit ? (
              <div className="reg-grid">
                {[["Phone", b.phone], ["ID", b.id_last4 ? `…${b.id_last4}` : ""], ["County", b.county], ["Sub-county", b.sub_county], ["Ward", b.ward], ["Village", b.village], ["Disability", b.disability ? b.disability_note || "Yes" : "No"], ["Vulnerable group", (b.vulnerabilities || []).join(", ")], ["Projects", myProjects.map((p) => p.code).join(", ")]]
                  .map(([k, v]) => <div key={k}><small>{k}</small><br />{v || "—"}</div>)}
              </div>
            ) : (
              <div className="reg-grid">
                <label>First name<input value={edit.first_name || ""} onChange={(e) => F("first_name", e.target.value)} /></label>
                <label>Last name<input value={edit.last_name || ""} onChange={(e) => F("last_name", e.target.value)} /></label>
                <label>Other names<input value={edit.other_names || ""} onChange={(e) => F("other_names", e.target.value)} /></label>
                <label>Sex<select value={edit.sex || ""} onChange={(e) => F("sex", e.target.value)}><option value="">Not stated</option>{SEXES.map((s) => <option key={s}>{s}</option>)}</select></label>
                <label>Date of birth<input type="date" value={edit.date_of_birth || ""} onChange={(e) => F("date_of_birth", e.target.value)} /></label>
                <label>Phone<input value={edit.phone || ""} onChange={(e) => F("phone", e.target.value)} /></label>
                <label>County<input value={edit.county || ""} onChange={(e) => F("county", e.target.value)} /></label>
                <label>Sub-county<input value={edit.sub_county || ""} onChange={(e) => F("sub_county", e.target.value)} /></label>
                <label>Ward<input value={edit.ward || ""} onChange={(e) => F("ward", e.target.value)} /></label>
                <label>Village<input value={edit.village || ""} onChange={(e) => F("village", e.target.value)} /></label>
                <label className="reg-consent wide"><input type="checkbox" checked={!!edit.disability} onChange={(e) => F("disability", e.target.checked)} /> <span>Person with a disability</span></label>
                {edit.disability && <label className="wide">Disability note<input value={edit.disability_note || ""} onChange={(e) => F("disability_note", e.target.value)} /></label>}
                <div className="wide reg-tags">{VULNERABILITIES.map((v) => <label key={v} className={edit.vulnerabilities.includes(v) ? "on" : ""}><input type="checkbox" checked={edit.vulnerabilities.includes(v)} onChange={() => F("vulnerabilities", edit.vulnerabilities.includes(v) ? edit.vulnerabilities.filter((x) => x !== v) : [...edit.vulnerabilities, v])} />{v}</label>)}</div>
                <div className="row wide"><button type="button" disabled={busy} onClick={saveDetails}>Save details</button><button type="button" className="ghost" onClick={() => setEdit(null)}>Cancel</button></div>
              </div>
            )}
            {!readOnly && projects.filter((p) => !memberOf.some((m) => m.project_id === p.id)).length > 0 && (
              <label style={{ marginTop: ".6rem", maxWidth: 320 }}>Also reached by another project
                <select value="" onChange={(e) => e.target.value && joinProject(e.target.value)}><option value="">Add to a project…</option>{projects.filter((p) => !memberOf.some((m) => m.project_id === p.id)).map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</select>
              </label>
            )}
          </div>

          <div className="reg-section">
            <div className="row" style={{ justifyContent: "space-between" }}><h3>Consent</h3>{!readOnly && missing.length > 0 && !addConsent && <button type="button" className="ghost" onClick={() => setAddConsent({ purpose: missing[0].key, given_by: "self", guardian_name: "", guardian_relationship: "", method: "written", given_on: today() })}>Record consent</button>}</div>
            {addConsent && (
              <div className="reg-grid" style={{ marginBottom: ".8rem" }}>
                <label className="wide">Purpose<select value={addConsent.purpose} onChange={(e) => setAddConsent({ ...addConsent, purpose: e.target.value })}>{missing.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</select></label>
                <label>Given by<select value={addConsent.given_by} onChange={(e) => setAddConsent({ ...addConsent, given_by: e.target.value })}><option value="self">The person</option><option value="guardian">Parent or guardian</option></select></label>
                {addConsent.given_by === "guardian" && <label>Guardian's name<input value={addConsent.guardian_name} onChange={(e) => setAddConsent({ ...addConsent, guardian_name: e.target.value })} /></label>}
                {addConsent.given_by === "guardian" && <label>Relationship<input value={addConsent.guardian_relationship} onChange={(e) => setAddConsent({ ...addConsent, guardian_relationship: e.target.value })} /></label>}
                <label>Method<select value={addConsent.method} onChange={(e) => setAddConsent({ ...addConsent, method: e.target.value })}>{METHODS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                <label>Date given<input type="date" max={today()} value={addConsent.given_on} onChange={(e) => setAddConsent({ ...addConsent, given_on: e.target.value })} /></label>
                <div className="row wide"><button type="button" disabled={busy || (addConsent.given_by === "guardian" && !addConsent.guardian_name.trim())} onClick={saveConsent}>Save consent</button><button type="button" className="ghost" onClick={() => setAddConsent(null)}>Cancel</button></div>
              </div>
            )}
            <table><thead><tr><th>Purpose</th><th>Given</th><th>By</th><th>Status</th><th></th></tr></thead><tbody>
              {consents.length === 0 && <tr><td colSpan="5" className="empty">No consent recorded.</td></tr>}
              {consents.map((c) => (
                <tr key={c.id}>
                  <td>{PURPOSE_LABEL[c.purpose]}</td><td className="nowrap">{fmtDate(c.given_on)}<br /><small>{(METHODS.find((m) => m[0] === c.method) || [])[1]}</small></td>
                  <td>{c.given_by === "guardian" ? `Guardian${c.guardian_name ? ": " + c.guardian_name : ""}` : "The person"}</td>
                  <td>{c.withdrawn_on ? <span className="chip-soft">Withdrawn {fmtDate(c.withdrawn_on)}</span> : <span className="pill-status on_track">Active</span>}{c.withdrawn_reason && <small><br />{c.withdrawn_reason}</small>}</td>
                  <td className="act">{!readOnly && c.granted && !c.withdrawn_on && (withdraw?.id === c.id
                    ? <span className="row"><input placeholder="Reason" value={withdraw.reason} onChange={(e) => setWithdraw({ ...withdraw, reason: e.target.value })} /><button type="button" className="danger" disabled={busy} onClick={doWithdraw}>Confirm</button><button type="button" className="ghost" onClick={() => setWithdraw(null)}>Cancel</button></span>
                    : <button type="button" className="ghost" onClick={() => setWithdraw({ id: c.id, reason: "" })}>Withdraw</button>)}</td>
                </tr>
              ))}
            </tbody></table>
          </div>

          <div className="reg-section">
            <div className="row" style={{ justifyContent: "space-between" }}><h3>Cases</h3>{!readOnly && !addCase && <button type="button" className="ghost" disabled={!hasServiceConsent} onClick={() => setAddCase({ project_id: myProjects.length === 1 ? myProjects[0].id : "", opened_on: today(), venue: b.ward || "", issue_type: ISSUES[0], lead_lawyer: "", summary: "" })}>Open a case</button>}</div>
            {addCase && (
              <div className="reg-grid" style={{ marginBottom: ".8rem" }}>
                <label>Project<select value={addCase.project_id} onChange={(e) => setAddCase({ ...addCase, project_id: e.target.value })}><option value="">Choose…</option>{myProjects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</select></label>
                <label>Date opened<input type="date" value={addCase.opened_on} onChange={(e) => setAddCase({ ...addCase, opened_on: e.target.value })} /></label>
                <label>Main issue<select value={addCase.issue_type} onChange={(e) => setAddCase({ ...addCase, issue_type: e.target.value })}>{ISSUES.map((i) => <option key={i}>{i}</option>)}</select></label>
                <label>Ward / venue<input value={addCase.venue} onChange={(e) => setAddCase({ ...addCase, venue: e.target.value })} /></label>
                <label>Lead lawyer<input value={addCase.lead_lawyer} onChange={(e) => setAddCase({ ...addCase, lead_lawyer: e.target.value })} /></label>
                <label className="wide">Summary <small>(keep it to what staff need; do not paste sensitive detail you do not need)</small><textarea rows="3" value={addCase.summary} onChange={(e) => setAddCase({ ...addCase, summary: e.target.value })} /></label>
                <div className="row wide"><button type="button" disabled={busy || !addCase.project_id} onClick={saveCase}>Save case</button><button type="button" className="ghost" onClick={() => setAddCase(null)}>Cancel</button></div>
              </div>
            )}
            <table><thead><tr><th>Case</th><th>Issue</th><th>Opened</th><th>Status</th><th></th></tr></thead><tbody>
              {cases.length === 0 && <tr><td colSpan="5" className="empty">No cases yet.</td></tr>}
              {cases.map((c) => <CaseRow key={c.id} c={c} onChanged={done} />)}
            </tbody></table>
          </div>

          <div className="reg-section">
            <div className="row" style={{ justifyContent: "space-between" }}><h3>Referrals</h3>{!readOnly && !addRef && <button type="button" className="ghost" disabled={!hasReferralConsent} title={hasReferralConsent ? "" : "Record consent to share details with referral partners first"} onClick={() => setAddRef({ case_id: "", partner: "", service: SERVICES[0], referred_on: today(), follow_up_due: "" })}>Refer to a partner</button>}</div>
            {!readOnly && !hasReferralConsent && <small>Referrals need this person's consent to share their details with partners.</small>}
            {addRef && (
              <div className="reg-grid" style={{ margin: ".6rem 0" }}>
                <label>Partner organisation<input value={addRef.partner} onChange={(e) => setAddRef({ ...addRef, partner: e.target.value })} /></label>
                <label>Service needed<select value={addRef.service} onChange={(e) => setAddRef({ ...addRef, service: e.target.value })}>{SERVICES.map((s) => <option key={s}>{s}</option>)}</select></label>
                <label>Related case<select value={addRef.case_id} onChange={(e) => setAddRef({ ...addRef, case_id: e.target.value })}><option value="">None</option>{cases.map((c) => <option key={c.id} value={c.id}>{c.case_no} · {c.issue_type}</option>)}</select></label>
                <label>Date referred<input type="date" value={addRef.referred_on} onChange={(e) => setAddRef({ ...addRef, referred_on: e.target.value })} /></label>
                <label>Follow up by <small>(default 14 days)</small><input type="date" value={addRef.follow_up_due} onChange={(e) => setAddRef({ ...addRef, follow_up_due: e.target.value })} /></label>
                <div className="row wide"><button type="button" disabled={busy || !addRef.partner.trim()} onClick={saveRef}>Save referral</button><button type="button" className="ghost" onClick={() => setAddRef(null)}>Cancel</button></div>
              </div>
            )}
            <table><thead><tr><th>Partner</th><th>Service</th><th>Referred</th><th>Follow up</th><th>Status</th></tr></thead><tbody>
              {refs.length === 0 && <tr><td colSpan="5" className="empty">No referrals yet.</td></tr>}
              {refs.map((r) => (
                <tr key={r.id}><td>{r.partner}{r.cases?.case_no && <small> · {r.cases.case_no}</small>}</td><td>{r.service}</td><td className="nowrap">{fmtDate(r.referred_on)}</td>
                  <td className={"nowrap" + (isOverdue(r) ? " overdue" : "")}>{fmtDate(r.follow_up_due)}{isOverdue(r) && " (overdue)"}</td>
                  <td>{readOnly ? REFERRAL_STATUS[r.status] : <select value={r.status} onChange={(e) => setReferralStatus(r, e.target.value)}>{Object.entries(REFERRAL_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</td></tr>
              ))}
            </tbody></table>
          </div>

          {!readOnly && (perms.merge || perms.erase) && (
            <div className="reg-section">
              <h3>Record management</h3>
              <div className="row">
                {perms.merge && <button type="button" className="ghost" onClick={() => { setTools(tools === "merge" ? null : "merge"); setToolForm({ other: "", reason: "", typed: "" }); }}>Merge a duplicate into this record</button>}
                {perms.erase && <button type="button" className="danger" onClick={() => { setTools(tools === "erase" ? null : "erase"); setToolForm({ other: "", reason: "", typed: "" }); }}>Erase identifying details</button>}
              </div>
              {tools === "merge" && (
                <div className="reg-grid" style={{ marginTop: ".6rem" }}>
                  <label>ID of the duplicate record<input placeholder="B-000123" value={toolForm.other} onChange={(e) => setToolForm({ ...toolForm, other: e.target.value })} /></label>
                  <label>Reason<input value={toolForm.reason} onChange={(e) => setToolForm({ ...toolForm, reason: e.target.value })} /></label>
                  <div className="row wide"><button type="button" disabled={busy || !toolForm.other.trim() || !toolForm.reason.trim()} onClick={doMerge}>Merge into {b.uid}</button></div>
                </div>
              )}
              {tools === "erase" && (
                <div className="reg-grid" style={{ marginTop: ".6rem" }}>
                  <p className="reg-note wide">Name, phone, ID details, village and case notes are removed for good. Sex, age year, county, vulnerable group and case counts stay so past reports do not change. Check whether any legal retention duty applies to the case file first.</p>
                  <label>Reason<input value={toolForm.reason} onChange={(e) => setToolForm({ ...toolForm, reason: e.target.value })} placeholder="e.g. the person asked for their data to be erased" /></label>
                  <label>Type ERASE to confirm<input value={toolForm.typed} onChange={(e) => setToolForm({ ...toolForm, typed: e.target.value })} /></label>
                  <div className="row wide"><button type="button" className="danger" disabled={busy || !toolForm.reason.trim()} onClick={doErase}>Erase details</button></div>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="modal-foot"><button type="button" className="ghost" onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}
