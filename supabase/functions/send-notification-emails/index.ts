// Deploy: supabase functions deploy send-notification-emails --no-verify-jwt
// Secrets (once):
//   supabase secrets set RESEND_API_KEY=... EMAIL_FROM="EACHRights Portal <portal@yourdomain.org>" PORTAL_URL=https://your-portal-address CRON_SECRET=a-long-random-value
// Called every few minutes by pg_cron (schema_v29b_schedules.sql). It emails each person the notifications they have
// not read yet, as one message per person, unless they switched emails off on the Notifications page.
// It runs with the service role key, so it is protected by the shared CRON_SECRET instead of a sign-in.
import { createClient } from "npm:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

type Row = { id: string; user_id: string; title: string; body: string | null; link: string | null; created_at: string; email_attempts: number };

Deno.serve(async (req) => {
  const secret = Deno.env.get("CRON_SECRET");
  if (!secret || req.headers.get("x-cron-secret") !== secret) return json({ error: "Not allowed" }, 401);

  const resendKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("EMAIL_FROM");
  const portal = (Deno.env.get("PORTAL_URL") ?? "").replace(/\/+$/, "");
  if (!resendKey || !from || !portal) return json({ error: "Set RESEND_API_KEY, EMAIL_FROM and PORTAL_URL first." }, 500);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // Unread, not yet emailed, from the last three days, and tried fewer than three times.
  const since = new Date(Date.now() - 3 * 86400_000).toISOString();
  const { data: rows, error } = await admin.from("notifications")
    .select("id, user_id, title, body, link, created_at, email_attempts")
    .is("emailed_at", null).is("read_at", null).lt("email_attempts", 3).gt("created_at", since)
    .order("created_at", { ascending: true }).limit(200);
  if (error) return json({ error: error.message }, 500);
  if (!rows?.length) return json({ sent: 0, skipped: 0, failed: 0 });

  const byUser = new Map<string, Row[]>();
  for (const r of rows as Row[]) byUser.set(r.user_id, [...(byUser.get(r.user_id) ?? []), r]);
  const ids = [...byUser.keys()];

  const [{ data: profiles }, { data: settings }] = await Promise.all([
    admin.from("profiles").select("id, email, full_name, active").in("id", ids),
    admin.from("notification_settings").select("user_id, email_enabled").in("user_id", ids),
  ]);
  const profile = new Map((profiles ?? []).map((p) => [p.id, p]));
  const emailOn = new Map((settings ?? []).map((s) => [s.user_id, s.email_enabled]));

  let sent = 0, skipped = 0, failed = 0;
  const skip = async (list: Row[], why: string) => {
    skipped += list.length;
    await admin.from("notifications").update({ emailed_at: new Date().toISOString(), email_error: `not sent: ${why}` }).in("id", list.map((r) => r.id));
  };

  for (const [uid, list] of byUser) {
    const p = profile.get(uid);
    let email = p?.email as string | undefined;
    if (!email) { // older accounts may not have the address on the profile: ask the auth system
      const { data } = await admin.auth.admin.getUserById(uid);
      email = data?.user?.email ?? undefined;
    }
    if (!p || p.active === false) { await skip(list, "account inactive"); continue; }
    if (emailOn.get(uid) === false) { await skip(list, "emails switched off"); continue; }
    if (!email) { await skip(list, "no email address"); continue; }

    const first = (p.full_name ?? "").split(/\s+/)[0] || "there";
    const subject = list.length === 1 ? list[0].title : `${list.length} new notifications on the portal`;
    const items = list.map((r) => ({ title: r.title, body: r.body ?? "", url: `${portal}/#/${r.link || "notifications"}` }));
    const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1f2d3d;max-width:560px">
      <p>Hello ${esc(first)},</p>
      ${items.map((i) => `<div style="border-left:3px solid #066f38;padding:2px 0 2px 12px;margin:14px 0">
        <strong>${esc(i.title)}</strong><br>${esc(i.body)}<br>
        <a href="${esc(i.url)}" style="color:#066f38">Open in the portal</a></div>`).join("")}
      <p style="color:#65758a;font-size:13px">You can switch these emails off under Notifications in the portal. You will still see them there.</p></div>`;
    const text = `Hello ${first},\n\n${items.map((i) => `${i.title}\n${i.body}\n${i.url}`).join("\n\n")}\n\nYou can switch these emails off under Notifications in the portal.`;

    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [email], subject, html, text }),
      });
      if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 300)}`);
      await admin.from("notifications").update({ emailed_at: new Date().toISOString(), email_error: null }).in("id", list.map((r) => r.id));
      sent += 1;
    } catch (e) {
      failed += 1;
      for (const r of list) {
        await admin.from("notifications").update({ email_attempts: r.email_attempts + 1, email_error: String(e).slice(0, 300) }).eq("id", r.id);
      }
    }
  }
  return json({ sent, skipped, failed });
});
