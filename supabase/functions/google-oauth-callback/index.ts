// Google sends the person back here after they approve access. Deploy WITHOUT the JWT check, because the
// request comes from Google's redirect, not from the portal:
//   supabase functions deploy google-oauth-callback --no-verify-jwt
// Secrets (supabase secrets set ...): GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_STATE_SECRET, PORTAL_URL
import { createClient } from "npm:@supabase/supabase-js@2";

const enc = new TextEncoder();
const b64url = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function sign(payload: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(Deno.env.get("GOOGLE_STATE_SECRET")!), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(payload)));
}

Deno.serve(async (req) => {
  const portal = (Deno.env.get("PORTAL_URL") ?? "").replace(/\/$/, "");
  const back = (status: string) => Response.redirect(`${portal}/?google=${status}`, 302);
  const q = new URL(req.url).searchParams;
  if (q.get("error")) return back("denied");
  const code = q.get("code"), state = q.get("state") ?? "";
  const [uid, ts, sig] = state.split(".");
  if (!code || !uid || !ts || !sig) return back("error");
  if (sig !== await sign(`${uid}.${ts}`) || Date.now() - Number(ts) > 15 * 60_000) return back("error");   // forged or older than 15 minutes

  const redirect_uri = `${Deno.env.get("SUPABASE_URL")}/functions/v1/google-oauth-callback`;
  const tok = await (await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code, redirect_uri, grant_type: "authorization_code",
      client_id: Deno.env.get("GOOGLE_CLIENT_ID")!, client_secret: Deno.env.get("GOOGLE_CLIENT_SECRET")!,
    }),
  })).json();
  if (!tok.refresh_token) return back("error");   // happens if access was granted before without prompt=consent

  const me = await (await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: `Bearer ${tok.access_token}` } })).json();
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { error } = await admin.from("google_connections").upsert({
    user_id: uid, google_email: me.email ?? null, refresh_token: tok.refresh_token, connected_at: new Date().toISOString(),
  });
  return back(error ? "error" : "connected");
});
