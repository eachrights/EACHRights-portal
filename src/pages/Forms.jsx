import { useProject } from "../lib/projectContext.jsx";
import { useEffect, useRef, useState } from "react";
import { supabase } from "../supabaseClient";
import { removeRow, changeRow, ask } from "../lib/crud";
import RowActions from "../components/RowActions.jsx";
import { FileInput, FileLinks, FILE_TYPES, filesOf, removeStored } from "../components/Evidence.jsx";
import { isCross, gridOf } from "../lib/disaggregation.js";
import { cacheForms, readCachedForms, sendSubmission, useQueue, discardQueued, isNetworkError } from "../lib/offline.js";

const TYPES = [["text", "Short text"], ["textarea", "Long text"], ["number", "Number"], ["date", "Date"], ["select", "Choice (one)"], ["multiselect", "Multiple choice"], ["gps", "GPS location"], ["photo", "Photo"], ["file", "File upload"], ["repeat", "Repeating group"]];
const SUB_TYPES = TYPES.filter(([v]) => ["text", "textarea", "number", "date", "select", "multiselect"].includes(v));
const newChild = () => ({ id: Math.random().toString(36).slice(2, 10), label: "", type: "text", required: false, options: "" });
const newField = () => ({ id: Math.random().toString(36).slice(2, 10), label: "", type: "text", required: false, options: "" });
const optionsOf = (f) => (f.options || "").split(",").map((s) => s.trim()).filter(Boolean);

// ---- Shared by Fill in, Data table (edit) and Approvals -------------------------------------
// Answers: text/number/date/select = value, multiselect = array of choices, gps = { lat, lng, accuracy }.
const SHOW_OPS = [["equals", "is"], ["not_equals", "is not"], ["contains", "includes"], ["filled", "has any answer"]];
const isEmpty = (v) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

// Rows of a repeating group that have at least one answer (blank rows are ignored everywhere).
export const cleanRows = (f, rows) => (Array.isArray(rows) ? rows : []).filter((row) => (f.children || []).some((c) => !isEmpty(row?.[c.id])));

export function answerText(f, v) {
  if (isEmpty(v)) return "";
  if (FILE_TYPES.includes(f.type)) return [].concat(v).map((x) => x.name).join("; ");
  if (f.type === "repeat") return cleanRows(f, v).map((row) => (f.children || []).map((c) => answerText(c, row[c.id])).filter(Boolean).join(", ")).join(" | ");
  if (f.type === "multiselect") return [].concat(v).join("; ");
  if (f.type === "gps") return v.lat != null ? `${Number(v.lat).toFixed(5)}, ${Number(v.lng).toFixed(5)}${v.accuracy ? ` (±${Math.round(v.accuracy)} m)` : ""}` : "";
  return String(v);
}

// Skip logic: a question with showIf is shown only when the question it points to matches.
export function isVisible(f, answers, fields) {
  const r = f.showIf;
  if (!r || !r.field) return true;
  const src = fields.find((x) => x.id === r.field);
  if (src && !isVisible(src, answers, fields)) return false; // hidden parents hide their children
  const v = answers[r.field];
  if (r.op === "filled") return !isEmpty(v);
  const want = String(r.value ?? "").trim().toLowerCase();
  const has = (Array.isArray(v) ? v : [v]).map((x) => String(x ?? "").trim().toLowerCase());
  if (r.op === "contains") return has.includes(want);
  if (r.op === "not_equals") return !has.includes(want);
  return has.includes(want);
}

