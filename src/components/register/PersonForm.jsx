import { useState } from "react";
import { PURPOSES, METHODS, ID_TYPES, SEXES, VULNERABILITIES, ageOf, findMatches, registerPerson, enrollPerson } from "../../lib/register.js";

const EMPTY = {
  first_name: "", last_name: "", other_names: "", sex: "", date_of_birth: "", age: "", dobMode: "dob", disability: false, disability_note: "",
  vulnerabilities: [], phone: "", id_type: "national_id", id_number: "", county: "", sub_county: "", ward: "", village: "",
};

// Adds one person: details, a duplicate check, then consent. Nobody is saved without consent to keep their records.
export default function PersonForm({ projects, defaultProject, onClose, onSaved }) {
  const [f, setF] = useState(EMPTY);
  const [projectId, setProjectId] = useState(defaultProject || (projects.length === 1 ? projects[0].id : ""));
  const [consent, setConsent] = useState({ given_by: "self", guardian_name: "", guardian_relationship: "", method: "written", language: "English", purposes: { service_records: false } });
  const [matches, setMatches] = useState(null); // null = not checked yet
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k, v) => { setF((p) => ({ ...p, [k]: v })); setMatches(null); };
  const setC = (k, v) => setConsent((p) => ({ ...p, [k]: v }));

  // Estimated age is stored as 1 July of the birth year and flagged as estimated.
  const dob = f.dobMode === "age" && f.age !== "" ? `${new Date().getFullYear() - Number(f.age)}-07-01` : f.date_of_birth;
  const age = f.dobMode === "age" && f.age !== "" ? Number(f.age) : ageOf(f.date_of_birth);
  const isChild = age != null && age < 18;
  const guardian = isChild || consent.given_by === "guardian";
  const toggleVuln = (v) => set("vulnerabilities", f.vulnerabilities.includes(v) ? f.vulnerabilities.filter((x) => x !== v) : [...f.vulnerabilities, v]);

  function problem() {
    if (!projectId) return "Choose the project.";
    if (!f.first_name.trim() || !f.last_name.trim()) return "First and last name are required.";
    if (!dob) return "Enter the date of birth, or switch to estimated age.";
    if (!consent.purposes.service_records) return "Consent to keep the person's records is required before they can be registered.";
    if (guardian && !consent.guardian_name.trim()) return "Enter the name of the parent or guardian giving consent.";
    return "";
  }

  async function save(confirmedDistinct) {
    const p = problem();
    if (p) return setError(p);
    setError(""); setBusy(true);
    if (!confirmedDistinct && matches === null) {
      const { data, error: err } = await findMatches({ ...f, date_of_birth: dob });
      if (err) { setBusy(false); return setError(err); }
      if (data && data.length) { setMatches(data); setBusy(false); return; }
    }
    const { data, error: err } = await registerPerson({
      ...f, date_of_birth: dob, age_estimated: f.dobMode === "age", project_id: projectId, confirmed_distinct: !!confirmedDistinct,
      consent: { ...consent, given_by: guardian ? "guardian" : "self" },
    });
    setBusy(false);
    if (err) return setError(err);
    onSaved(data.id, true);
  }

  async function sameAsExisting(m) {
    setBusy(true); setError("");
    const { error: err } = await enrollPerson(m.id, projectId);
    setBusy(false);
    if (err) return setError(err);
    onSaved(m.id, false);
  }

  const sameId = (matches || []).some((m) => m.reasons.includes("Same ID number"));

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label="Add a person">
        <div className="modal-head"><div><h2>Add a person</h2><small>The system gives them a unique ID and checks the register for the same person first.</small></div></div>
        <div className="modal-body">
          <div className="reg-grid">
            <label className="wide">Project<select value={projectId} onChange={(e) => { setProjectId(e.target.value); setMatches(null); }}><option value="">Choose a project…</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</select></label>
            <label>First name<input value={f.first_name} onChange={(e) => set("first_name", e.target.value)} autoComplete="off" /></label>
            <label>Last name<input value={f.last_name} onChange={(e) => set("last_name", e.target.value)} autoComplete="off" /></label>
            <label>Other names <small>(optional)</small><input value={f.other_names} onChange={(e) => set("other_names", e.target.value)} autoComplete="off" /></label>
            <label>Sex<select value={f.sex} onChange={(e) => set("sex", e.target.value)}><option value="">Not stated</option>{SEXES.map((s) => <option key={s}>{s}</option>)}</select></label>
            <label>{f.dobMode === "dob" ? "Date of birth" : "Estimated age (years)"}
              {f.dobMode === "dob"
                ? <input type="date" max={new Date().toISOString().slice(0, 10)} value={f.date_of_birth} onChange={(e) => set("date_of_birth", e.target.value)} />
                : <input type="number" min="0" max="120" value={f.age} onChange={(e) => set("age", e.target.value)} />}
              <button type="button" className="link" onClick={() => set("dobMode", f.dobMode === "dob" ? "age" : "dob")}>{f.dobMode === "dob" ? "Don't know the date? Enter an age" : "Enter a date of birth instead"}</button>
            </label>
            <label>Phone <small>(optional)</small><input type="tel" value={f.phone} onChange={(e) => set("phone", e.target.value)} placeholder="07xx xxx xxx" autoComplete="off" /></label>
            <label>ID type<select value={f.id_type} onChange={(e) => set("id_type", e.target.value)}>{ID_TYPES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label>ID number <small>(only used to spot duplicates; not stored)</small><input value={f.id_number} onChange={(e) => set("id_number", e.target.value)} disabled={f.id_type === "none"} autoComplete="off" /></label>
            <label>County<input value={f.county} onChange={(e) => set("county", e.target.value)} /></label>
            <label>Sub-county<input value={f.sub_county} onChange={(e) => set("sub_county", e.target.value)} /></label>
            <label>Ward<input value={f.ward} onChange={(e) => set("ward", e.target.value)} /></label>
            <label>Village / area<input value={f.village} onChange={(e) => set("village", e.target.value)} /></label>
            <div className="wide">
              <label className="reg-consent"><input type="checkbox" checked={f.disability} onChange={(e) => set("disability", e.target.checked)} /> <span>Person with a disability</span></label>
              {f.disability && <label>Note <small>(optional, e.g. type of disability or support needed)</small><input value={f.disability_note} onChange={(e) => set("disability_note", e.target.value)} /></label>}
            </div>
            <div className="wide"><small>Vulnerable group (tick all that apply)</small>
              <div className="reg-tags">{VULNERABILITIES.map((v) => <label key={v} className={f.vulnerabilities.includes(v) ? "on" : ""}><input type="checkbox" checked={f.vulnerabilities.includes(v)} onChange={() => toggleVuln(v)} />{v}</label>)}</div>
            </div>
          </div>

          <div className="reg-section">
            <h3>Consent (Data Protection Act, 2019)</h3>
            <p className="reg-note">Read the privacy notice to the person in a language they understand, then record what they agreed to. They can withdraw any of these later.</p>
            {isChild && <p className="notice warn-note">This person is under 18, so a parent or guardian must give consent.</p>}
            <div className="reg-grid">
              <label>Consent given by<select value={guardian ? "guardian" : consent.given_by} onChange={(e) => setC("given_by", e.target.value)} disabled={isChild}><option value="self">The person</option><option value="guardian">Parent or guardian</option></select></label>
              {guardian && <label>Guardian's name<input value={consent.guardian_name} onChange={(e) => setC("guardian_name", e.target.value)} /></label>}
              {guardian && <label>Relationship<input value={consent.guardian_relationship} onChange={(e) => setC("guardian_relationship", e.target.value)} placeholder="Mother, father, guardian…" /></label>}
              <label>How consent was recorded<select value={consent.method} onChange={(e) => setC("method", e.target.value)}>{METHODS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              <label>Language used<input value={consent.language} onChange={(e) => setC("language", e.target.value)} /></label>
            </div>
            <div style={{ marginTop: ".5rem" }}>
              {PURPOSES.map((p) => (
                <label key={p.key} className="reg-consent">
                  <input type="checkbox" checked={!!consent.purposes[p.key]} onChange={(e) => setConsent((c) => ({ ...c, purposes: { ...c.purposes, [p.key]: e.target.checked } }))} />
                  <span>{p.label}{p.required ? " *" : ""}<small>{p.help}</small></span>
                </label>
              ))}
            </div>
          </div>

          {matches && matches.length > 0 && (
            <div className="reg-section">
              <h3>Is this person already in the register?</h3>
              {matches.map((m) => (
                <div key={m.id} className={"reg-match" + (m.score >= 0.85 ? " strong" : "")}>
                  <div><strong>{m.display_name}</strong> · {m.uid}<br /><small>{[m.sex, m.birth_year && "born " + m.birth_year, m.ward].filter(Boolean).join(" · ")} — {m.reasons.join(", ")}</small>
                    {!m.can_open && <><br /><small>Registered under another project. Adding them to your project lets you see their record.</small></>}</div>
                  <button type="button" disabled={busy} onClick={() => sameAsExisting(m)}>Same person: add to my project</button>
                </div>
              ))}
              {sameId
                ? <p className="error">This ID number is already registered, so a new record cannot be created. Use the match above.</p>
                : <button type="button" className="ghost" disabled={busy} onClick={() => save(true)}>These are different people: save as new</button>}
            </div>
          )}
          {error && <p className="error">{error}</p>}
        </div>
        <div className="modal-foot">
          <button type="button" className="ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" onClick={() => save(false)} disabled={busy || (matches && matches.length > 0)}>{busy ? "Working…" : "Check for duplicates and save"}</button>
        </div>
      </div>
    </div>
  );
}
