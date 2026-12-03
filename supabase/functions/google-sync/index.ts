// Deploy: supabase functions deploy google-sync
// Secrets (supabase secrets set ...): GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_STATE_SECRET
// Actions (POST body {action}): "url" (start connecting), "sync", "disconnect".
// Sync is stateless: every event this portal creates carries a private tag, and each run compares the person's
// portal items with the tagged events in their Google Calendar, then adds, updates or removes the difference.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const enc = new TextEncoder();
const b64url = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function sign(payload: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(Deno.env.get("GOOGLE_STATE_SECRET")!), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(payload)));
}
async function shortHash(s: string) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-1", enc.encode(s)));
  return [...d].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 12);
}

// ---- dates (same rules as src/lib/gcal.js) ----
const toDay = (s: string) => new Date(s + "T00:00:00Z");
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 864e5);
function periodEnd(start: string | null, period: number, months = 6) {
  if (!start || !period) return null;
  const s = toDay(start);
  const t = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + period * months, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(s.getUTCDate(), last));
  return iso(addDays(t, -1));
}
const cap = (t: string) => t ? t[0].toUpperCase() + t.slice(1) : t;

type Item = { id: string; title: string; start: string; end: string; details?: string; location?: string };

async function accessToken(admin: any, userId: string, refresh: string) {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token", refresh_token: refresh,
      client_id: Deno.env.get("GOOGLE_CLIENT_ID")!, client_secret: Deno.env.get("GOOGLE_CLIENT_SECRET")!,
    }),
  });
  const t = await r.json();
  if (t.access_token) return t.access_token as string;
  if (t.error === "invalid_grant") await admin.from("google_connections").delete().eq("user_id", userId);   // access was withdrawn in Google
  return null;
}

async function gather(db: any, userId: string): Promise<Item[]> {
  const cutoff = iso(addDays(new Date(), -30));   // keep to recent and future items
  const [l, t, p, d, mem, ms] = await Promise.all([
    db.from("leave_requests").select("*").eq("user_id", userId).neq("status", "rejected"),
    db.from("travel_requests").select("*, projects(code)").eq("user_id", userId).neq("status", "rejected"),
    db.from("projects").select("id, code, donor_id, start_date"),
    db.from("donors").select("id, period_months"),
    db.from("project_members").select("project_id").eq("user_id", userId),
    db.from("milestones").select("*"),
  ]);
  const items: Item[] = [];
  for (const r of l.data ?? []) items.push({
    id: "l" + r.id.replaceAll("-", ""), start: r.start_date, end: r.end_date, details: r.reason || "",
    title: `${cap(r.leave_type)} leave${r.status === "pending" ? " (pending)" : ""}`,
  });
  for (const r of t.data ?? []) items.push({
    id: "t" + r.id.replaceAll("-", ""), start: r.depart_date, end: r.return_date, location: r.destination,
    title: `Travel to ${r.destination}${r.status === "pending" ? " (pending)" : ""}`,
    details: [r.purpose, r.projects?.code && `Project: ${r.projects.code}`].filter(Boolean).join("\n"),
  });
  const months = Object.fromEntries((d.data ?? []).map((x: any) => [x.id, x.period_months]));
  const projects = Object.fromEntries((p.data ?? []).map((x: any) => [x.id, x]));
  const member = new Set((mem.data ?? []).map((x: any) => x.project_id));
  for (const m of ms.data ?? []) {
    if (!member.has(m.project_id)) continue;
    const pr = projects[m.project_id];
    const due = pr && periodEnd(pr.start_date, m.period, months[pr.donor_id] || 6);
    if (!due) continue;
    items.push({
      id: "m" + m.id.replaceAll("-", ""), start: due, end: due,
      title: `Milestone P${m.period}: ${m.milestone}`.slice(0, 120),
      details: [`${m.indicator_code} (${pr.code})`, m.milestone, m.means_of_verification && `Means of verification: ${m.means_of_verification}`].filter(Boolean).join("\n\n"),
    });
  }
  return items.filter((x) => x.end >= cutoff);
}

