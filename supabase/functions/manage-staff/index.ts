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
  const { data: me } = await admin.from("profiles").select("role, can_assign_roles").eq("id", user.id).single();
  if (!(["it_admin", "executive_director"].includes(me?.role) || me?.can_assign_roles)) {
    return json({ error: "You have not been given the power to manage staff. Ask IT or the executive director." }, 403);
  }

  const { action, user_id, email, temp_password } = await req.json();
  if (!user_id) return json({ error: "Missing user" }, 400);
  if (user_id === user.id) return json({ error: "You can't do this to your own account. Ask another admin." }, 400);

  const { data: target } = await admin.from("profiles").select("id, role, full_name, email").eq("id", user_id).single();
  if (!target) return json({ error: "That person was not found" }, 404);
  if (target.role === "it_admin" && me.role !== "it_admin") return json({ error: "Only IT can manage an IT admin account" }, 403);

  if (action === "reset_password") {
    if (typeof temp_password !== "string" || temp_password.length < 8) {
      return json({ error: "Enter a temporary password of at least 8 characters" }, 400);
    }
    const { data: existing } = await admin.auth.admin.getUserById(user_id);
    const { error } = await admin.auth.admin.updateUserById(user_id, {
      password: temp_password,
      user_metadata: { ...(existing?.user?.user_metadata ?? {}), must_change_password: true },
    });
    if (error) return json({ error: error.message }, 400);
    return json({ ok: true });
  }

  if (action === "update_email") {
    if (!email || !/^\S+@\S+\.\S+$/.test(email)) return json({ error: "Enter a valid email address" }, 400);
    const { error } = await admin.auth.admin.updateUserById(user_id, { email, email_confirm: true });
    if (error) return json({ error: error.message }, 400);
    await admin.from("profiles").update({ email }).eq("id", user_id);
    return json({ ok: true });
  }

  if (action === "deactivate" || action === "reactivate") {
    const off = action === "deactivate";
    const { error } = await admin.auth.admin.updateUserById(user_id, { ban_duration: off ? "876000h" : "none" });
    if (error) return json({ error: error.message }, 400);
    await admin.from("profiles").update({ active: !off }).eq("id", user_id);
    return json({ ok: true });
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
    return json({ ok: true });
  }

  return json({ error: "Unknown action" }, 400);
});