// Returns an error message, or "" when every visible question is answered correctly.
export function validateAnswers(fields, answers) {
  for (const f of fields) {
    if (!isVisible(f, answers, fields)) continue;
    const v = answers[f.id];
    if (f.type === "repeat") {
      const rows = cleanRows(f, v);
      if (!rows.length) { if (f.required) return `"${f.label}" needs at least one entry.`; continue; }
      if (f.minRows && rows.length < Number(f.minRows)) return `"${f.label}" needs at least ${f.minRows} entries.`;
      if (f.maxRows && rows.length > Number(f.maxRows)) return `"${f.label}" allows at most ${f.maxRows} entries.`;
      for (const [n, row] of rows.entries()) for (const c of f.children || []) {
        const cv = row[c.id];
        if (isEmpty(cv)) { if (c.required) return `"${f.label}" entry ${n + 1}: "${c.label}" is required.`; continue; }
        if (c.type === "number" && ((c.min !== undefined && c.min !== "" && cv < Number(c.min)) || (c.max !== undefined && c.max !== "" && cv > Number(c.max))))
          return `"${f.label}" entry ${n + 1}: "${c.label}" is outside the allowed range (${c.min || "no minimum"} to ${c.max || "no maximum"}).`;
      }
      continue;
    }
    if (isEmpty(v)) { if (f.required) return `"${f.label}" is required.`; continue; }
    if (f.type === "number") {
      if (f.min !== undefined && f.min !== "" && v < Number(f.min)) return `"${f.label}" must be at least ${f.min}.`;
      if (f.max !== undefined && f.max !== "" && v > Number(f.max)) return `"${f.label}" must be at most ${f.max}.`;
    }
    if ((f.type === "text" || f.type === "textarea") && f.maxLength && String(v).length > Number(f.maxLength))
      return `"${f.label}" must be at most ${f.maxLength} characters.`;
    if (f.type === "text" && f.pattern) {
      let ok = true;
      try { ok = new RegExp(`^(?:${f.pattern})$`).test(String(v)); } catch { /* bad pattern in the form: do not block staff */ }
      if (!ok) return `"${f.label}" is not in the expected format${f.patternHint ? ` (${f.patternHint})` : ""}.`;
    }
  }
  return "";
}

// Keeps only the answers to questions that are visible (so a hidden question never leaves stale data).
export const visibleAnswers = (fields, answers) =>
  Object.fromEntries(
    fields.filter((f) => isVisible(f, answers, fields))
      .map((f) => [f.id, f.type === "repeat" ? cleanRows(f, answers[f.id]) : answers[f.id]])
      .filter(([, v]) => !isEmpty(v))
  );

function GpsInput({ value, onChange }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  function capture() {
    setMsg("");
    if (!navigator.geolocation) return setMsg("This device does not support location.");
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      (p) => { setBusy(false); onChange({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }); },
      (e) => { setBusy(false); setMsg(e.code === 1 ? "Location is blocked. Allow it in the browser settings and try again." : "Could not get a location. Try again outdoors or with signal."); },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }
    );
  }
  return (
    <span className="gps-input">
      <span className="row">
        <button type="button" className="ghost" onClick={capture} disabled={busy}>{busy ? "Getting location…" : value?.lat != null ? "Update location" : "Capture location"}</button>
        {value?.lat != null && <button type="button" className="ghost" onClick={() => onChange("")}>Clear</button>}
      </span>
      {value?.lat != null && <small>{answerText({ type: "gps" }, value)}</small>}
      {msg && <small className="error">{msg}</small>}
    </span>
  );
}

// A repeating group: the same small set of questions answered once per item (for example per participant).
function RepeatInput({ f, value, onChange }) {
  const rows = Array.isArray(value) ? value : [];
  const max = Number(f.maxRows) || 100;
  const setCell = (i, id, v) => onChange(rows.map((r, j) => (j === i ? { ...r, [id]: v } : r)));
  return (
    <span className="repeat">
      {rows.map((row, i) => (
        <span className="repeat-row" key={i}>
          <span className="repeat-head"><strong>{f.label} {i + 1}</strong><button type="button" className="ghost" onClick={() => onChange(rows.filter((_, j) => j !== i))}>Remove</button></span>
          <span className="grid">
            {(f.children || []).map((c) => {
              const Wrap = c.type === "multiselect" ? "div" : "label";
              return (
                <Wrap key={c.id} className={"field" + (c.type === "multiselect" ? " wide" : "")}>
                  {c.label}{c.required ? " *" : ""}
                  <FieldInput f={c} value={row[c.id]} onChange={(v) => setCell(i, c.id, v)} />
                </Wrap>
              );
            })}
          </span>
        </span>
      ))}
      {rows.length < max && <span><button type="button" className="ghost" onClick={() => onChange([...rows, {}])}>{rows.length ? "Add another" : "Add an entry"}</button></span>}
    </span>
  );
}

