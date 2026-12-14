// Signatures and stamps. Images live in the private "signatures" bucket (schema_v44.sql). Every signature used on a decision
// is recorded in sign_offs, which only the record_sign_off() database function can write, so a signature can only be attached
// by the person who really made the decision.
import { supabase } from "../supabaseClient";
import { ROLE_LABELS } from "../roles";

const BUCKET = "signatures";
export const MAX_IMAGE_MB = 1;
const uid = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));

// Plain-English version of a database error. The setup message appears when schema_v44.sql has not been run yet.
export function signError(e) {
  const m = e?.message || String(e || "");
  if (/report_flows|report_sign_rules|reports_waiting_for_me|flag_report_changed/i.test(m) && !/not allowed|only the|already|may not|must be signed|changed after/i.test(m))
    return "Report sign-off order is not set up yet. Run supabase/schema_v45.sql in the SQL Editor.";
  if (/user_signatures|\bstamps\b|sign_offs|record_sign_off|withdraw_report_sign_off|schema cache|does not exist/i.test(m) && !/not allowed|only the|already|not yours|not available|may not use/i.test(m))
    return "Signatures are not set up yet. Run supabase/schema_v44.sql in the SQL Editor.";
  return m;
}

// ---- Showing images ------------------------------------------------------------------------------------------------
const urlCache = new Map();
export async function signedUrl(path) {
  if (!path) return null;
  const hit = urlCache.get(path);
  if (hit && Date.now() - hit.at < 45 * 60 * 1000) return hit.url;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600);
  if (error || !data?.signedUrl) throw new Error(error?.message || "The image could not be opened.");
  urlCache.set(path, { url: data.signedUrl, at: Date.now() });
  return data.signedUrl;
}
export const forgetUrl = (path) => urlCache.delete(path);

// The image bytes, for Word files: { buf, ratio, type }. Cached, because one signature often appears several times.
const bytesCache = new Map();
export async function imageBytes(path) {
  if (!path) return null;
  if (bytesCache.has(path)) return bytesCache.get(path);
  try {
    const res = await fetch(await signedUrl(path));
    if (!res.ok) throw new Error("download failed");
    const blob = await res.blob();
    const buf = await blob.arrayBuffer();
    const ratio = await new Promise((ok) => {
      const url = URL.createObjectURL(blob);
      const im = new Image();
      im.onload = () => { URL.revokeObjectURL(url); ok(im.naturalWidth / im.naturalHeight || 3); };
      im.onerror = () => { URL.revokeObjectURL(url); ok(3); };
      im.src = url;
    });
    const out = { buf, ratio, type: /jpe?g/i.test(blob.type) ? "jpg" : "png" };
    bytesCache.set(path, out);
    return out;
  } catch { return null; }
}

// ---- Preparing and uploading images --------------------------------------------------------------------------------
// Phones and scanners give big photos on white paper. Shrink the image and, if asked, remove the paper (even when it is
// shadowed or unevenly lit) and trim the picture to the ink, so only the signature or stamp is kept. Always returns a PNG.

// Make the paper see-through. The paper brightness is measured locally (a coarse grid, smoothed), so shadows and
// uneven light on a photo do not leave a grey haze. Ink stays solid, with a soft edge between ink and paper.
function clearPaper(d, w, h) {
  const n = w * h;
  const lum = new Float32Array(n);
  for (let i = 0, p = 0; p < n; i += 4, p++) lum[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

  const pct90 = (hist, total) => { let acc = 0; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= total * 0.9) return v; } return 255; };
  const hist = new Uint32Array(256);
  for (let p = 0; p < n; p++) hist[lum[p] | 0]++;
  const globalLevel = Math.max(120, pct90(hist, n));

  const gx = Math.min(12, Math.max(1, Math.floor(w / 40))), gy = Math.min(12, Math.max(1, Math.floor(h / 40)));
  const cw = w / gx, ch = h / gy;
  const level = new Float32Array(gx * gy);
  for (let cy = 0; cy < gy; cy++) {
    for (let cx = 0; cx < gx; cx++) {
      hist.fill(0);
      const x0 = Math.floor(cx * cw), x1 = Math.floor((cx + 1) * cw), y0 = Math.floor(cy * ch), y1 = Math.floor((cy + 1) * ch);
      let total = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { hist[lum[y * w + x] | 0]++; total++; }
      // a cell that is mostly ink (a big stamp) must not be mistaken for dark paper
      level[cy * gx + cx] = Math.max(total ? pct90(hist, total) : globalLevel, globalLevel * 0.85);
    }
  }
  const paperAt = (x, y) => {
    const fx = Math.min(gx - 1, Math.max(0, x / cw - 0.5)), fy = Math.min(gy - 1, Math.max(0, y / ch - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(gx - 1, x0 + 1), y1 = Math.min(gy - 1, y0 + 1);
    const tx = fx - x0, ty = fy - y0;
    const top = level[y0 * gx + x0] * (1 - tx) + level[y0 * gx + x1] * tx;
    const bot = level[y1 * gx + x0] * (1 - tx) + level[y1 * gx + x1] * tx;
    return top * (1 - ty) + bot * ty;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const r = lum[p] / paperAt(x, y);                       // 1 = as bright as the paper around it
      const a = r >= 0.88 ? 0 : r <= 0.55 ? 255 : Math.round((255 * (0.88 - r)) / 0.33);
      d[p * 4 + 3] = Math.min(d[p * 4 + 3], a);
    }
  }
}

