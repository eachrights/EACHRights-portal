import { supabase } from "../supabaseClient";
import { changeRow } from "./crud";

// Reviewing an indicator value or a form submission (schema_v31).
//   approve  counts the data. A comment is optional.
//   return   sends it back to the person to correct. A comment is required.
//   reject   turns it down for good. A comment is required.
// The database enforces the comment too, so nothing can skip it. Each function returns an error sentence, or null when it worked.
const STATUS = { approve: "approved", return: "returned", reject: "rejected" };

export const ACTION_LABEL = { submitted: "Submitted", resubmitted: "Sent again", approved: "Approved", returned: "Returned for correction", rejected: "Rejected" };

export async function reviewItem(table, id, action, comment) {
  const note = String(comment || "").trim();
  if (action !== "approve" && !note) return "Write a comment first, so the person knows what to fix.";
  return changeRow(table, id, { status: STATUS[action], review_note: note || null });
}

// The person corrects a returned item and sends it again, with a line on what they changed.
export async function sendAgain(table, id, patch, note) {
  return changeRow(table, id, { ...patch, status: "submitted", response_note: String(note || "").trim() || null });
}

// Review history for a set of rows: { rowId: [event, ...] } oldest first. Empty if the step has not been run.
export async function loadEvents(table, ids) {
  if (!ids.length) return {};
  const { data, error } = await supabase.from("review_events").select("id, at, actor_name, action, comment, row_id")
    .eq("table_name", table).in("row_id", ids).order("at", { ascending: true }).order("id", { ascending: true });
  if (error) return {};
  const out = {};
  (data || []).forEach((e) => { (out[e.row_id] ||= []).push(e); });
  return out;
}