// One question's input. Used when filling in a form and when editing a submission.
export function FieldInput({ f, value, onChange, rows }) {
  const opts = optionsOf(f);
  if (f.type === "textarea") return <textarea rows={rows} value={value || ""} onChange={(e) => onChange(e.target.value)} />;
  if (f.type === "select") return (
    <select value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
      <option value="">Select</option>
      {opts.map((o) => <option key={o}>{o}</option>)}
      {value && !opts.includes(String(value)) && <option>{value}</option>}
    </select>
  );
  if (f.type === "multiselect") {
    const cur = Array.isArray(value) ? value : [];
    const all = [...opts, ...cur.filter((c) => !opts.includes(c))];
    return (
      <span className="multi">
        {all.map((o) => (
          <label key={o} className="inline">
            <input type="checkbox" checked={cur.includes(o)} onChange={(e) => onChange(e.target.checked ? [...cur, o] : cur.filter((c) => c !== o))} />{o}
          </label>
        ))}
      </span>
    );
  }
  if (f.type === "gps") return <GpsInput value={value} onChange={onChange} />;
  if (f.type === "photo") return <FileInput files={Array.isArray(value) ? value : []} onChange={onChange} photo max={Number(f.maxFiles) || 3} />;
  if (f.type === "file") return <FileInput files={Array.isArray(value) ? value : []} onChange={onChange} max={Number(f.maxFiles) || 5} />;
  if (f.type === "repeat") return <RepeatInput f={f} value={value} onChange={onChange} />;
  if (f.type === "number") return <input type="number" min={f.min !== "" ? f.min : undefined} max={f.max !== "" ? f.max : undefined} value={value ?? ""} onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))} />;
  return <input type={f.type} maxLength={f.maxLength || undefined} value={value ?? ""} onChange={(e) => onChange(e.target.value)} />;
}
export const WIDE = ["textarea", "multiselect", "gps", "photo", "file", "repeat"];

// Read-only display of one answer (Approvals, Data table). compact = for a table cell.
export function AnswerView({ f, value, compact }) {
  if (isEmpty(value)) return compact ? null : <small>No answer</small>;
  if (FILE_TYPES.includes(f.type)) return <FileLinks files={value} />;
  if (f.type === "repeat") {
    const rows = cleanRows(f, value);
    const line = (r) => (f.children || []).map((c) => answerText(c, r[c.id])).filter(Boolean).join(", ");
    if (compact) return <details><summary>{rows.length} {rows.length === 1 ? "entry" : "entries"}</summary>{rows.map((r, i) => <small key={i} style={{ display: "block" }}>{i + 1}. {line(r)}</small>)}</details>;
    return (
      <table className="mini">
        <thead><tr><th>#</th>{(f.children || []).map((c) => <th key={c.id}>{c.label}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}><td>{i + 1}</td>{(f.children || []).map((c) => <td key={c.id}>{answerText(c, r[c.id])}</td>)}</tr>)}</tbody>
      </table>
    );
  }
  return answerText(f, value);
}

const TYPE_BY_LABEL = { "short text": "text", text: "text", "long text": "textarea", textarea: "textarea", number: "number", date: "date", choice: "select", "choice (one)": "select", select: "select", "multiple choice": "multiselect", "multi-select": "multiselect", multiselect: "multiselect", "gps location": "gps", gps: "gps", location: "gps", photo: "photo", "file upload": "file", file: "file", attachment: "file" };

// Reads a form definition workbook ("Form" and "Questions" sheets) into a draft for the builder.
async function readFormWorkbook(file, projects, indicators) {
  const XLSX = await import("xlsx");
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const grid = (name) => {
    const n = wb.SheetNames.find((s) => s.trim().toLowerCase() === name);
    return n ? XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: "", blankrows: false }) : null;
  };
  const settingRows = grid("form"), questionRows = grid("questions");
  if (!settingRows || !questionRows) throw new Error('The workbook needs a "Form" sheet and a "Questions" sheet.');

  const s = {};
  settingRows.forEach(([k, v]) => { if (k) s[String(k).trim().toLowerCase()] = String(v ?? "").trim(); });
  if (!s["form title"]) throw new Error('The Form sheet needs a "Form title".');

  let project = null;
  if (s["project code"]) {
    project = projects.find((p) => p.code.toLowerCase() === s["project code"].toLowerCase());
    if (!project) throw new Error(`No project with code "${s["project code"]}" in the portal.`);
  }

  const head = questionRows.findIndex((r) => String(r[0]).trim().toLowerCase() === "question");
  if (head < 0) throw new Error('The Questions sheet needs a header row starting with "Question".');
  const fields = [];
  for (const [label, type, required, options] of questionRows.slice(head + 1)) {
    const text = String(label ?? "").trim();
    if (!text) continue;
    const t = TYPE_BY_LABEL[String(type || "Short text").trim().toLowerCase()];
    if (!t) throw new Error(`Question "${text}" has an unknown type "${type}". Use Short text, Long text, Number, Date, Choice, Multiple choice, GPS location, Photo or File upload. Repeating groups are built in the form builder.`);
    fields.push({ ...newField(), label: text, type: t, required: /^(yes|y|true|1)$/i.test(String(required).trim()), options: ["select", "multiselect"].includes(t) ? String(options ?? "").trim() : "" });
  }
  if (!fields.length) throw new Error("The Questions sheet has no questions.");

  let indicator = null, valueField = null;
  if (s["feeds indicator code"]) {
    if (!project) throw new Error("To feed an indicator, the form needs a Project code.");
    indicator = indicators.find((i) => i.project_id === project.id && (i.code || "").toLowerCase() === s["feeds indicator code"].toLowerCase());
    if (!indicator) throw new Error(`Project ${project.code} has no indicator with code "${s["feeds indicator code"]}".`);
    valueField = fields.find((f) => f.type === "number" && f.label.toLowerCase() === (s["value question"] || "").toLowerCase());
    if (!valueField) throw new Error(`"Value question" must match one of the Number questions exactly (got "${s["value question"] || ""}").`);
  }

  return {
    title: s["form title"], description: s["description"] || "", project_id: project?.id || "",
    status: s["status"] === "archived" ? "archived" : "active",
    indicator_id: indicator?.id || "", value_field_id: valueField?.id || "", fields,
  };
}