// The box around the ink, with a little margin. Stray single specks are ignored. Null when there is no ink at all.
function inkBox(d, w, h) {
  const rows = new Uint32Array(h), cols = new Uint32Array(w);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 90) { rows[y]++; cols[x]++; }
  const first = (arr) => arr.findIndex((v) => v >= 2);
  const last = (arr) => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i] >= 2) return i; return -1; };
  const top = first(rows), bottom = last(rows), left = first(cols), right = last(cols);
  if (top < 0 || left < 0 || bottom < top || right < left) return null;
  const pad = Math.round(Math.max(bottom - top, right - left) * 0.03) + 2;
  const x = Math.max(0, left - pad), y = Math.max(0, top - pad);
  return { x, y, w: Math.min(w, right + pad + 1) - x, h: Math.min(h, bottom + pad + 1) - y };
}

export async function toPng(file, { maxWidth = 900, maxHeight = 360, removeWhite = false } = {}) {
  if (!/^image\//.test(file.type || "")) throw new Error("That is not an image. Use a PNG, JPG or WebP photo or scan.");
  const bmp = await createImageBitmap(file);
  // When removing the paper, work on a larger copy first so thin pen strokes survive the final shrink.
  const limitW = removeWhite ? Math.max(maxWidth, 1600) : maxWidth, limitH = removeWhite ? Math.max(maxHeight, 1600) : maxHeight;
  const scale = Math.min(1, limitW / bmp.width, limitH / bmp.height);
  const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0, w, h);

  let out = c;
  if (removeWhite) {
    const img = ctx.getImageData(0, 0, w, h);
    clearPaper(img.data, w, h);
    ctx.putImageData(img, 0, 0);
    const box = inkBox(img.data, w, h);
    if (!box) throw new Error("No signature could be found in that picture. Use dark ink on white paper, or untick the see-through option.");
    const k = Math.min(1, maxWidth / box.w, maxHeight / box.h);
    out = document.createElement("canvas");
    out.width = Math.max(1, Math.round(box.w * k)); out.height = Math.max(1, Math.round(box.h * k));
    out.getContext("2d").drawImage(c, box.x, box.y, box.w, box.h, 0, 0, out.width, out.height);
  }
  const blob = await new Promise((res) => out.toBlob(res, "image/png"));
  if (!blob) throw new Error("The image could not be read.");
  if (blob.size > MAX_IMAGE_MB * 1024 * 1024) throw new Error(`The image is larger than ${MAX_IMAGE_MB} MB even after shrinking. Use a simpler picture.`);
  return blob;
}

async function upload(path, blob) {
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: blob.type || "image/png", upsert: false });
  if (error) throw new Error(signError(error));
  return path;
}

// ---- A person's saved signature ------------------------------------------------------------------------------------
export async function getMySignature(userId) {
  const { data, error } = await supabase.from("user_signatures").select("path, updated_at").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(signError(error));
  return data || null;
}
// Each save is a new file: older images stay because signatures already given point to them.
export async function saveMySignature(userId, blob) {
  const path = await upload(`${userId}/saved/${uid()}.png`, blob);
  const { error } = await supabase.from("user_signatures").upsert({ user_id: userId, path, updated_at: new Date().toISOString() });
  if (error) throw new Error(signError(error));
  return path;
}
export const uploadDrawn = (userId, blob) => upload(`${userId}/drawn/${uid()}.png`, blob);
export async function removeMySignature(userId) {
  const { error } = await supabase.from("user_signatures").delete().eq("user_id", userId);
  if (error) throw new Error(signError(error));
}

