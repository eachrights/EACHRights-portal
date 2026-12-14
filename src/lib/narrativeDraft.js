import { supabase } from "../supabaseClient";

const rangeKey = (from, to) => `${from || ""}|${to || ""}`;

// Puts saved words over a freshly generated report. If there is no draft (or schema_v57 is not run yet) the report is unchanged.
export async function loadNarrativeDraft({ projectId, from, to }, sections) {
  const { data } = await supabase.from("narrative_drafts").select("content, updated_at").eq("project_id", projectId).eq("range_key", rangeKey(from, to)).maybeSingle();
  if (!data) return { sections, savedAt: null };
  return {
    savedAt: data.updated_at,
    sections: sections.map((s) => ({ ...s, blocks: s.blocks.map((b) => (b.id in data.content
      ? { ...b, text: data.content[b.id], hint: "Saved text. Check any figures against the latest data." }
      : b)) })),
  };
}

// Keeps only the boxes that differ from the generated text. Budget text is never saved, because not everyone on a project may see costs.
export async function saveNarrativeDraft({ projectId, from, to }, generated, sections) {
  const original = Object.fromEntries(generated.flatMap((s) => s.blocks.map((b) => [b.id, b.text])));
  const content = Object.fromEntries(sections.filter((s) => s.id !== "finance").flatMap((s) => s.blocks).filter((b) => b.text !== original[b.id]).map((b) => [b.id, b.text]));
  const { error } = await supabase.from("narrative_drafts").upsert({ project_id: projectId, range_key: rangeKey(from, to), content }, { onConflict: "project_id,range_key" });
  return error ? error.message : null;
}