function FillForm({ form }) {
  const [answers, setAnswers] = useState({});
  const [error, setError] = useState("");
  const [sent, setSent] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (id, v) => { setSent(""); setAnswers({ ...answers, [id]: v }); };

  async function submit(e) {
    e.preventDefault();
    setError("");
    const problem = validateAnswers(form.fields, answers);
    if (problem) return setError(problem);
    setBusy(true);
    const r = await sendSubmission(form, visibleAnswers(form.fields, answers));
    setBusy(false);
    if (r.status === "error") return setError(typeof r.error === "string" ? r.error : r.error?.message || "Could not submit.");
    setAnswers({});
    setSent(r.status);
  }

  return (
    <form className="card" onSubmit={submit}>
      <h2>{form.title}</h2>
      {form.description && <p><small>{form.description}</small></p>}
      <div className="grid">
        {form.fields.filter((f) => isVisible(f, answers, form.fields)).map((f) => {
          const Wrap = WIDE.includes(f.type) ? "div" : "label";
          return (
            <Wrap key={f.id} className={"field" + (WIDE.includes(f.type) ? " wide" : "")}>
              {f.label}{f.required ? " *" : ""}
              <FieldInput f={f} value={answers[f.id]} onChange={(v) => set(f.id, v)} />
              {f.help && <small>{f.help}</small>}
            </Wrap>
          );
        })}
      </div>
      {error && <p className="error">{error}</p>}
      {sent === "sent" && <p className="notice">Submitted for review.</p>}
      {sent === "queued" && <p className="notice warn-note">No connection right now. Saved on this device and it will be sent automatically when you are back online.</p>}
      <p><button type="submit" disabled={busy}>{busy ? "Submitting…" : "Submit"}</button></p>
    </form>
  );
}

