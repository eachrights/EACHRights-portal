import { useEffect, useRef, useState } from "react";
import { supabase } from "../supabaseClient";
import { removeRow, changeRow, ask } from "../lib/crud";
import RowActions from "../components/RowActions.jsx";

const TYPES = [["text", "Short text"], ["textarea", "Long text"], ["number", "Number"], ["date", "Date"], ["select", "Choice"]];
const newField = () => ({ id: Math.random().toString(36).slice(2, 10), label: "", type: "text", required: false, options: "" });
const optionsOf = (f) => (f.options || "").split(",").map((s) => s.trim()).filter(Boolean);

const TYPE_BY_LABEL = { "short text": "text", text: "text", "long text": "textarea", textarea: "textarea", number: "number", date: "date", choice: "select", select: "select" };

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
    if (!t) throw new Error(`Question "${text}" has an unknown type "${type}". Use Short text, Long text, Number, Date or Choice.`);
    fields.push({ ...newField(), label: text, type: t, required: /^(yes|y|true|1)$/i.test(String(required).trim()), options: t === "select" ? String(options ?? "").trim() : "" });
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
  const [sent, setSent] = useState(false);
  const set = (id, v) => { setSent(false); setAnswers({ ...answers, [id]: v }); };

  async function submit(e) {
    e.preventDefault();
    setError("");
    const missing = form.fields.find((f) => f.required && !String(answers[f.id] ?? "").trim());
    if (missing) return setError(`"${missing.label}" is required.`);
    const { error } = await supabase.from("form_submissions").insert({ form_id: form.id, project_id: form.project_id, answers, status: "submitted" });
    if (error) return setError(error.message);
    setAnswers({});
    setSent(true);
  }

  return (
    <form className="card" onSubmit={submit}>
      <h2>{form.title}</h2>
      {form.description && <p><small>{form.description}</small></p>}
      <div className="grid">
        {form.fields.map((f) => (
          <label key={f.id} className={f.type === "textarea" ? "wide" : ""}>
            {f.label}{f.required ? " *" : ""}
            {f.type === "textarea" && <textarea value={answers[f.id] || ""} onChange={(e) => set(f.id, e.target.value)} />}
            {f.type === "select" && (
              <select value={answers[f.id] || ""} onChange={(e) => set(f.id, e.target.value)}>
                <option value="">Select</option>
                {optionsOf(f).map((o) => <option key={o}>{o}</option>)}
              </select>
            )}
            {["text", "date"].includes(f.type) && <input type={f.type} value={answers[f.id] || ""} onChange={(e) => set(f.id, e.target.value)} />}
            {f.type === "number" && <input type="number" value={answers[f.id] ?? ""} onChange={(e) => set(f.id, e.target.value === "" ? "" : Number(e.target.value))} />}
          </label>
        ))}
      </div>
      {error && <p className="error">{error}</p>}
      {sent && <p className="notice">Submitted for review.</p>}
      <p><button type="submit">Submit</button></p>
    </form>
  );
}

function Builder({ projects, indicators, form, onSaved, onCancel }) {
  const [f, setF] = useState(form || { title: "", description: "", project_id: "", status: "active", indicator_id: "", value_field_id: "", fields: [newField()] });
  const [error, setError] = useState("");
  const setField = (i, patch) => setF({ ...f, fields: f.fields.map((x, j) => (j === i ? { ...x, ...patch } : x)) });

  async function save() {
    setError("");
    const payload = {
      title: f.title, description: f.description, project_id: f.project_id || null,
      status: f.status, fields: f.fields.filter((x) => x.label.trim()),
      indicator_id: f.indicator_id || null, value_field_id: f.indicator_id ? f.value_field_id || null : null,
    };
    const q = form?.id ? supabase.from("forms").update(payload).eq("id", form.id) : supabase.from("forms").insert(payload);
    const { error } = await q;
    if (error) return setError(error.message);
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
          <select value={f.indicator_id || ""} onChange={(e) => setF({ ...f, indicator_id: e.target.value, value_field_id: "" })}>
            <option value="">None</option>
            {indicators.map((i) => <option key={i.id} value={i.id}>{i.projects?.code}: {i.name}</option>)}
          </select>
        </label>
        {f.indicator_id && (
          <label>Value comes from question
            <select value={f.value_field_id || ""} onChange={(e) => setF({ ...f, value_field_id: e.target.value })}>
              <option value="">Select a number question</option>
              {f.fields.filter((x) => x.type === "number" && x.label.trim()).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
            </select>
          </label>
        )}
      </div>
      <h3>Questions</h3>
      {f.fields.map((x, i) => (
        <div className="field-row" key={x.id}>
          <input placeholder="Question" value={x.label} onChange={(e) => setField(i, { label: e.target.value })} />
          <select value={x.type} onChange={(e) => setField(i, { type: e.target.value })}>
            {TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          {x.type === "select" ? <input placeholder="Choices, separated by commas" value={x.options} onChange={(e) => setField(i, { options: e.target.value })} /> : <span />}
          <label className="inline"><input type="checkbox" checked={x.required} onChange={(e) => setField(i, { required: e.target.checked })} />Required</label>
          <button className="ghost" onClick={() => setF({ ...f, fields: f.fields.filter((_, j) => j !== i) })}>Remove</button>
        </div>
      ))}
      <p className="row">
        <button className="ghost" onClick={() => setF({ ...f, fields: [...f.fields, newField()] })}>Add question</button>
        <button onClick={save} disabled={!f.title || !f.fields.some((x) => x.label.trim()) || (f.indicator_id && !f.value_field_id)}>Save form</button>
        <button className="ghost" onClick={onCancel}>Cancel</button>
      </p>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

export default function Forms({ canManage }) {
  const [forms, setForms] = useState([]);
  const [projects, setProjects] = useState([]);
  const [indicators, setIndicators] = useState([]);
  const [mode, setMode] = useState("fill");
  const [pick, setPick] = useState("");
  const [editing, setEditing] = useState(null);
  const [note, setNote] = useState(null);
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
      supabase.from("indicators").select("id, code, name, project_id, projects(code)").order("name"),
    ]);
    setForms(f.data || []); setProjects(p.data || []); setIndicators(i.data || []);
  }
  useEffect(() => { load(); }, []);

  async function deleteForm(f) {
    const { count } = await supabase.from("form_submissions").select("id", { count: "exact", head: true }).eq("form_id", f.id);
    const text = count
      ? `Delete "${f.title}"?\n\nIts ${count} submission(s) will be deleted too, along with any indicator values they created. If you only want to stop new submissions, archive the form instead.`
      : `Delete "${f.title}"?`;
    if (!ask(text)) return;
    const err = await removeRow("forms", f.id);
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
        <Builder projects={projects} indicators={indicators} form={editing.id ? editing : editing.draft || null} onSaved={() => { setEditing(null); load(); }} onCancel={() => setEditing(null)} />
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
