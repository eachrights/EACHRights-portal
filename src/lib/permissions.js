// Loads the permission table (role_permissions, schema_v53.sql) into the rules in src/roles.js, and changes it.
// Until the table has loaded, or when it cannot be read (the migration has not been run), the screens use the starting rules in roles.js.
import { supabase } from "../supabaseClient";
import { setPermissionTable, clearPermissionTable, setRoleTable } from "../roles";

// Returns { ok: true } when the table was loaded, or { ok: false, error } when the screens are using the starting rules.
export async function loadPermissions() {
  try {
    const [list, grants] = await Promise.all([
      supabase.from("permissions").select("key"),
      supabase.from("role_permissions").select("role, permission"),
    ]);
    const error = list.error || grants.error;
    if (error) { clearPermissionTable(); return { ok: false, error: error.message }; }
    setPermissionTable((list.data || []).map((r) => r.key), grants.data || []);
    // Roles created on the Admin page (schema_v54.sql). If that table is not there yet, only the nine built-in roles exist.
    const roles = await supabase.from("app_roles").select("key, label, built_in, archived");
    if (!roles.error) setRoleTable(roles.data || []);
    return { ok: true };
  } catch (e) {
    clearPermissionTable();
    return { ok: false, error: e?.message || "Could not load the permission table." };
  }
}

// Switch one permission on or off for one role. Returns an error message, or null when it worked.
// The database decides (set_role_permission): it needs the manageRoles permission and refuses edits that could lock anyone out.
export async function setRolePermission(role, permission, granted) {
  const { error } = await supabase.rpc("set_role_permission", { p_role: role, p_permission: permission, p_granted: granted });
  return error ? error.message : null;
}

// Creating and managing roles (schema_v54.sql). Each returns { error } or { error: null, ... }; the database checks who may do it.
const call = async (fn, args) => { const { data, error } = await supabase.rpc(fn, args); return { data, error: error ? error.message : null }; };
export const createRole = (label, copyFrom) => call("create_role", { p_label: label, p_copy_from: copyFrom || null });
export const renameRole = (role, label) => call("rename_role", { p_role: role, p_label: label });
export const setRoleArchived = (role, archived) => call("set_role_archived", { p_role: role, p_archived: archived });

// Extra permissions for one person (schema_v55.sql).
// A person's own extras, as a list of permission keys ([] when there are none or the table is not there yet).
export async function loadMyExtras(userId) {
  try {
    const { data, error } = await supabase.from("person_permissions").select("permission").eq("user_id", userId);
    return error ? [] : (data || []).map((r) => r.permission);
  } catch { return []; }
}
// Everyone's extras, for people who edit or assign roles: { live, byPerson: { userId: [keys] } }. live is false when the table cannot be read.
export async function loadAllExtras() {
  try {
    const { data, error } = await supabase.from("person_permissions").select("user_id, permission");
    if (error) return { live: false, byPerson: {} };
    const byPerson = {};
    for (const r of data || []) (byPerson[r.user_id] ||= []).push(r.permission);
    return { live: true, byPerson };
  } catch { return { live: false, byPerson: {} }; }
}
export const setPersonPermission = (userId, permission, granted) => call("set_person_permission", { p_user: userId, p_permission: permission, p_granted: granted });