function Builder({ projects, indicators, form, onSaved, onCancel }) {
  const { projectId: currentProject } = useProject();
  const [f, setF] = useState(form || { title: "", description: "", project_id: currentProject || "", status: "active", indicator_id: "", value_field_id: "", breakdown_map: {}, fields: [newField()] });
  const [error, setError] = useState("");
  const [applyOld, setApplyOld] = useState(false);
  const ind = indicators.find((i) => i.id === f.indicator_id);
  const valueQ = f.fields.find((x) => x.id === f.value_field_id);
  const dims = ind?.disagg_config || [];
  const map = f.breakdown_map || {};
  const setMap = (key, entry) => setF({ ...f, breakdown_map: { ...map, [key]: entry } });
  // Keep only the settings that still point at questions that exist (a deleted question must not leave a dead setting behind).
  const cleanMap = () => {
    const out = {};
    if (!ind || !valueQ) return out;
    const kids = new Set((valueQ.children || []).map((c) => c.id));
    const numbers = new Set(f.fields.filter((x) => x.type === "number" && x.id !== valueQ.id).map((x) => x.id));
    for (const d of dims) {
      const m = map[d.key];
      if (!m) continue;
      if (valueQ.type === "repeat") {
        if (isCross(d) && kids.has(m.fields?.[0]) && kids.has(m.fields?.[1])) out[d.key] = { fields: [m.fields[0], m.fields[1]] };
        else if (!isCross(d) && kids.has(m.field)) out[d.key] = { field: m.field };
      } else if (valueQ.type === "number" && !isCross(d) && m.numbers) {
        const nums = Object.fromEntries(Object.entries(m.numbers).filter(([, q]) => numbers.has(q)));
        if (Object.keys(nums).length) out[d.key] = { numbers: nums };
      }
    }
    return out;
  };
  const setField = (i, patch) => setF({ ...f, fields: f.fields.map((x, j) => (j === i ? { ...x, ...patch } : x)) });

  async function save() {
    setError("");
    const payload = {
      title: f.title, description: f.description, project_id: f.project_id || null,
      status: f.status, fields: f.fields.filter((x) => x.label.trim()).map((x) => JSON.parse(JSON.stringify(x.type === "repeat" ? { ...x, children: (x.children || []).filter((c) => c.label.trim()) } : x))),
      indicator_id: f.indicator_id || null, value_field_id: f.indicator_id ? f.value_field_id || null : null,
      breakdown_map: f.indicator_id && f.value_field_id ? cleanMap() : {},
    };
    const q = form?.id ? supabase.from("forms").update(payload).eq("id", form.id) : supabase.from("forms").insert(payload);
    const { error } = await q;
    if (error) return setError(/breakdown_map/.test(error.message) ? "Breakdowns from forms are not set up yet. Run supabase/schema_v37.sql in the SQL Editor." : error.message);
    if (applyOld && form?.id && Object.keys(payload.breakdown_map).length) {
      const r = await supabase.rpc("refresh_form_breakdowns", { p_form: form.id });
      if (r.error) return onSaved(`Form saved, but the breakdowns could not be applied to approved submissions: ${r.error.message}`);
      return onSaved(`Form saved. Breakdowns added to ${r.data.updated} approved submission${r.data.updated === 1 ? "" : "s"}${r.data.skipped ? `; ${r.data.skipped} could not change (for example the period is locked)` : ""}.`);
    }
    onSaved();
  }

  return (
    <div className="card">
      <div className="grid">
        <label>Form title<input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
        <label>Project
          <select value={f.project_id || ""} onChange={(e) => setF({ ...f, project_id: e.target.value })}>
            <option value="">Not tied to a project</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.code}: {p.name}</option>)}
          </select>
        </label>
        <label>Status
          <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            <option value="active">Active</option><option value="archived">Archived</option>
          </select>
        </label>
        <label className="wide">Description (optional)<input value={f.description || ""} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
        <label>Feeds indicator (optional)
          <select value={f.indicator_id || ""} onChange={(e) => setF({ ...f, indicator_id: e.target.value, value_field_id: "", breakdown_map: {} })}>
            <option value="">None</option>
            {indicators.map((i) => <option key={i.id} value={i.id}>{i.projects?.code}: {i.name}</option>)}
          </select>
        </label>
        {f.indicator_id && (
          <label>Value comes from question
            <select value={f.value_field_id || ""} onChange={(e) => setF({ ...f, value_field_id: e.target.value, breakdown_map: {} })}>
              <option value="">Select a question</option>
              {f.fields.filter((x) => ["number", "repeat"].includes(x.type) && x.label.trim()).map((x) => <option key={x.id} value={x.id}>{x.type === "repeat" ? `Number of entries in: ${x.label}` : x.label}</option>)}
            </select>
          </label>
        )}
        {ind && valueQ && dims.length > 0 && (
          <div className="wide breakdown-map">
            <strong>Breakdowns from this form</strong>{" "}
            <small>{valueQ.type === "repeat"
              ? "Each entry in the group is one person. Choose the question inside the group that tells you the sex, age group and so on. Entries left blank are counted as \"Not stated\"."
              : "Choose which number question gives the count for each group. Anything the numbers do not cover is counted as \"Not stated\"."}</small>
            {dims.map((d) => {
              if (valueQ.type === "repeat") {
                const kids = (valueQ.children || []).filter((c) => ["select", "text"].includes(c.type) && c.label.trim());
                const pick = (v, onPick) => (
                  <select value={v || ""} onChange={(e) => onPick(e.target.value)}>
                    <option value="">Not collected</option>
                    {kids.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                  </select>
                );
                if (isCross(d)) {
                  const src = gridOf(dims, d);
                  if (!src) return null;
                  const fl = map[d.key]?.fields || ["", ""];
                  return (
                    <div className="breakdown-row" key={d.key}>
                      <span>{d.label}</span>
                      <label>{src.a.label} {pick(fl[0], (v) => setMap(d.key, { fields: [v, fl[1] || ""] }))}</label>
                      <label>{src.b.label} {pick(fl[1], (v) => setMap(d.key, { fields: [fl[0] || "", v] }))}</label>
                    </div>
                  );
                }
                return <div className="breakdown-row" key={d.key}><label>{d.label} {pick(map[d.key]?.field, (v) => setMap(d.key, { field: v }))}</label></div>;
              }
              if (isCross(d)) return <p key={d.key}><small>{d.label}: a grid needs the value to be the number of entries in a repeating group, one person per entry.</small></p>;
              const nums = f.fields.filter((x) => x.type === "number" && x.id !== valueQ.id && x.label.trim());
              return (
                <fieldset className="breakdown-dim" key={d.key}>
                  <legend>{d.label}</legend>
                  <div className="breakdown-cells">
                    {d.options.map((o) => (
                      <label key={o}>{o}
                        <select value={map[d.key]?.numbers?.[o] || ""} onChange={(e) => setMap(d.key, { numbers: { ...(map[d.key]?.numbers || {}), [o]: e.target.value } })}>
                          <option value="">Not collected</option>
                          {nums.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                        </select>
                      </label>
                    ))}
                  </div>
                </fieldset>
              );
            })}
            {form?.id && (
              <label className="inline"><input type="checkbox" checked={applyOld} onChange={(e) => setApplyOld(e.target.checked)} />Also add these breakdowns to submissions that were already approved</label>
            )}
          </div>
        )}
      </div>
      <h3>Questions</h3>
      {f.fields.map((x, i) => (
        <div className="field-row" key={x.id}>
          <input placeholder="Question" value={x.label} onChange={(e) => setField(i, { label: e.target.value })} />
          <select value={x.type} onChange={(e) => setField(i, { type: e.target.value, ...(e.target.value === "repeat" && !x.children?.length ? { children: [newChild()] } : {}) })}>
            {TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          {["select", "multiselect"].includes(x.type) ? <input placeholder="Choices, separated by commas" value={x.options} onChange={(e) => setField(i, { options: e.target.value })} /> : <span />}
          <label className="inline"><input type="checkbox" checked={x.required} onChange={(e) => setField(i, { required: e.target.checked })} />Required</label>
          <button className="ghost" onClick={() => setF({ ...f, fields: f.fields.filter((_, j) => j !== i).map((y) => (y.showIf?.field === x.id ? { ...y, showIf: undefined } : y)) })}>Remove</button>
          {x.type === "repeat" && (
            <div className="sub-questions">
              <strong>Questions asked for each entry</strong>
              {(x.children || []).map((c, k) => {
                const setChild = (patch) => setField(i, { children: x.children.map((y, j) => (j === k ? { ...y, ...patch } : y)) });
                return (
                  <div className="sub-row" key={c.id}>
                    <input placeholder="Question" value={c.label} onChange={(e) => setChild({ label: e.target.value })} />
                    <select value={c.type} onChange={(e) => setChild({ type: e.target.value })}>{SUB_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                    {["select", "multiselect"].includes(c.type) ? <input placeholder="Choices, separated by commas" value={c.options} onChange={(e) => setChild({ options: e.target.value })} /> : <span />}
                    <label className="inline"><input type="checkbox" checked={c.required} onChange={(e) => setChild({ required: e.target.checked })} />Required</label>
                    <button type="button" className="ghost" disabled={x.children.length < 2} onClick={() => setField(i, { children: x.children.filter((_, j) => j !== k) })}>Remove</button>
                  </div>
                );
              })}
              <button type="button" className="ghost" onClick={() => setField(i, { children: [...(x.children || []), newChild()] })}>Add a question to the group</button>
            </div>
          )}
          <details className="field-more">
            <summary>Rules{(x.showIf?.field || x.min || x.max || x.maxLength || x.pattern || x.minRows || x.maxRows || x.maxFiles) ? " (set)" : ""}</summary>
            <div className="grid">
              {x.type === "repeat" && <>
                <label>Fewest entries<input type="number" min="1" value={x.minRows ?? ""} onChange={(e) => setField(i, { minRows: e.target.value })} /></label>
                <label>Most entries<input type="number" min="1" value={x.maxRows ?? ""} onChange={(e) => setField(i, { maxRows: e.target.value })} /></label>
              </>}
              {["photo", "file"].includes(x.type) && <label>Most files<input type="number" min="1" max="10" value={x.maxFiles ?? ""} placeholder={x.type === "photo" ? "3" : "5"} onChange={(e) => setField(i, { maxFiles: e.target.value })} /></label>}
              {x.type === "number" && <>
                <label>Minimum<input type="number" value={x.min ?? ""} onChange={(e) => setField(i, { min: e.target.value })} /></label>
                <label>Maximum<input type="number" value={x.max ?? ""} onChange={(e) => setField(i, { max: e.target.value })} /></label>
              </>}
              {["text", "textarea"].includes(x.type) && <label>Longest answer (characters)<input type="number" min="1" value={x.maxLength ?? ""} onChange={(e) => setField(i, { maxLength: e.target.value })} /></label>}
              {x.type === "text" && <>
                <label>Required format (pattern, optional)<input placeholder="e.g. 07[0-9]{8} for a phone number" value={x.pattern ?? ""} onChange={(e) => setField(i, { pattern: e.target.value })} /></label>
                <label>Format hint shown on error<input placeholder="e.g. 10 digits starting 07" value={x.patternHint ?? ""} onChange={(e) => setField(i, { patternHint: e.target.value })} /></label>
              </>}
              <label className="wide">Help text under the question (optional)<input value={x.help ?? ""} onChange={(e) => setField(i, { help: e.target.value })} /></label>
              <label>Show this question only if
                <select value={x.showIf?.field || ""} onChange={(e) => setField(i, { showIf: e.target.value ? { field: e.target.value, op: "equals", value: "" } : undefined })}>
                  <option value="">Always show</option>
                  {f.fields.slice(0, i).filter((y) => y.label.trim() && !["gps", "photo", "file", "repeat"].includes(y.type)).map((y) => <option key={y.id} value={y.id}>{y.label}</option>)}
                </select>
              </label>
              {x.showIf?.field && <>
                <label>…<select value={x.showIf.op} onChange={(e) => setField(i, { showIf: { ...x.showIf, op: e.target.value } })}>{SHOW_OPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                {x.showIf.op !== "filled" && (() => {
                  const src = f.fields.find((y) => y.id === x.showIf.field);
                  const list = src && ["select", "multiselect"].includes(src.type) ? optionsOf(src) : null;
                  return list
                    ? <label>Answer<select value={x.showIf.value} onChange={(e) => setField(i, { showIf: { ...x.showIf, value: e.target.value } })}><option value="">Select</option>{list.map((o) => <option key={o}>{o}</option>)}</select></label>
                    : <label>Answer<input value={x.showIf.value} onChange={(e) => setField(i, { showIf: { ...x.showIf, value: e.target.value } })} /></label>;
                })()}
              </>}
            </div>
          </details>
        </div>
      ))}
      <p className="row">
        <button className="ghost" onClick={() => setF({ ...f, fields: [...f.fields, newField()] })}>Add question</button>
        <button onClick={save} disabled={!f.title || !f.fields.some((x) => x.label.trim()) || (f.indicator_id && !f.value_field_id) || f.fields.some((x) => x.type === "repeat" && x.label.trim() && !(x.children || []).some((c) => c.label.trim()))}>Save form</button>
        <button className="ghost" onClick={onCancel}>Cancel</button>
      </p>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

export default function Forms({ canManage }) {
  const { projectId } = useProject();
  const [forms, setForms] = useState([]);
  const [projects, setProjects] = useState([]);
  const [indicators, setIndicators] = useState([]);
  const [mode, setMode] = useState("fill");
  const [pick, setPick] = useState("");
  const [editing, setEditing] = useState(null);
  const [note, setNote] = useState(null);
  const [offline, setOffline] = useState(false);
  const queue = useQueue();
  const fileRef = useRef(null);

  async function onImport(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const draft = await readFormWorkbook(file, projects, indicators);
      setNote({ type: "ok", text: `Read "${draft.title}" with ${draft.fields.length} questions. Check it, then click Save form.` });
      setEditing({ draft });
    } catch (err) {
      setNote({ type: "error", text: err.message });
    }
  }

  async function load() {
    const [f, p, i] = await Promise.all([
      supabase.from("forms").select("*, projects(code)").order("created_at", { ascending: false }),
      supabase.from("projects").select("id, code, name").order("code"),
      supabase.from("indicators").select("id, code, name, project_id, disagg_config, projects(code)").order("name"),
    ]);
    if (f.error && isNetworkError(f.error)) {
      // No signal: show the forms saved on this device the last time they loaded.
      const c = readCachedForms();
      if (c) { setForms((c.forms || []).filter((x) => !projectId || x.project_id === projectId)); setProjects(c.projects || []); setIndicators(c.indicators || []); setOffline(true); }
      return;
    }
    setOffline(false);
    setForms((f.data || []).filter((x) => !projectId || x.project_id === projectId)); setProjects(p.data || []); setIndicators(i.data || []);
    cacheForms({ forms: f.data || [], projects: p.data || [], indicators: i.data || [] });
  }
  useEffect(() => { load(); }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const again = () => load(); window.addEventListener("online", again); return () => window.removeEventListener("online", again); }, []);

  async function deleteForm(f) {
    const { count } = await supabase.from("form_submissions").select("id", { count: "exact", head: true }).eq("form_id", f.id);
    const text = count
      ? `Delete "${f.title}"?\n\nIts ${count} submission(s) will be deleted too, along with any indicator values they created. If you only want to stop new submissions, archive the form instead.`
      : `Delete "${f.title}"?`;
    if (!ask(text)) return;
    const files = await filesOf("form_id", f.id);
    const err = await removeRow("forms", f.id);
    if (!err) removeStored(files);
    setNote(err ? { type: "error", text: err } : { type: "ok", text: `"${f.title}" deleted` });
    if (pick === f.id) setPick("");
    load();
  }
  async function toggleArchive(f) {
    const err = await changeRow("forms", f.id, { status: f.status === "active" ? "archived" : "active" });
    setNote(err ? { type: "error", text: err } : null);
    load();
  }

  const active = forms.filter((f) => f.status === "active");
  const chosen = active.find((f) => f.id === pick);

  return (
    <section>
      <h1>Forms</h1>
      {canManage && (
        <div className="tabs">
          <button className={mode === "fill" ? "on" : ""} onClick={() => setMode("fill")}>Fill in a form</button>
          <button className={mode === "build" ? "on" : ""} onClick={() => { setMode("build"); setEditing(null); }}>Build forms</button>
        </div>
      )}

      {offline && <p className="notice warn-note">You are offline. These are the forms saved on this device. Anything you submit is kept here and sent when you are back online.</p>}
      {queue.items.length > 0 && (
        <div className="card queue-card">
          <div className="row">
            <strong>{queue.items.length} submission{queue.items.length === 1 ? "" : "s"} saved on this device, waiting to send</strong>
            <button className="ghost" onClick={queue.syncNow} disabled={queue.busy || !navigator.onLine}>{queue.busy ? "Sending…" : "Send now"}</button>
          </div>
          <ul className="plain">
            {queue.items.map((q) => (
              <li key={q.key}>
                {q.form.title} <small>· {new Date(q.createdAt).toLocaleString()}</small>
                {q.lastError && <small className="error"> Could not be sent: {q.lastError}</small>}
                {q.lastError && <button className="ghost" onClick={() => ask("Discard this saved submission? It has not been sent.") && discardQueued(q.key)}>Discard</button>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {mode === "fill" && (
        <>
          <div className="card row">
            <label>Form
              <select value={pick} onChange={(e) => setPick(e.target.value)}>
                <option value="">{active.length ? "Select a form" : "No active forms yet"}</option>
                {active.map((f) => <option key={f.id} value={f.id}>{f.title}{f.projects?.code ? ` (${f.projects.code})` : ""}</option>)}
              </select>
            </label>
          </div>
          {chosen && <FillForm key={chosen.id} form={chosen} />}
        </>
      )}

      {note && <p className={note.type === "ok" ? "notice" : "error"}>{note.text}</p>}
      {mode === "build" && canManage && (editing !== null ? (
        <Builder projects={projects} indicators={indicators} form={editing.id ? editing : editing.draft || null} onSaved={(msg) => { setEditing(null); setNote(msg ? { type: "ok", text: msg } : null); load(); }} onCancel={() => setEditing(null)} />
      ) : (
        <>
          <p className="row">
            <button onClick={() => { setNote(null); setEditing({}); }}>New form</button>
            <button className="ghost" onClick={() => fileRef.current?.click()}>Import from Excel</button>
            <input ref={fileRef} type="file" accept=".xlsx" hidden onChange={onImport} />
          </p>
          <table>
            <thead><tr><th>Title</th><th>Project</th><th>Questions</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {forms.map((f) => (
                <tr key={f.id}>
                  <td>{f.title}</td><td>{f.projects?.code}</td><td>{f.fields.length}</td>
                  <td><span className={"tag " + (f.status === "active" ? "approved" : "")}>{f.status}</span></td>
                  <td><span className="row-actions"><RowActions onEdit={() => { setNote(null); setEditing(f); }} onDelete={() => deleteForm(f)} /><button className="ghost" onClick={() => toggleArchive(f)}>{f.status === "active" ? "Archive" : "Restore"}</button></span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ))}
    </section>
  );
}
