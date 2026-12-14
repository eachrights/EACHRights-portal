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
  const { data: me } = await admin.from("profiles").select("role, roles, can_assign_roles").eq("id", user.id).single();
  const myRoles: string[] = Array.isArray(me?.roles) && me.roles.length ? me.roles : me?.role ? [me.role] : [];
  // IT and the executive director always may; anyone else only if they were given the power to assign roles
  // Which roles may assign roles is the "assignRoles" permission in the table role_permissions (schema_v53.sql), which IT and the executive
  // director edit on the Admin page. If the table cannot be read (the migration has not been run), fall back to IT and the executive director.
  const { data: grants, error: grantsError } = await admin.from("role_permissions").select("role").eq("permission", "assignRoles");
  const assigners: string[] = grantsError ? ["it_admin", "executive_director"] : (grants ?? []).map((g: { role: string }) => g.role);
  // Extra permissions given to this person alone (schema_v55.sql) count as well.
  const { data: mine } = await admin.from("person_permissions").select("permission").eq("user_id", user.id).eq("permission", "assignRoles");
  if (!(myRoles.some((r) => assigners.includes(r)) || me?.can_assign_roles || (mine ?? []).length > 0)) {
    return json({ error: "You have not been given the power to invite staff or assign roles. Ask IT or the executive director." }, 403);
  }

  const { email, full_name, role, roles: rolesIn, project_ids, temp_password } = await req.json();
  // A person can hold several roles. `roles` is the list; `role` (single) is still accepted from older screens.
  const requested: string[] = Array.isArray(rolesIn) && rolesIn.length ? rolesIn : [role ?? "project_officer"];
  const roles = [...new Set(requested)];   // no duplicates; the first one is the main role
  // The roles that exist: the table app_roles (schema_v54.sql, where IT and the executive director create roles), minus archived ones.
  // If it cannot be read (the migration has not been run) only the nine built-in roles are accepted.
  const builtIn = ["project_manager","programme_manager","project_officer","communications","executive_director","me_officer","me_manager","it_admin","finance"];
  const { data: roleRows, error: rolesError } = await admin.from("app_roles").select("key").eq("archived", false);
  const valid: string[] = rolesError ? builtIn : (roleRows ?? []).map((r: { key: string }) => r.key);
  if (!email || !roles.length || !roles.every((r) => valid.includes(r))) {
    return json({ error: "Valid email and at least one role required" }, 400);
  }
  if (roles.includes("it_admin") && !myRoles.includes("it_admin")) return json({ error: "Only IT can grant the IT admin role" }, 403);
  if (typeof temp_password !== "string" || temp_password.length < 8) {
    return json({ error: "Enter a temporary password of at least 8 characters" }, 400);
  }
  // Create the account with the temporary password. The must_change_password flag is in app_metadata (the person cannot edit it):
  // schema_v38.sql makes the database refuse everything except choosing a new password while it is set.
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: temp_password,
    email_confirm: true,
    user_metadata: { full_name },
    app_metadata: { must_change_password: true },
  });
  if (error) return json({ error: error.message }, 400);
  await admin.from("profiles").update({ roles, full_name, email }).eq("id", data.user.id);
  // give the new person access to the projects chosen on the invite form
  if (Array.isArray(project_ids) && project_ids.length) {
    await admin.from("project_members").upsert(project_ids.map((p: string) => ({ project_id: p, user_id: data.user.id })), { onConflict: "project_id,user_id", ignoreDuplicates: true });
  }
  // Record the invite. The temporary password is never written anywhere.
  const { error: auditError } = await admin.from("audit_log").insert({
    actor: user.id, action: "insert", table_name: "staff_accounts", row_id: data.user.id,
    new_data: { id: data.user.id, email, full_name, roles, projects: Array.isArray(project_ids) ? project_ids.length : 0, sign_in: "temporary, must be changed at first sign-in" },
  });
  return json({ ok: true, id: data.user.id, ...(auditError ? { audit_warning: auditError.message } : {}) });
});
