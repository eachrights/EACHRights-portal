// Deploy: supabase functions deploy invite-staff
// Runs on Supabase's servers, so it can safely use the service role key.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  const url = Deno.env.get("SUPABASE_URL")!;
  const caller = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const { data: { user } } = await caller.auth.getUser();
  if (!user) return json({ error: "Not signed in" }, 401);
  const { data: me } = await admin.from("profiles").select("role, can_assign_roles").eq("id", user.id).single();
  // IT and the executive director always may; anyone else only if they were given the power to assign roles
  if (!(["it_admin", "executive_director"].includes(me?.role) || me?.can_assign_roles)) {
    return json({ error: "You have not been given the power to invite staff or assign roles. Ask IT or the executive director." }, 403);
  }

  const { email, full_name, role, project_ids, temp_password } = await req.json();
  if (!email || !["project_manager","project_officer","communications","executive_director","me_officer","me_manager","it_admin","finance"].includes(role ?? "project_officer")) {
    return json({ error: "Valid email and role required" }, 400);
  }
  if (role === "it_admin" && me.role !== "it_admin") return json({ error: "Only IT can grant the IT admin role" }, 403);
  if (typeof temp_password !== "string" || temp_password.length < 8) {
    return json({ error: "Enter a temporary password of at least 8 characters" }, 400);
  }
  // Create the account with the temporary password. must_change_password makes the app force a new password at first sign-in.
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: temp_password,
    email_confirm: true,
    user_metadata: { full_name, must_change_password: true },
  });
  if (error) return json({ error: error.message }, 400);
  await admin.from("profiles").update({ role: role ?? "project_officer", full_name, email }).eq("id", data.user.id);
  // give the new person access to the projects chosen on the invite form
  if (Array.isArray(project_ids) && project_ids.length) {
    await admin.from("project_members").upsert(project_ids.map((p: string) => ({ project_id: p, user_id: data.user.id })), { onConflict: "project_id,user_id", ignoreDuplicates: true });
  }
  return json({ ok: true, id: data.user.id });
});
