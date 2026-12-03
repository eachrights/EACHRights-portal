import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";

// Client side of the Google Calendar sync (the work happens in the google-sync Edge Function).
// A tiny shared store so every screen knows whether this person is connected.
// The name of the deployed Edge Function. Supabase gave it a random address (smooth-service) when it was pasted in
// through the dashboard. If you redeploy it with the CLI as google-sync, change this back.
const SYNC_FUNCTION = "smooth-service";

let state = { loaded: false, connected: false, email: null, lastSynced: null };
const listeners = new Set();
const set = (next) => { state = { ...state, ...next }; listeners.forEach((f) => f(state)); };

export async function refreshStatus() {
  const { data } = await supabase.rpc("google_status");
  set({ loaded: true, connected: !!data?.connected, email: data?.email || null, lastSynced: data?.last_synced_at || null });
  return state;
}
export function useGoogle() {
  const [s, setS] = useState(state);
  useEffect(() => {
    listeners.add(setS);
    if (!state.loaded) refreshStatus();
    return () => { listeners.delete(setS); };
  }, []);
  return s;
}

async function call(action) {
  const { data, error } = await supabase.functions.invoke(SYNC_FUNCTION, { body: { action } });
  if (error) {
    // for a non-2xx answer the function's own message is in the response body
    try { const body = await error.context.json(); if (body?.error) return { error: body.error }; } catch { /* no readable body */ }
    return { error: error.message || "Could not reach the sync service." };
  }
  return data || {};
}

export async function connectGoogle() {
  const r = await call("url");
  if (r.error) return r.error;
  window.location.href = r.url;   // Google asks for approval, then sends the person back to the portal
  return "";
}
export async function disconnectGoogle() {
  const r = await call("disconnect");
  await refreshStatus();
  return r.error || "";
}
export async function syncNow() {
  const r = await call("sync");
  await refreshStatus();
  return r;
}
// After the person saves or withdraws a leave or travel request: update Google quietly in the background.
let timer;
export function syncSoon() {
  if (!state.connected) return;
  clearTimeout(timer);
  timer = setTimeout(() => { syncNow(); }, 1500);
}
