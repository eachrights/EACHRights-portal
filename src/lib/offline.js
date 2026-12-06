import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { uploadAnswerFiles, discardFiles, linkFiles } from "../components/Evidence.jsx";

// Offline capture for forms.
// - The list of active forms is cached on the device each time it loads, so forms can be opened without signal.
// - A submission that cannot be sent is kept in IndexedDB (photos included) and sent later: when the phone is
//   back online, when the portal is opened again, and every minute while it is open.
// - Each saved item belongs to the person who filled it; it is only sent while that person is signed in.

const DB = "eachrights-portal";
const STORE = "queue";
const CACHE_KEY = "portal-forms-cache";
const CHANGED = "portal-queue-changed";

function db() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "key" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => { d.close(); resolve(out?.result); };
    t.onerror = () => { d.close(); reject(t.error); };
  });
}
const changed = () => window.dispatchEvent(new Event(CHANGED));

export const isNetworkError = (e) => !navigator.onLine || /failed to fetch|networkerror|network request failed|load failed|fetch failed|offline/i.test(e?.message || String(e || ""));

async function userId() {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id || null;
}

// ---- Cached forms ---------------------------------------------------------------------------------
export function cacheForms(payload) { try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), ...payload })); } catch { /* storage full or blocked: forms just will not open offline */ } }
export function readCachedForms() { try { return JSON.parse(localStorage.getItem(CACHE_KEY) || "null"); } catch { return null; } }

// ---- The queue -----------------------------------------------------------------------------------
export async function listQueue() {
  const uid = await userId();
  const all = (await tx("readonly", (s) => s.getAll())) || [];
  return all.filter((x) => x.userId === uid).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
export async function discardQueued(key) { await tx("readwrite", (s) => s.delete(key)); changed(); }

async function enqueue(form, answers, uid) {
  const item = {
    key: crypto.randomUUID(), userId: uid, createdAt: new Date().toISOString(),
    form: { id: form.id, title: form.title, project_id: form.project_id, fields: form.fields }, answers,
  };
  await tx("readwrite", (s) => s.put(item));
  changed();
}

// ---- Sending ---------------------------------------------------------------------------------------
async function post(form, answers, createdAt) {
  let saved;
  try {
    saved = await uploadAnswerFiles(form.fields, answers, { projectId: form.project_id, formId: form.id });
  } catch (e) { return { error: e }; }
  const row = { form_id: form.id, project_id: form.project_id, answers: saved.answers, status: "submitted" };
  if (createdAt) row.created_at = createdAt;
  const { data, error } = await supabase.from("form_submissions").insert(row).select("id").single();
  if (error) { await discardFiles(saved.uploaded); return { error }; }
  await linkFiles(saved.uploaded.map((x) => x.id), { submission_id: data.id });
  return { id: data.id };
}

// Used by the fill-in form. Returns { status: "sent" | "queued" | "error", error }.
export async function sendSubmission(form, answers) {
  const uid = await userId();
  if (!uid) return { status: "error", error: "You are signed out. Sign in again to submit." };
  if (!navigator.onLine) { await enqueue(form, answers, uid); return { status: "queued" }; }
  const r = await post(form, answers);
  if (!r.error) return { status: "sent" };
  if (isNetworkError(r.error)) { await enqueue(form, answers, uid); return { status: "queued" }; }
  return { status: "error", error: r.error.message || String(r.error) };
}

let running = false;
// Sends what is waiting. Returns the number sent.
export async function syncQueue() {
  if (running || !navigator.onLine) return 0;
  running = true;
  let sent = 0;
  try {
    for (const item of await listQueue()) {
      const r = await post(item.form, item.answers, item.createdAt);
      if (!r.error) { await tx("readwrite", (s) => s.delete(item.key)); sent += 1; continue; }
      if (isNetworkError(r.error)) break; // signal dropped again: try later
      await tx("readwrite", (s) => s.put({ ...item, lastError: r.error.message || String(r.error) }));
    }
  } finally { running = false; changed(); }
  return sent;
}

// Keeps the queue moving and tells the page what is waiting. Used once in App and in the Forms banner.
export function useQueue() {
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  const refresh = () => listQueue().then(setItems).catch(() => {});
  async function syncNow() { setBusy(true); try { await syncQueue(); } finally { setBusy(false); refresh(); } }

  useEffect(() => {
    refresh();
    window.addEventListener(CHANGED, refresh);
    const onOnline = () => syncNow();
    window.addEventListener("online", onOnline);
    const timer = setInterval(() => { if (navigator.onLine) syncQueue(); }, 60000);
    syncQueue();
    return () => { window.removeEventListener(CHANGED, refresh); window.removeEventListener("online", onOnline); clearInterval(timer); };
  }, []);

  return { items, busy, syncNow };
}