async function sync(admin: any, db: any, userId: string, refresh: string) {
  const token = await accessToken(admin, userId, refresh);
  if (!token) return { connected: false, reason: "Google access was withdrawn. Connect again." };
  const g = (path: string, init: RequestInit = {}) => fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events" + path, {
    ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });

  const items = await gather(db, userId);
  const cutoff = iso(addDays(new Date(), -30));

  // what this portal already put in their calendar (within the same window)
  const existing = new Map<string, string>();   // google event id -> content hash
  let pageToken = "";
  do {
    const q = new URLSearchParams({ privateExtendedProperty: "eachrights=1", timeMin: cutoff + "T00:00:00Z", maxResults: "2500", singleEvents: "true" });
    if (pageToken) q.set("pageToken", pageToken);
    const res = await g("?" + q);
    if (!res.ok) return { error: "Google refused the request: " + (await res.text()).slice(0, 200) };
    const body = await res.json();
    for (const e of body.items ?? []) existing.set(e.id, e.extendedProperties?.private?.h ?? "");
    pageToken = body.nextPageToken ?? "";
  } while (pageToken);

  let added = 0, updated = 0, removed = 0, failed = 0;
  const wanted = new Set<string>();
  for (const it of items) {
    wanted.add(it.id);
    const h = await shortHash(JSON.stringify([it.title, it.start, it.end, it.details, it.location]));
    if (existing.get(it.id) === h) continue;   // already up to date
    const event = {
      id: it.id, summary: it.title, description: it.details || undefined, location: it.location || undefined,
      start: { date: it.start }, end: { date: iso(addDays(toDay(it.end), 1)) },   // all-day; Google's end date is exclusive
      extendedProperties: { private: { eachrights: "1", h } }, status: "confirmed",
    };
    if (existing.has(it.id)) {
      const r = await g("/" + it.id, { method: "PUT", body: JSON.stringify(event) });
      r.ok ? updated++ : failed++;
    } else {
      let r = await g("", { method: "POST", body: JSON.stringify(event) });
      if (r.status === 409) r = await g("/" + it.id, { method: "PUT", body: JSON.stringify(event) });   // was deleted in Google earlier
      r.ok ? added++ : failed++;
    }
  }
  for (const id of existing.keys()) {
    if (wanted.has(id)) continue;
    const r = await g("/" + id, { method: "DELETE" });
    (r.ok || r.status === 410 || r.status === 404) ? removed++ : failed++;
  }
  await admin.from("google_connections").update({ last_synced_at: new Date().toISOString() }).eq("user_id", userId);
  return { connected: true, added, updated, removed, failed, total: items.length };
}

async function handle(req: Request) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = Deno.env.get("SUPABASE_URL")!;
  const caller = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },   // reads run as the person, so row security still applies
  });
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: { user } } = await caller.auth.getUser();
  if (!user) return json({ error: "Not signed in" }, 401);
  const { action } = await req.json().catch(() => ({}));

  if (action === "url") {
    const ts = String(Date.now());
    const state = `${user.id}.${ts}.${await sign(`${user.id}.${ts}`)}`;
    const p = new URLSearchParams({
      client_id: Deno.env.get("GOOGLE_CLIENT_ID")!,
      redirect_uri: `${url}/functions/v1/google-oauth-callback`,
      response_type: "code", access_type: "offline", prompt: "consent", state,
      scope: "openid email https://www.googleapis.com/auth/calendar.events",
    });
    return json({ url: "https://accounts.google.com/o/oauth2/v2/auth?" + p });
  }

  const { data: conn } = await admin.from("google_connections").select("refresh_token").eq("user_id", user.id).maybeSingle();
  if (action === "disconnect") {
    if (conn) {
      await fetch("https://oauth2.googleapis.com/revoke", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: conn.refresh_token }) });
      await admin.from("google_connections").delete().eq("user_id", user.id);
    }
    return json({ ok: true });   // events already in Google are left where they are
  }
  if (action === "sync") {
    if (!conn) return json({ connected: false });
    return json(await sync(admin, caller, user.id, conn.refresh_token));
  }
  return json({ error: "Unknown action" }, 400);
}

// Any crash comes back as a readable message WITH the CORS headers, instead of a bare 500 that the browser reports as a CORS error.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const missing = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_STATE_SECRET"].filter((k) => !Deno.env.get(k));
  if (missing.length) return json({ error: `Missing secret${missing.length > 1 ? "s" : ""} in Supabase: ${missing.join(", ")}` }, 500);
  try {
    return await handle(req);
  } catch (e) {
    return json({ error: "Sync service error: " + (e instanceof Error ? e.message : String(e)) }, 500);
  }
});