// ---- Stamps --------------------------------------------------------------------------------------------------------
export async function listStamps() {
  const { data, error } = await supabase.from("stamps").select("*").order("name");
  if (error) throw new Error(signError(error));
  return data || [];
}
// Active stamps that a person holding these roles may apply (an empty roles list means anyone).
export const stampsFor = (stamps, heldRoles) => (stamps || []).filter((s) => s.active && (!s.roles?.length || s.roles.some((r) => (heldRoles || []).includes(r))));
export async function addStamp({ name, blob, roles }) {
  const path = await upload(`stamps/${uid()}.png`, blob);
  const { error } = await supabase.from("stamps").insert({ name: name.trim(), path, roles: roles || [] });
  if (error) throw new Error(signError(error));
}
export async function updateStamp(id, patch) {
  const { data, error } = await supabase.from("stamps").update(patch).eq("id", id).select("id");
  if (error) throw new Error(signError(error));
  if (!data?.length) throw new Error("Nothing was changed. You may not have permission.");
}

// ---- Sign-off records ----------------------------------------------------------------------------------------------
// type: requisition | leave | travel | report.  step: finance | executive_director | approver | prepared | reviewed | approved.
// For a report, title and filters let the portal open it again from the "Waiting for you" list (schema_v45.sql).
export async function recordSignOff({ type, id, step, method, path, stampId = null, hash = null, title = null, filters = null }) {
  const args = { p_type: type, p_id: String(id), p_step: step, p_method: method, p_sig_path: path, p_stamp: stampId, p_hash: hash };
  if (type === "report") { args.p_title = title; args.p_filters = filters; }
  const { data, error } = await supabase.rpc("record_sign_off", args);
  if (error) {
    // The nine-argument version only exists once schema_v45.sql has been run.
    if (type === "report" && /could not find the function|schema cache/i.test(error.message || "")) throw new Error("Report sign-off order is not set up yet. Run supabase/schema_v45.sql in the SQL Editor.");
    throw new Error(signError(error));
  }
  return data;
}

// ---- Report sign-off order (schema_v45.sql) -------------------------------------------------------------------------
// Which roles may sign each box: { prepared: [], reviewed: [...], approved: [...] }. Null when the rules are not set up yet.
export async function loadReportRules() {
  const { data, error } = await supabase.from("report_sign_rules").select("step, roles");
  if (error || !data?.length) return null;
  const out = {};
  data.forEach((r) => { out[r.step] = r.roles || []; });
  return out;
}
// Reports waiting for the signed-in person's signature. Quietly empty when schema_v45.sql has not been run.
export async function reportsWaiting() {
  const { data, error } = await supabase.rpc("reports_waiting_for_me");
  return error ? [] : (data || []);
}
// Tell the database that this report's figures no longer match what was signed, so it goes back to the preparer.
export async function flagReportChanged(key, hash) {
  try { await supabase.rpc("flag_report_changed", { p_key: key, p_hash: hash }); } catch { /* best effort */ }
}
// Sign-offs for these rows, as { "<id>|<step>": row }.
export async function loadSignOffs(type, ids) {
  const list = [...new Set((ids || []).filter(Boolean).map(String))];
  const out = {};
  for (let i = 0; i < list.length; i += 80) {
    const { data, error } = await supabase.from("sign_offs").select("*").eq("entity_type", type).in("entity_id", list.slice(i, i + 80));
    if (error) throw new Error(signError(error));
    (data || []).forEach((s) => { out[`${s.entity_id}|${s.step}`] = s; });
  }
  return out;
}
export async function withdrawReportSignOff(id) {
  const { error } = await supabase.rpc("withdraw_report_sign_off", { p_id: id });
  if (error) throw new Error(signError(error));
}

// ---- Wording and fingerprints --------------------------------------------------------------------------------------
export function signerTitle(s) {
  const r = s.step === "finance" ? "finance" : s.step === "executive_director" ? "executive_director" : (s.signer_roles || [])[0];
  return ROLE_LABELS[r] || "";
}
export const signedWhen = (iso) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
export const decisionWord = (d) => (d === "rejected" ? "Rejected" : d === "cleared" ? "Cleared by Finance" : d === "approved" ? "Approved" : "Signed");

// A fingerprint of the figures in a report, kept with a report signature so the portal can say if they changed afterwards.
export async function fingerprint(value) {
  try {
    const bytes = new TextEncoder().encode(JSON.stringify(value));
    const h = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch { return null; }
}
