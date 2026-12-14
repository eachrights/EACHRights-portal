import { supabase } from "../supabaseClient";

export async function loadPlan(year) {
  const [c, p] = await Promise.all([
    supabase.from("plan_commitments").select("*").order("focus_area").order("created_at"),
    supabase.from("plan_progress").select("*").eq("year", year),
  ]);
  if (c.error || p.error) throw new Error("Run supabase/schema_v59.sql in Supabase first.");
  return c.data.map((x) => {
    const got = p.data.find((y) => y.commitment_id === x.id);
    return { ...x, achieved: got?.achieved ?? "", evidence: got?.evidence || "" };
  });
}

export function planStatus(x) {
  const has = x.achieved !== "" && x.achieved != null;
  if (!has && !x.evidence.trim()) return "Not reported";
  if (x.target == null || !has) return "Progressing";
  return Number(x.achieved) >= Number(x.target) ? "Delivered" : "Partly delivered";
}
