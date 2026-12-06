import { supabase } from "../supabaseClient";
import { explain } from "./crud";

// Complaints and feedback mechanism (schema_v34.sql). Keep these lists in step with the checks in that file.
export const CHANNELS = ["Hotline", "Suggestion box", "In person", "Phone or SMS", "WhatsApp or email", "Community meeting", "Staff observation", "Online form"];
export const TYPES = { complaint: "Complaint", suggestion: "Suggestion", appreciation: "Appreciation", request: "Request for information" };
export const CATEGORIES = ["Service quality or delay", "Access and accessibility", "Exclusion or targeting", "Staff conduct", "Fraud or corruption", "Safeguarding or sexual exploitation and abuse", "Data privacy", "Other"];
export const SENSITIVE = ["Staff conduct", "Fraud or corruption", "Safeguarding or sexual exploitation and abuse", "Data privacy"]; // become confidential automatically
export const STATUS = { received: "Received", acknowledged: "Acknowledged", investigating: "Investigating", escalated: "Escalated", resolved: "Resolved", closed: "Closed" };
export const FEEDBACK = { satisfied: "Satisfied", partly_satisfied: "Partly satisfied", not_satisfied: "Not satisfied", not_asked: "Not asked", unreachable: "Could not be reached" };
export const AGE_GROUPS = ["0-17", "18-24", "25-34", "35-49", "50+"];
export const today = () => new Date().toISOString().slice(0, 10);
export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");
export const isDone = (c) => ["resolved", "closed"].includes(c.status);

// What is due next on a case, and whether it is late.
export function nextDeadline(c) {
  if (isDone(c) || !["complaint", "request"].includes(c.type)) return null;
  if (!c.acknowledged_on && c.ack_due) return { label: "Acknowledge by", date: c.ack_due, late: c.ack_due < today() };
  if (c.resolve_due) return { label: "Resolve by", date: c.resolve_due, late: c.resolve_due < today() };
  return null;
}

export const logComplaintView = (id) => supabase.rpc("log_complaint_view", { p_id: id });
export async function summary(projectId, from, to) {
  const { data, error } = await supabase.rpc("cfm_summary", { p_project: projectId || null, p_from: from || null, p_to: to || null });
  return { data, error: explain(error) };
}
