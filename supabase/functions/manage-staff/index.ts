// Deploy: supabase functions deploy manage-staff
// Edit email, reset a forgotten password, deactivate/reactivate, or delete a staff account.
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
  // Which roles may assign roles is the "assignRoles" permission in the table role_permissions (schema_v53.sql), which IT and the executive
  // director edit on the Admin page. If the table cannot be read (the migration has not been run), fall back to IT and the executive director.
  const { data: grants, error: grantsError } = await admin.from("role_permissions").select("role").eq("permission", "assignRoles");
  const assigners: string[] = grantsError ? ["it_admin", "executive_director"] : (grants ?? []).map((g: { role: string }) => g.role);
  // Extra permissions given to this person alone (schema_v55.sql) count as well.
  const { data: mine } = await admin.from("person_permissions").select("permission").eq("user_id", user.id).eq("permission", "assignRoles");
  if (!(myRoles.some((r) => assigners.includes(r)) || me?.can_assign_roles || (mine ?? []).length > 0)) {
    return json({ error: "You have not been given the power to manage staff. Ask IT or the executive director." }, 403);
  }

  const { action, user_id, email, temp_password } = await req.json();
  if (!user_id) return json({ error: "Missing user" }, 400);
  if (user_id === user.id) return json({ error: "You can't do this to your own account. Ask another admin." }, 400);

  const { data: target } = await admin.from("profiles").select("id, role, roles, full_name, email").eq("id", user_id).single();
  if (!target) return json({ error: "That person was not found" }, 404);
  if ((target.roles ?? [target.role]).includes("it_admin") && !myRoles.includes("it_admin")) return json({ error: "Only IT can manage an IT admin account" }, 403);

  // Every account action is recorded (never with a password). A failed write is reported, not hidden.
  const record = async (act: "insert" | "update" | "delete", data: Record<string, unknown>) => {
    const { error } = await admin.from("audit_log").insert({
      actor: user.id, action: act, table_name: "staff_accounts", row_id: user_id,
      ...(act === "update" ? { changes: data } : act === "delete" ? { old_data: data } : { new_data: data }),
    });
    return error ? { audit_warning: error.message } : {};
  };

  if (action === "reset_password") {
    if (typeof temp_password !== "string" || temp_password.length < 8) {
      return json({ error: "Enter a temporary password of at least 8 characters" }, 400);
    }
    const { data: existing } = await admin.auth.admin.getUserById(user_id);
    // Password first, flag second: the database clears the flag whenever the password changes, so setting both in one
    // call would leave the account unlocked.
    const first = await admin.auth.admin.updateUserById(user_id, { password: temp_password });
    if (first.error) return json({ error: first.error.message }, 400);
    const meta = { ...(existing?.user?.user_metadata ?? {}) };
    delete meta.must_change_password; // the old, editable flag
    const second = await admin.auth.admin.updateUserById(user_id, {
      app_metadata: { ...(existing?.user?.app_metadata ?? {}), must_change_password: true },
      user_metadata: meta,
    });
    if (second.error) {
      return json({ error: "The password was changed but the account could not be marked as needing a new password. Run the reset again before giving anyone the password: " + second.error.message }, 500);
    }
    return json({ ok: true, ...(await record("update", { sign_in: { from: "password chosen by the person", to: "temporary, must be changed at next sign-in" }, account: { from: target.email, to: target.email } })) });
  }

  if (action === "update_email") {
    if (!email || !/^\S+@\S+\.\S+$/.test(email)) return json({ error: "Enter a valid email address" }, 400);
    const { error } = await admin.auth.admin.updateUserById(user_id, { email, email_confirm: true });
    if (error) return json({ error: error.message }, 400);
    await admin.from("profiles").update({ email }).eq("id", user_id);
    return json({ ok: true, ...(await record("update", { email: { from: target.email, to: email } })) });
  }

  if (action === "deactivate" || action === "reactivate") {
    const off = action === "deactivate";
    const { error } = await admin.auth.admin.updateUserById(user_id, { ban_duration: off ? "876000h" : "none" });
    if (error) return json({ error: error.message }, 400);
    await admin.from("profiles").update({ active: !off }).eq("id", user_id);
    return json({ ok: true, ...(await record("update", { active: { from: off, to: !off }, account: { from: target.email, to: target.email } })) });
  }

  if (action === "delete") {
    const { error } = await admin.auth.admin.deleteUser(user_id);
    if (error) {
      // Attendance, leave, travel, expenses and entered data point at the person, so the database refuses to delete them.
      const blocked = /foreign key|violates|database error/i.test(error.message);
      return json({
        error: blocked
          ? "This person has records (attendance, leave, travel, expenses or data they entered), so they can't be deleted without losing that history. Deactivate them instead: they can no longer sign in and the records stay."
          : error.message,
      }, 400);
    }
    return json({ ok: true, ...(await record("delete", { id: user_id, email: target.email, full_name: target.full_name, roles: target.roles ?? [target.role] })) });
  }

  return json({ error: "Unknown action" }, 400);
});
