import { supabase } from "../supabaseClient";
import { explain } from "./crud";

// Beneficiary and case register (schema_v33.sql). Lists live here so the forms, tables and filters always agree.
export const PURPOSES = [
  { key: "service_records", required: true, label: "Keep my records and provide me with services", help: "Required. Without this the person cannot be registered or have a case opened." },
  { key: "referral_sharing", label: "Share my details with referral partners when I am referred", help: "Needed before any referral to another organisation is recorded." },
  { key: "follow_up_contact", label: "Contact me for follow-up", help: "Calls or visits to check on the case or the referral." },
  { key: "donor_sharing", label: "Share my identifiable details with donors or auditors", help: "Anonymous totals do not need this consent." },
  { key: "story_media", label: "Use my story, photo or voice", help: "Only for the uses explained to the person." },
];
export const PURPOSE_LABEL = Object.fromEntries(PURPOSES.map((p) => [p.key, p.label]));
export const METHODS = [["written", "Signed form"], ["verbal_recorded", "Verbal (recorded by staff)"], ["thumbprint", "Thumbprint"], ["electronic", "Electronic"]];
export const ID_TYPES = [["national_id", "National ID"], ["birth_cert", "Birth certificate"], ["passport", "Passport"], ["alien_id", "Alien / refugee ID"], ["none", "No ID"]];
export const SEXES = ["Female", "Male", "Other"];
export const VULNERABILITIES = ["Survivor of gender-based violence", "Orphan or vulnerable child", "Widow", "Older person", "Displaced or refugee", "Landless or at risk of eviction", "Low income"];
export const ISSUES = ["Land and property", "Gender-based violence", "Child protection", "Family and inheritance", "Other"]; // same list as the DM3 form
export const SERVICES = ["Legal representation", "Medical", "Psychosocial", "Shelter", "Police", "Court", "Social protection", "Livelihood", "Other"];
export const CASE_STATUS = { open: "Open", in_progress: "In progress", referred: "Referred", resolved: "Resolved", closed: "Closed" };
export const REFERRAL_STATUS = { made: "Made", accepted: "Accepted", completed: "Completed", declined: "Declined", no_response: "No response", lost: "Lost to follow-up" };

export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");
export const fullName = (b) => (b ? [b.first_name, b.last_name].filter(Boolean).join(" ") : "");
export const today = () => new Date().toISOString().slice(0, 10);
export function ageOf(dob) {
  if (!dob) return null;
  const d = new Date(dob), n = new Date();
  let a = n.getFullYear() - d.getFullYear();
  if (n.getMonth() < d.getMonth() || (n.getMonth() === d.getMonth() && n.getDate() < d.getDate())) a -= 1;
  return a;
}
export const isOverdue = (r) => r.direction === "out" && ["made", "accepted"].includes(r.status) && r.follow_up_due && r.follow_up_due < today();

// Each helper returns { data, error } with the error already in plain words.
async function call(fn, args) {
  const { data, error } = await supabase.rpc(fn, args);
  return { data, error: explain(error) };
}
export const findMatches = (f, projectId) => call("find_beneficiary_matches", {
  p_first: f.first_name || null, p_last: f.last_name || null, p_dob: f.date_of_birth || null, p_sex: f.sex || null,
  p_phone: f.phone || null, p_id: f.id_number || null, p_ward: f.ward || null,
});
export const registerPerson = (payload) => call("register_beneficiary", { p: payload });
export const enrollPerson = (id, projectId) => call("enroll_beneficiary", { p_beneficiary: id, p_project: projectId });
export const mergePeople = (keep, remove, reason) => call("merge_beneficiaries", { p_keep: keep, p_remove: remove, p_reason: reason });
export const erasePerson = (id, reason) => call("erase_beneficiary", { p_id: id, p_reason: reason });
export const logView = (id) => supabase.rpc("log_register_view", { p_id: id }); // fire and forget
export const reachSummary = (projectId, from, to) => call("register_reach_summary", { p_project: projectId || null, p_from: from || null, p_to: to || null });
