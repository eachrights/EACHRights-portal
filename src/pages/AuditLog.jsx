import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { useProject } from "../lib/projectContext.jsx";
import { ROLE_LABELS, PERMISSIONS } from "../roles";

const TABLES = { projects: "Projects", project_members: "Project team", project_access_requests: "Access requests", framework_nodes: "Framework items", indicators: "Indicators", indicator_values: "Indicator values", forms: "Forms", form_submissions: "Form submissions", requisitions: "Requisitions", staff_accounts: "Staff accounts", evidence_files: "Evidence files", beneficiaries: "Register: people", beneficiary_projects: "Register: project links", beneficiary_consents: "Register: consents", cases: "Register: cases", referrals: "Register: referrals", complaints: "Complaints", complaint_events: "Complaint history", risks: "Risks", risk_events: "Risk history", learning_log: "Learning log", role_permissions: "Role permissions", app_roles: "Roles", person_permissions: "Extra permissions" };
const PAGE = 100;
const short = (v) => { const s = typeof v === "string" ? v : JSON.stringify(v); return s == null ? "empty" : s.length > 80 ? s.slice(0, 80) + "…" : s; };
const HIDDEN = new Set(["updated_at"]);

const PERMISSION_LABELS = Object.fromEntries(PERMISSIONS.map(([key, label]) => [key, label]));

function summary(row, people = {}, projects = {}) {
  if (row.table_name === "person_permissions") {
    const d = row.action === "delete" ? row.old_data : row.new_data;
    return d ? `${people[d.user_id] || "Someone"}: ${PERMISSION_LABELS[d.permission] || d.permission} — ${row.action === "delete" ? "extra permission removed" : "extra permission given"}` : "";
  }
  if (row.table_name === "app_roles") {
    const d = row.action === "delete" ? row.old_data : row.new_data, o = row.old_data || {};
    if (!d) return "";
    if (row.action === "insert") return `Role created: ${d.label}`;
    if (o.archived !== d.archived) return `${d.label}: ${d.archived ? "archived" : "restored"}`;
    if (o.label !== d.label) return `Role renamed: ${o.label} → ${d.label}`;
    return d.label;
  }
  if (row.table_name === "role_permissions") {
    // One row per role and permission: adding the row grants the permission, deleting it removes it.
    const d = row.action === "delete" ? row.old_data : row.new_data;
    return d ? `${ROLE_LABELS[d.role] || d.role}: ${PERMISSION_LABELS[d.permission] || d.permission} — ${row.action === "delete" ? "removed" : "granted"}` : "";
  }
  if (row.table_name === "project_members") {
    const d = row.action === "delete" ? row.old_data : row.new_data;
    return d ? `${people[d.user_id] || String(d.user_id).slice(0, 8)} ${row.action === "delete" ? "removed from" : "assigned to"} ${projects[d.project_id] || String(d.project_id).slice(0, 8)}` : "";
  }
  if (row.action === "update") {
    return Object.entries(row.changes || {}).filter(([k]) => !HIDDEN.has(k)).map(([k, c]) => (k === "account" ? `account ${short(c.to)}` : `${k}: ${short(c.from)} → ${short(c.to)}`)).join("; ");
  }
  const d = row.action === "insert" || row.action === "view" ? row.new_data : row.old_data;
  return d ? short(d.name || d.title || d.code || d.purpose || d.email || d.id) : "";
}

// Who changed what and when. Read only; entries are written by database triggers (schema_v26.sql).
export default function AuditLog() {
  const { projectId } = useProject();
  const [rows, setRows] = useState([]);
  const [people, setPeople] = useState({});
  const [projects, setProjects] = useState({});
  const [table, setTable] = useState("");
  const [action, setAction] = useState("");
  const [q, setQ] = useState("");
  const [more, setMore] = useState(false);
  const [error, setError] = useState("");

  async function load(offset = 0) {
    let query = supabase.from("audit_log").select("*").order("at", { ascending: false }).range(offset, offset + PAGE - 1);
    if (table) query = query.eq("table_name", table);
    if (action) query = query.eq("action", action);
    if (projectId) query = query.eq("project_id", projectId);
    const { data, error: err } = await query;
    if (err) return setError(/permission denied|does not exist/i.test(err.message) ? `${err.message}. Run the SQL steps up to supabase/schema_v41.sql in the SQL Editor.` : err.message);
    setError(""); setMore((data || []).length === PAGE);
    setRows((prev) => (offset ? [...prev, ...(data || [])] : data || []));
  }
  useEffect(() => { load(0); }, [table, action, projectId]);
  useEffect(() => {
    supabase.from("profiles").select("id, full_name").then(({ data }) => setPeople(Object.fromEntries((data || []).map((p) => [p.id, p.full_name]))));
  supabase.from("projects").select("id, code").then(({ data }) => setProjects(Object.fromEntries((data || []).map((p) => [p.id, p.code]))));
  }, []);

  const shown = rows.filter((r) => !q || (summary(r, people, projects) + " " + (people[r.actor] || "")).toLowerCase().includes(q.toLowerCase()));
  return (
    <section>
      <h1>Audit log</h1>
      <p><small>A record of who added, changed or deleted projects, framework items, indicators, values, forms, submissions and requisitions. Entries cannot be edited or removed from the portal. Choose a project in the bar above to see only its entries; project managers see their own projects.</small></p>
      <div className="toolbar">
        <select value={table} onChange={(e) => setTable(e.target.value)}><option value="">All records</option>{Object.entries(TABLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select value={action} onChange={(e) => setAction(e.target.value)}><option value="">All actions</option><option value="insert">Added</option><option value="update">Changed</option><option value="delete">Deleted</option><option value="view">Opened</option></select>
        <input placeholder="Search person or change" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {error && <p className="error">{error}</p>}
      {!error && shown.length === 0 && <p className="empty">No entries match. Changes made before schema_v26.sql was run are not recorded.</p>}
      {shown.length > 0 && (
        <table>
          <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Record</th><th>What changed</th></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td>{new Date(r.at).toLocaleString()}</td>
                <td>{r.actor ? people[r.actor] || r.actor.slice(0, 8) : <small>System</small>}</td>
                <td><span className={"tag " + (r.action === "delete" ? "rejected" : r.action === "insert" ? "approved" : "pending")}>{{ insert: "Added", update: "Changed", delete: "Deleted", view: "Opened" }[r.action]}</span></td>
                <td>{TABLES[r.table_name] || r.table_name}</td>
                <td><small>{summary(r, people, projects)}</small></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {more && <p><button className="ghost" onClick={() => load(rows.length)}>Load more</button></p>}
    </section>
  );
}
