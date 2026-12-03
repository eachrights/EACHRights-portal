import { supabase } from "../supabaseClient";

// Turns database errors into plain sentences.
export function explain(error) {
  if (!error) return null;
  if (error.code === "23503") return "This can't be deleted because other records still depend on it (for example expense claims linked to a trip, or staff time logged against a project). Remove or reassign those first, or change the status instead.";
  if (error.code === "23505" || /duplicate/i.test(error.message)) return "That already exists.";
  return error.message;
}

// Row Level Security refuses silently (0 rows changed), so we ask for the rows back and check.
export async function removeRow(table, id) {
  const { data, error } = await supabase.from(table).delete().eq("id", id).select("id");
  if (error) return explain(error);
  if (!data || data.length === 0) return "Nothing was deleted. You may not have permission, or it was already removed.";
  return null;
}
export async function changeRow(table, id, patch) {
  const { data, error } = await supabase.from(table).update(patch).eq("id", id).select("id");
  if (error) return explain(error);
  if (!data || data.length === 0) return "Nothing was changed. You may not have permission, or it is no longer pending.";
  return null;
}
export const ask = (text) => window.confirm(text);
