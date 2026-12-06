import { useRef, useState } from "react";
import { supabase } from "../supabaseClient";

// Photos, documents and other proof. Files live in the private "evidence" bucket (schema_v27.sql);
// each one has a row in evidence_files. A file list is an array mixing
//   saved   { id, path, name, size, type }
//   pending { pending: true, tempId, file, name, size, type }   (chosen but not uploaded yet)
// Nothing is uploaded until the person saves, so cancelling leaves no stray files, and a form filled
// offline can keep the pending files on the phone until there is signal.

export const MAX_FILE_MB = 10;
const MAX_BYTES = MAX_FILE_MB * 1024 * 1024;
const OK_TYPES = /^(image\/|application\/pdf|text\/(plain|csv)|application\/(msword|vnd\.|zip))/;

export const fmtSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round((n || 0) / 1024))} KB`);
export const isPending = (f) => !!f?.pending;
export const hasPending = (list) => (list || []).some(isPending);

// Phones take 4 to 8 MB photos. Shrink them before upload: faster on weak signal, still readable as proof.
async function shrinkImage(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 400 * 1024) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.8));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch { return file; }
}

// ---- Choosing files ------------------------------------------------------------------------------
export function FileInput({ files = [], onChange, photo = false, max = 5, disabled = false }) {
  const pickRef = useRef(null), camRef = useRef(null);
  const [msg, setMsg] = useState("");

  async function add(e) {
    const chosen = [...(e.target.files || [])];
    e.target.value = "";
    setMsg("");
    const next = [...files];
    for (const raw of chosen) {
      if (next.length >= max) { setMsg(`You can attach up to ${max} file${max === 1 ? "" : "s"} here.`); break; }
      if (photo && !raw.type.startsWith("image/")) { setMsg(`"${raw.name}" is not a photo.`); continue; }
      if (!OK_TYPES.test(raw.type || "")) { setMsg(`"${raw.name}" is not a supported type. Use photos, PDF, Word, Excel, PowerPoint, CSV or text files.`); continue; }
      const file = await shrinkImage(raw);
      if (file.size > MAX_BYTES) { setMsg(`"${raw.name}" is larger than ${MAX_FILE_MB} MB.`); continue; }
      next.push({ pending: true, tempId: Math.random().toString(36).slice(2), file, name: file.name, size: file.size, type: file.type });
    }
    onChange(next);
  }

  return (
    <span className="file-input">
      {files.length > 0 && (
        <ul className="file-list">
          {files.map((f) => (
            <li key={f.id || f.tempId}>
              {isPending(f) ? <span className="file-name">{f.name}</span> : <OpenLink file={f} />}
              <small>{fmtSize(f.size)}{isPending(f) ? " · will upload when you save" : ""}</small>
              {!disabled && <button type="button" className="ghost" onClick={() => onChange(files.filter((x) => x !== f))}>Remove</button>}
            </li>
          ))}
        </ul>
      )}
      {!disabled && files.length < max && (
        <span className="row">
          {photo && <button type="button" className="ghost" onClick={() => camRef.current?.click()}>Take photo</button>}
          <button type="button" className="ghost" onClick={() => pickRef.current?.click()}>{photo ? "Choose photo" : "Attach file"}</button>
          <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={add} />
          <input ref={pickRef} type="file" multiple={max > 1} accept={photo ? "image/*" : "image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt"} hidden onChange={add} />
        </span>
      )}
      {msg && <small className="error">{msg}</small>}
    </span>
  );
}

// ---- Opening saved files -------------------------------------------------------------------------
async function open(path, setBusy, setErr) {
  setErr(""); setBusy(true);
  const { data, error } = await supabase.storage.from("evidence").createSignedUrl(path, 300);
  setBusy(false);
  if (error || !data?.signedUrl) return setErr("Could not open this file. You may not have access to it.");
  window.open(data.signedUrl, "_blank", "noopener");
}

function OpenLink({ file }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  return (
    <>
      <button type="button" className="link" onClick={() => open(file.path, setBusy, setErr)} disabled={busy}>{busy ? "Opening…" : file.name}</button>
      {err && <small className="error">{err}</small>}
    </>
  );
}

// Read-only list of saved files (Data table, Approvals, Indicators).
export function FileLinks({ files }) {
  const saved = (files || []).filter((f) => f && f.path);
  if (!saved.length) return null;
  return (
    <ul className="file-list">
      {saved.map((f) => <li key={f.id || f.path}><OpenLink file={f} /><small>{fmtSize(f.size)}</small></li>)}
    </ul>
  );
}

// ---- Saving ----------------------------------------------------------------------------------------
const safeName = (n) => n.normalize("NFKD").replace(/[^\w.\-]+/g, "_").slice(0, 80) || "file";

async function currentUserId() {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id;
}

// Uploads the pending files in a list. ctx: { projectId, formId, submissionId, indicatorValueId }.
// Returns the saved list. On any failure the files uploaded in this attempt are removed again, so a retry starts clean.
export async function uploadPending(list, ctx = {}) {
  const out = [], done = [];
  const uid = await currentUserId();
  if (!uid) throw new Error("You are signed out. Sign in again to upload files.");
  try {
    for (const f of list || []) {
      if (!isPending(f)) { out.push(f); continue; }
      const path = `${uid}/${new Date().getFullYear()}/${crypto.randomUUID()}-${safeName(f.name)}`;
      const up = await supabase.storage.from("evidence").upload(path, f.file, { contentType: f.type || undefined });
      if (up.error) throw new Error(`"${f.name}" could not be uploaded: ${up.error.message}`);
      const { data, error } = await supabase.from("evidence_files").insert({
        path, name: f.name, size: f.size, mime: f.type || null,
        project_id: ctx.projectId || null, form_id: ctx.formId || null,
        submission_id: ctx.submissionId || null, indicator_value_id: ctx.indicatorValueId || null,
      }).select("id").single();
      if (error) { await supabase.storage.from("evidence").remove([path]); throw new Error(`"${f.name}" could not be recorded: ${error.message}`); }
      done.push({ id: data.id, path });
      out.push({ id: data.id, path, name: f.name, size: f.size, type: f.type });
    }
  } catch (e) {
    await discardFiles(done);
    throw e;
  }
  return out;
}

// Removes files from storage and their rows. items: [{ id, path }].
export async function discardFiles(items) {
  const list = (items || []).filter((x) => x && x.path);
  if (!list.length) return;
  await supabase.storage.from("evidence").remove(list.map((x) => x.path));
  const ids = list.map((x) => x.id).filter(Boolean);
  if (ids.length) await supabase.from("evidence_files").delete().in("id", ids);
}

// After a submission or value is saved, tie files uploaded beforehand to it.
export async function linkFiles(ids, link) {
  if (!ids.length) return;
  await supabase.from("evidence_files").update(link).in("id", ids);
}

// Files the record owns, looked up before the record is deleted (the rows disappear with it; the stored objects do not).
export async function filesOf(column, id) {
  const { data } = await supabase.from("evidence_files").select("id, path").eq(column, id);
  return data || [];
}
export async function removeStored(items) {
  const paths = (items || []).map((x) => x.path).filter(Boolean);
  if (paths.length) await supabase.storage.from("evidence").remove(paths);
}

// ---- Files inside form answers -------------------------------------------------------------------
export const FILE_TYPES = ["photo", "file"];

// Replaces every pending file in the photo and file answers with its uploaded copy.
// Returns { answers, uploaded } where uploaded lists what to clean up if the save later fails.
export async function uploadAnswerFiles(fields, answers, ctx) {
  const next = { ...answers }, uploaded = [];
  try {
    for (const f of fields) {
      if (!FILE_TYPES.includes(f.type) || !Array.isArray(next[f.id])) continue;
      next[f.id] = await uploadPending(next[f.id], ctx);
      uploaded.push(...next[f.id].filter((x) => x.id));
    }
  } catch (e) {
    await discardFiles(uploaded);
    throw e;
  }
  return { answers: next, uploaded: uploaded.filter((x) => x.id) };
}

// Saved files that were in the old answers but are not in the new ones.
export function droppedFiles(fields, before, after) {
  const keep = new Set();
  fields.filter((f) => FILE_TYPES.includes(f.type)).forEach((f) => (after[f.id] || []).forEach((x) => x.id && keep.add(x.id)));
  const gone = [];
  fields.filter((f) => FILE_TYPES.includes(f.type)).forEach((f) => (before[f.id] || []).forEach((x) => x.id && !keep.has(x.id) && gone.push(x)));
  return gone;
}
